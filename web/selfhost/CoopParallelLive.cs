using System.Diagnostics;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

sealed partial class CoopLobby
{
    // Deliberately opt-in initial surface/walk-only session. Normal session
    // and singleplayer are not changed. All routes use original account auth.
    ParallelLiveSupervisor? parallelLive;
    bool parallelLiveEnabled;
    sealed class ParallelLiveSupervisor(CoopLobby owner,string engine,string game,CancellationToken shutdown)
    {
        readonly object gate=new();readonly Dictionary<string,ParallelLiveWorker> workers=[];
        public ParallelLiveWorker? Get(string id,ProfileAssignment[] profiles)
        {
            lock(gate){foreach(var k in workers.Where(p=>p.Value.Finished).Select(p=>p.Key).ToArray())workers.Remove(k);if(workers.TryGetValue(id,out var w))return w;if(workers.Count>=2||shutdown.IsCancellationRequested)return null;w=new(owner,id,profiles,engine,game,shutdown);workers.Add(id,w);return w;}
        }
    }
    // Same authenticated socket, explicit experimental query and server flag.
    // Only the existing sector-visit and walk verbs are permitted here.
    async Task ParallelLiveSocket(HttpContext http,string id,string account,ProfileAssignment[] profiles)
    {
        using var socket=await http.WebSockets.AcceptWebSocketAsync();ParallelLiveWorker? worker=null;string? connection=null;TacticalFrame? previous=null;
        try
        {
            var hello=await ReadSocket(socket,http.RequestAborted);if(hello?.Op!="join"||hello.Account!=account||Browser(http,false)?.Id!=account)return;
            worker=parallelLive!.Get(id,profiles);if(worker==null)return;connection=worker.Join(account);if(connection==null)return;
            await SendSocket(socket,worker.Snapshot(account,ref previous,null,null),http.RequestAborted);
            while(socket.State==WebSocketState.Open&&!worker.Finished)
            {
                var msg=await ReadSocket(socket,http.RequestAborted);if(msg==null||msg.Account!=account||Browser(http,false)?.Id!=account||!worker.Touch(account,connection))break;
                SectorReply? sector=null;CommandReply? command=null;
                if(msg.Op=="heartbeat"||msg.Op=="resync"){if(msg.Op=="resync")previous=null;}
                else if(msg.Op=="sector-visit"&&msg.Sector is {} s)sector=worker.Sector(account,s);
                else if(msg.Op=="command"&&msg.Command is {} c)command=worker.Command(account,c);
                else break;
                await SendSocket(socket,worker.Snapshot(account,ref previous,sector,command),http.RequestAborted);
            }
        }
        catch(OperationCanceledException){}catch(WebSocketException){}catch(IOException){}catch(JsonException){}
        finally
        {
            if(worker!=null&&connection!=null)worker.Leave(account,connection);
            if(socket.State is WebSocketState.Open or WebSocketState.CloseReceived)try{using var timeout=new CancellationTokenSource(500);await socket.CloseOutputAsync(WebSocketCloseStatus.NormalClosure,"session closed",timeout.Token);}catch{}
        }
    }
    sealed class ParallelLiveWorker
    {
        readonly CoopLobby owner;readonly string id,engine,game;readonly ProfileAssignment[] profiles;readonly CancellationToken stop;readonly object gate=new();readonly Stopwatch clock=Stopwatch.StartNew();
        readonly Dictionary<string,(string Token,long Seen)> online=[];
        readonly Dictionary<string,SectorRequest> entry=[];readonly Dictionary<string,(SectorRequest Request,string Result)> sectors=[];
        readonly Dictionary<(string,string),(CommandRequest Request,CoopSectorContextLedger.Walk Walk,string Result)> commands=[];
        readonly Dictionary<string,TacticalFrame> frames=[];readonly Dictionary<string,long> frameRevision=[];
        readonly Task lifetime;readonly TaskCompletionSource finish=new(TaskCreationOptions.RunContinuationsAsynchronously);
        string? scratch,stageId;CoopContextProcess.Seed? seed;CoopContextProcess? strategic;CoopContextCoordinator? coordinator;CoopContextBarrier? barrier;CoopContextBarrier.Admitted? admitted;
        ProfileAssignment[] ordered;RosterFrame? roster;InventoryFrame? inventory;long epoch,generation;uint world;string priorHash="";bool failed,finished,preparing,closing,ready;int presentFlag;long revision;
        public bool Finished{get{lock(gate)return finished;}}
        public ParallelLiveWorker(CoopLobby owner,string id,ProfileAssignment[] profiles,string engine,string game,CancellationToken stop)
        {this.owner=owner;this.id=id;this.profiles=profiles;ordered=profiles.OrderBy(p=>p.Slot).ToArray();this.engine=engine;this.game=game;this.stop=stop;lifetime=Task.Run(Run);}
        void Prune(){foreach(var k in online.Where(p=>clock.ElapsedMilliseconds-p.Value.Seen>3000).Select(p=>p.Key).ToArray())online.Remove(k);Volatile.Write(ref presentFlag,online.Count==profiles.Length?1:0);}
        bool Present(){lock(gate){Prune();return presentFlag==1;}}
        // Coordinator calls this non-locking signal to avoid lock inversion;
        // the worker heartbeat loop continuously prunes the live connections.
        bool Permit()=>Volatile.Read(ref presentFlag)==1&&!stop.IsCancellationRequested;
        public string? Join(string account){lock(gate){Prune();if(finished||online.ContainsKey(account)||!profiles.Any(p=>p.Account==account))return null;var token=Guid.NewGuid().ToString("N");online.Add(account,(token,clock.ElapsedMilliseconds));Prune();return token;}}
        public bool Touch(string account,string token){lock(gate){Prune();if(!online.TryGetValue(account,out var p)||p.Token!=token)return false;online[account]=(token,clock.ElapsedMilliseconds);Prune();return true;}}
        public void Leave(string account,string token){lock(gate){if(online.TryGetValue(account,out var p)&&p.Token==token)online.Remove(account);Prune();}}
        static string Hash(byte[] bytes)=>Convert.ToHexStringLower(SHA256.HashData(bytes));
        async Task Run()
        {
            FileStream? hostLease=null;
            try
            {
                var locks=Directory.CreateDirectory(Path.Combine(owner.statePath,"session-locks")).FullName;var path=Path.Combine(locks,id+".host");if(File.Exists(path)&&new FileInfo(path).LinkTarget!=null)throw new IOException();
                if(!OperatingSystem.IsLinux())throw new PlatformNotSupportedException();hostLease=new FileStream(path,FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.ReadWrite);hostLease.Lock(0,1);
                await RecoverOutstandingStage();
                var initial=owner.BeginWorker(id,profiles);if(initial.EconomyBalance is not int aggregate||initial.Recruits.Length!=0||initial.Credit!=null||initial.Rpcs.Length!=0||initial.Turns!=null)throw new InvalidDataException("Parallel proof currently requires two original IMPs only and no advanced ledger flags");
                lock(gate){epoch=initial.Epoch;generation=initial.Generation;priorHash=Hash(initial.Checkpoint);}
                scratch=Directory.CreateDirectory(Path.Combine(owner.statePath,"parallel-context-"+id+"-"+Guid.NewGuid().ToString("N")),UnixFileMode.UserRead|UnixFileMode.UserWrite|UnixFileMode.UserExecute).FullName;
                seed=new(initial.Checkpoint,ordered.Select(p=>new CoopContextProcess.Owner(p.Slot,p.Profile)).ToArray(),[],aggregate);
                // Wait for both authenticated players before launching original engine.
                while(!Present())await Task.Delay(150,stop);
                strategic=CoopContextProcess.Start(engine,game,scratch,seed,Permit,stop);world=await strategic.InitializeAsync(1);
                var r=ParseRoster(strategic.PrivateRoster());var inv=ParseInventory(strategic.PrivateInventory());owner.ValidateRoster(id,r,profiles);CheckInventory(r,inv);
                if(r.Members.Length!=2||r.Members.Any(m=>m.Kind!="imp"||m.State!="active"||m.Z!=0||m.Between||m.Group<=0||m.Assignment is <0 or >=20||m.DestX!=0||m.DestY!=0)||r.Members.Select(m=>(m.X,m.Y)).Distinct().Count()!=2)throw new InvalidDataException("Parallel proof requires two stationary IMPs in different surface sectors");
                owner.SetParallelWorld(id,epoch,generation,priorHash,world);
                lock(gate){roster=r;inventory=inv;ready=true;}
                while(!finish.Task.IsCompleted&&!stop.IsCancellationRequested){lock(gate)Prune();await Task.Delay(100,stop);}
            }
            catch(OperationCanceledException) when(stop.IsCancellationRequested){}
            catch(Exception ex){Console.Error.WriteLine("Parallel context session stopped: "+ex.GetType().Name);lock(gate)failed=true;}
            finally
            {
                if(coordinator!=null)await coordinator.DisposeAsync();if(strategic!=null)await strategic.DisposeAsync();hostLease?.Dispose();
                // Preserve staging on ambiguous interruption; only discard a
                // cleanly completed context or one never admitted.
                if(scratch!=null&&(closing&&!failed||coordinator==null))try{Directory.Delete(scratch,true);}catch{}
                lock(gate){finished=true;online.Clear();Volatile.Write(ref presentFlag,0);}
            }
        }
        public SectorReply Sector(string account,SectorRequest r)
        {
            lock(gate)
            {
                Prune();if(!ValidSector(r))return new(r.RequestId,"invalid",generation);
                if(sectors.TryGetValue(account,out var prior)&&prior.Request.RequestId==r.RequestId)return new(r.RequestId,prior.Request==r?prior.Result:"conflict",generation);
                if(r.Epoch!=epoch||r.Generation!=generation||roster==null||r.RosterRev!=roster.Revision||!Permit())return new(r.RequestId,"stale-view",generation);
                if(!profiles.Any(p=>p.Account==account&&p.Profile==r.Actor))return new(r.RequestId,"forbidden",generation);
                if(r.Action=="enter"&&ready&&!preparing&&coordinator==null&&!closing)
                {
                    entry[account]=r;sectors[account]=(r,"pending");if(entry.Count==profiles.Length){preparing=true;_ = Task.Run(Prepare);}
                    return new(r.RequestId,"pending",generation);
                }
                if(r.Action=="leave"&&coordinator!=null&&!preparing&&!closing)
                {sectors[account]=(r,"pending");closing=true;_ = Task.Run(Publish);return new(r.RequestId,"pending",generation);}
                return new(r.RequestId,"busy",generation);
            }
        }
        async Task Prepare()
        {
            try
            {
                var r=roster!;var visits=ordered.Select(p=>{var m=r.Members.Single(x=>x.Profile==p.Profile);return new CoopContextBarrier.Visit(p.Slot,p.Profile,$"{m.X}:{m.Y}:{m.Z}");}).ToArray();
                if(strategic!=null){await strategic.DisposeAsync();strategic=null;}
                barrier=new(engine,game,scratch!,seed!,Permit,stop);admitted=await barrier.PrepareAsync(visits[0],visits[1],world);
                // The original admitted anchor is itself a durable campaign
                // checkpoint before we permit any independent movement.
                owner.MarkWorkerDirty(id,epoch);var cp=admitted.Anchor;var (finance,life,inv)=ParseParallelReceipts(cp);
                if(!r.Members.SequenceEqual(life.Frame.Members)||!inventory!.Entries.SequenceEqual(inv.Entries))throw new InvalidDataException("Admission changed owned roster/inventory");
                long next=owner.CommitWorkerCheckpoint(id,epoch,generation,world,false,cp.Bytes,finance,null,life,stagedContext:new("parallel-entry-"+Guid.NewGuid().ToString("N"),priorHash));
                lock(gate){generation=next;priorHash=Hash(cp.Bytes);}
                var a=CoopContextProcess.Start(engine,game,scratch!,seed! with{Checkpoint=admitted.FirstEntry.Bytes},Permit,stop);CoopContextProcess? b=null;
                try
                {
                    b=CoopContextProcess.Start(engine,game,scratch!,seed! with{Checkpoint=admitted.SecondEntry.Bytes},Permit,stop);
                    await Task.WhenAll(a.InitializeAsync(2,world),b.InitializeAsync(2,world));
                    var context=new CoopContextCoordinator(Path.Combine(scratch!,"staging.sqlite"),epoch,generation,world,cp.Bytes,[new(a,admitted.FirstEntry),new(b,admitted.SecondEntry)],ordered.Select(p=>new CoopContextCoordinator.AccountActor(p.Account,p.Slot,p.Profile)).ToArray(),Permit);
                    stageId=Path.GetFileName(scratch!).Split('-').Last();
                    using(var db=owner.Open())CoopCampaignContextPublication.RegisterStage(db,new(stageId,id,epoch,generation,world,priorHash,visits[0].Slot,visits[0].Actor,visits[0].Sector,visits[1].Slot,visits[1].Actor,visits[1].Sector));
                    lock(gate){coordinator=context;foreach(var p in ordered){RefreshFrame(p);sectors[p.Account]=(entry[p.Account],"applied");}preparing=false;}
                }
                catch{await a.DisposeAsync();if(b!=null)await b.DisposeAsync();throw;}
            }
            catch(Exception ex){Console.Error.WriteLine("Parallel admission refused: "+ex.GetType().Name);lock(gate){failed=true;preparing=false;foreach(var (a,s) in entry)sectors[a]=(s,"unavailable");}finish.TrySetResult();}
        }
        async Task RecoverOutstandingStage()
        {
            CoopCampaignContextPublication.Stage? stage;byte[] checkpoint;int aggregate;
            using(var db=owner.Open())
            {
                stage=CoopCampaignContextPublication.ReadStage(db,null,id);if(stage==null)return;
                using var q=Cmd(db,null,"SELECT checkpoint,hash,dirty,epoch,generation,world FROM session_runtime WHERE campaign_id=$id",("$id",id));using var r=q.ExecuteReader();
                if(!r.Read()||r.GetString(1)!=stage.PriorHash||r.GetInt64(2)!=1||r.GetInt64(3)!=stage.Epoch||r.GetInt64(4)!=stage.Generation||r.GetInt64(5)!=stage.World)throw new InvalidDataException("Outstanding stage does not match main anchor");
                checkpoint=(byte[])r[0];if(Hash(checkpoint)!=stage.PriorHash)throw new InvalidDataException("Outstanding stage anchor damaged");r.Close();
                using var tx=db.BeginTransaction();var wallet=ReadWallet(db,tx,id);CheckWalletCheckpoint(wallet,stage.Generation,stage.PriorHash);aggregate=wallet.Aggregate;tx.Commit();
            }
            if(!ordered.Any(p=>p.Slot==stage.FirstSlot&&p.Profile==stage.FirstActor)||!ordered.Any(p=>p.Slot==stage.SecondSlot&&p.Profile==stage.SecondActor))throw new InvalidDataException("Outstanding stage ownership changed");
            var old=Path.Combine(owner.statePath,"parallel-context-"+id+"-"+stage.Id);var folder=new DirectoryInfo(old);var ledgerFile=new FileInfo(Path.Combine(old,"staging.sqlite"));
            if(!folder.Exists||folder.LinkTarget!=null||!ledgerFile.Exists||ledgerFile.LinkTarget!=null)throw new InvalidDataException("Outstanding private stage missing");
            lock(gate){epoch=stage.Epoch;generation=stage.Generation;world=stage.World;}
            while(!Present())await Task.Delay(150,stop);
            CoopSectorContextLedger.RecoveryJournal journal;using(var db=new SqliteConnection("Data Source="+ledgerFile.FullName+";Foreign Keys=True")){db.Open();var l=new CoopSectorContextLedger(db);journal=l.RecoverJournal(stage.Epoch,stage.Generation,stage.World,stage.PriorHash);}
            if(journal.Members.Any(m=>!ordered.Any(p=>p.Account==m.Account&&p.Profile==m.Actor)))throw new InvalidDataException("Outstanding journal owner changed");
            var originalSeed=new CoopContextProcess.Seed(checkpoint,ordered.Select(p=>new CoopContextProcess.Owner(p.Slot,p.Profile)).ToArray(),[],aggregate);
            var final=await CoopContextCrashRecovery.ReplayAsync(engine,game,folder.FullName,originalSeed,new(stage.FirstSlot,stage.FirstActor,stage.FirstSector),new(stage.SecondSlot,stage.SecondActor,stage.SecondSector),stage.World,journal,ordered.ToDictionary(p=>p.Profile,p=>p.Slot),Permit,stop);
            var (finance,life,inv)=ParseParallelReceipts(final);
            long committed=owner.CommitWorkerCheckpoint(id,stage.Epoch,stage.Generation,stage.World,false,final.Bytes,finance,null,life,stagedContext:new("parallel-recovery-"+stage.Id,stage.PriorHash,stage.Id));
            lock(gate){generation=committed;}
            try{Directory.Delete(folder.FullName,true);}catch{}
        }
        static (CoopFinanceReceipt Finance,LifeCheckpoint Life,InventoryFrame Inventory) ParseParallelReceipts(CoopContextProcess.Checkpoint cp)
        {
            var r=ParseRoster(cp.Receipts["lifecycle"]);var inv=ParseInventory(cp.Receipts["inventory"]);CheckInventory(r,inv);
            var d=ParseDepartures(cp.Receipts["departures"]);var arrivals=cp.Receipts.TryGetValue("arrivals",out var a)?ParseArrivals(a):[];
            var finance=CoopFinanceReceipt.Parse(cp.Receipts["finance"]+"\n");if(d.Length!=0||arrivals.Length!=0||finance.Entries.Length!=0)throw new InvalidDataException("Unsupported global context receipt");
            return(finance,new(r,d,arrivals),inv);
        }
        void RefreshFrame(ProfileAssignment p)
        {
            var raw=coordinator!.ReadPrivateFrame(p.Account,p.Profile)??throw new InvalidDataException("Missing private context view");
            var rr=ParseRoster(raw.Roster);owner.ValidateRoster(id,rr,profiles);
            var parsed=ParseTacticalMulti(raw.Tactical,p,rr,raw.Save,true,false,false,false)??throw new InvalidDataException("Invalid private context view");
            var rev=++revision;frames[p.Account]=parsed with{Rev=rev,Save=0,RosterRev=roster!.Revision};frameRevision[p.Account]=rev;
        }
        public CommandReply Command(string account,CommandRequest request)
        {
            lock(gate)
            {
                Prune();if(!ValidCommand(request)||request.Action!="walk"||request.Epoch!=epoch||coordinator==null||closing||preparing||!Permit())return new(request.RequestId,"unavailable",generation);
                var key=(account,request.RequestId!);if(commands.TryGetValue(key,out var existing))return new(request.RequestId,existing.Request==request?existing.Result:"conflict",generation);
                if(!profiles.Any(p=>p.Account==account&&p.Profile==request.Actor))return new(request.RequestId,"forbidden",generation);
                if(commands.Any(p=>p.Key.Item1==account&&p.Value.Result=="pending"))return new(request.RequestId,"busy",generation);
                if(!frameRevision.TryGetValue(account,out var rev)||request.Rev!=rev)return new(request.RequestId,"stale-view",generation);
                var f=coordinator.ReadPrivateFrame(account,request.Actor);if(f==null)return new(request.RequestId,"forbidden",generation);
                var walk=new CoopSectorContextLedger.Walk(account,request.RequestId!,epoch,generation,f.Sector,f.Lease,f.Revision,request.Actor,f.Grid,request.Grid!.Value);
                commands.Add(key,(request,walk,"pending"));_ = Task.Run(async()=>{
                    try{var result=await coordinator.WalkAsync(account,walk);lock(gate){commands[key]=(request,walk,result.Result);if(result.Result=="applied")RefreshFrame(profiles.Single(p=>p.Account==account));else if(result.Result=="barrier-required")failed=true;}}
                    catch{lock(gate){commands[key]=(request,walk,"unavailable");failed=true;}}
                });return new(request.RequestId,"pending",generation);
            }
        }
        async Task Publish()
        {
            try
            {
                var done=await barrier!.ReconcileAsync(coordinator!,admitted!,ordered.ToDictionary(p=>p.Profile,p=>p.Slot),"parallel-walks-"+Guid.NewGuid().ToString("N"));
                var cp=done.Candidate;var (finance,life,inv)=ParseParallelReceipts(cp);
                if(!roster!.Members.SequenceEqual(life.Frame.Members)||!inventory!.Entries.SequenceEqual(inv.Entries))throw new InvalidDataException("Walk publication changed owned roster/inventory");
                long next=owner.CommitWorkerCheckpoint(id,epoch,generation,world,false,cp.Bytes,finance,null,life,stagedContext:new("parallel-close-"+Guid.NewGuid().ToString("N"),priorHash,stageId));
                lock(gate){generation=next;foreach(var a in sectors.Keys.ToArray())if(sectors[a].Request.Action=="leave")sectors[a]=(sectors[a].Request,"applied");}
                // Allow heartbeat clients to receive the final confirmation;
                // then they reconnect through the normal authoritative session.
                try{await Task.Delay(1500,stop);}catch(OperationCanceledException) when(stop.IsCancellationRequested){}finish.TrySetResult();
            }
            catch(Exception ex){Console.Error.WriteLine("Parallel barrier refused: "+ex.GetType().Name);lock(gate){failed=true;foreach(var a in sectors.Keys.ToArray())if(sectors[a].Request.Action=="leave")sectors[a]=(sectors[a].Request,"unavailable");}finish.TrySetResult();}
        }
        public object Snapshot(string account,ref TacticalFrame? previous,SectorReply? sector,CommandReply? command)
        {
            lock(gate)
            {
                Prune();var p=profiles.Single(p=>p.Account==account);var frame=frames.GetValueOrDefault(account);object? projection=null;if(frame!=null){projection=ProjectionMessage(previous,frame);previous=frame;}
                if(sector==null&&sectors.TryGetValue(account,out var s))sector=new(s.Request.RequestId,s.Result,generation);
                if(command==null){var latest=commands.LastOrDefault(x=>x.Key.Item1==account);if(latest.Value.Request!=null)command=new(latest.Value.Request.RequestId,latest.Value.Result,generation);}
                var own=roster?.Members.SingleOrDefault(m=>m.Profile==p.Profile);var ownRows=roster?.Members.Where(m=>m.Slot==p.Slot).ToArray();
                return new{epoch,generation,phase=failed?"failed":ready?"paused":"starting",world,paused=ready,permit=false,online=online.Count,required=profiles.Length,observer=false,ready=false,clockEnabled=false,selectedSpeed=0,effectiveSpeed=0,actualSpeed=0,profile=p.Profile,own=own==null?null:new OwnProjection(true,own.Life,own.MaxLife,own.Agility,own.Assignment),projection,commandEnabled=coordinator!=null&&!closing&&!failed,motionEnabled=coordinator!=null&&!closing&&!failed,commandBusy=commands.Any(x=>x.Key.Item1==account&&x.Value.Result=="pending"),command,financeEnabled=true,rosterEnabled=true,rosterPending=roster==null,roster=ownRows,rosterRevision=roster?.Revision??0,inventoryEnabled=true,inventoryPending=inventory==null,inventory=inventory?.Entries.Where(x=>x.Owner==p.Slot).ToArray(),inventoryRevision=inventory?.Revision??0,sectorEntryEnabled=ready&&!failed,scene=frame==null?1:2,sectorView=frame?.Sector,sectorVisit=sector,parallelContext=true,parallelPreparing=preparing,parallelClosing=closing};
            }
        }
    }
    void SetParallelWorld(string id,long epoch,long generation,string hash,uint world)
    {
        using var c=Open();using var q=Cmd(c,null,"UPDATE session_runtime SET world=$w WHERE campaign_id=$id AND epoch=$e AND generation=$g AND hash=$h AND dirty=0 AND (world IS NULL OR world=$w)",("$w",(long)world),("$id",id),("$e",epoch),("$g",generation),("$h",hash));if(q.ExecuteNonQuery()!=1)throw new InvalidDataException("Original world disagrees with durable authority");
    }
}
