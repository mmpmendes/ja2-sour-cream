using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;

// Private process driver for a peaceful original surface context. All paths,
// ownership and the seed checkpoint are supplied by the campaign supervisor,
// never by a browser. Does not publish a campaign or grant strategic time.
internal sealed partial class CoopContextProcess : IAsyncDisposable
{
    internal enum Mode { Walk,Projection,Candidate }
    internal sealed record Owner(int Slot,int Profile);
    internal sealed record Options(bool Move=false,string? CreditAccount=null,string[]? CreditOwners=null,string[]? RpcOwners=null,bool NpcStory=false,
        string? Turns=null,ulong TurnSeed=0,bool Money=false,bool Aid=false,bool PathStop=false,bool Stealth=false,bool Doors=false,bool Rooms=false,bool Ground=false,
        string? PayrollBudget=null,long WalletGeneration=0);
    internal sealed record Seed(byte[] Checkpoint,Owner[] Imps,string[] Recruits,int Aggregate,Options? Settings=null);
    internal sealed record State(string Phase,long Serial,uint World,long Save,bool Paused,int Compression,int Hold,int Scene);
    internal sealed record Checkpoint(byte[] Bytes,CoopNativeContextCapsule.Capsule? Capsule,string GlobalFingerprint,long Serial,uint World,Dictionary<string,string> Receipts);
    internal sealed record Move(Checkpoint Checkpoint,CoopSectorContextLedger.ProfileDelta[] Effects,long Started,long Finished,bool ObservedPending);
    readonly Process process;readonly Mode mode;readonly Options options;readonly string scratch,ipc;readonly Func<bool> present;readonly CancellationToken stop;
    long permit,command,visit,save;bool disposed;readonly SemaphoreSlim operation=new(1,1);
    readonly object permitGate=new();readonly CancellationTokenSource heartbeatStop=new();readonly Task heartbeat;
    static void Check(bool ok,string detail){if(!ok)throw new InvalidDataException(detail);}
    static string Number(long n)=>n.ToString(CultureInfo.InvariantCulture);
    internal string PrivateDirectory=>ipc; // internal QA and adapter only
    internal long Save=>save;
    CoopContextProcess(Process process,string scratch,string ipc,Func<bool> present,CancellationToken stop,Mode mode,Options options){this.options=options;this.mode=mode;this.process=process;this.scratch=scratch;this.ipc=ipc;this.present=present;this.stop=stop;heartbeat=Task.Run(Heartbeat);}
    async Task Heartbeat()
    {
        try{while(!heartbeatStop.IsCancellationRequested&&!stop.IsCancellationRequested&&!process.HasExited){Pulse(present());await Task.Delay(150,heartbeatStop.Token);}}
        catch(OperationCanceledException) when(heartbeatStop.IsCancellationRequested||stop.IsCancellationRequested){}
        catch(IOException){}catch(InvalidDataException){} // native watchdog fails closed if private IPC is lost
    }
    internal static CoopContextProcess Start(string engine,string game,string privateParent,Seed seed,Func<bool> allPresent,CancellationToken stop,Mode mode=Mode.Walk)
    {
        if(!OperatingSystem.IsLinux())throw new PlatformNotSupportedException("Native context requires Linux");
        Check(File.Exists(engine)&&Directory.Exists(game)&&Directory.Exists(privateParent),"Context environment unavailable");
        Check(seed.Checkpoint.Length is >0 and <=16777216&&seed.Aggregate>=0&&seed.Imps.Length is >=2 and <=10&&
            seed.Imps.All(p=>p.Slot is >=1 and <=10&&p.Profile is >=0 and <200)&&seed.Imps.Select(p=>p.Slot).Distinct().Count()==seed.Imps.Length&&seed.Imps.Select(p=>p.Profile).Distinct().Count()==seed.Imps.Length&&seed.Recruits.Length<=18,"Invalid native context seed");
        foreach(var row in seed.Recruits){var f=row.Split(' ');Check(f.Length==4&&f.All(x=>uint.TryParse(x,out _)),"Invalid recruit seed");}
        var scratch=Directory.CreateDirectory(Path.Combine(privateParent,"context-"+Guid.NewGuid().ToString("N")),UnixFileMode.UserRead|UnixFileMode.UserWrite|UnixFileMode.UserExecute).FullName;
        try
        {
            var ipc=Directory.CreateDirectory(Path.Combine(scratch,"ipc")).FullName;var home=Directory.CreateDirectory(Path.Combine(scratch,"home",".ja2","SavedGames")).FullName;
            File.WriteAllBytes(Path.Combine(home,"CoopSession.sav"),seed.Checkpoint);
            File.WriteAllLines(Path.Combine(ipc,"profiles"),seed.Imps.OrderBy(p=>p.Slot).Select(p=>$"{p.Slot} {p.Profile}"));
            File.WriteAllLines(Path.Combine(ipc,"recruits"),seed.Recruits);File.WriteAllText(Path.Combine(ipc,"finance-start"),Number(seed.Aggregate)+"\n");
            var psi=new ProcessStartInfo(engine){WorkingDirectory=Path.GetDirectoryName(engine)!,UseShellExecute=false,RedirectStandardOutput=true,RedirectStandardError=true};
            foreach(var arg in new[]{"-gamedir",game,"-window","-nosound"})psi.ArgumentList.Add(arg);
            psi.Environment.Clear();psi.Environment["PATH"]="/usr/bin:/bin";psi.Environment["HOME"]=Path.Combine(scratch,"home");
            psi.Environment["SDL_VIDEODRIVER"]="dummy";psi.Environment["SDL_RENDER_DRIVER"]="software";psi.Environment["SDL_AUDIODRIVER"]="dummy";
            psi.Environment["SC13_SESSION_DIR"]=ipc;psi.Environment["SC13_SESSION_LOCK"]=Path.Combine(scratch,"native.lock");
            foreach(var flag in new[]{"FINANCE","RECRUIT","ROSTER","LIFECYCLE","GROUPS","CLOCK","INVENTORY","MULTI","MOTION","SECTOR","SECTOR_ENTRY","QA_SECTOR_CAPSULE"})psi.Environment["SC13_SESSION_"+flag]="1";
            var opts=seed.Settings??new Options();void Flag(string f)=>psi.Environment["SC13_SESSION_"+f]="1";
            if(opts.Move)Flag("MOVE");
            if(opts.CreditAccount!=null){Check(opts.CreditOwners!=null,"Missing private credit state");File.WriteAllText(Path.Combine(ipc,"credit-account-start"),opts.CreditAccount);File.WriteAllLines(Path.Combine(ipc,"credit-recruits"),opts.CreditOwners!);Flag("CREDIT");}
            if(opts.NpcStory||opts.RpcOwners!=null){Flag("NPC_PROOF");Flag("UNDERGROUND_PROOF");Flag("NPC_STORY_PROOF");}
            if(opts.RpcOwners!=null){File.WriteAllLines(Path.Combine(ipc,"rpc-owners"),opts.RpcOwners);Flag("RPC_PROOF");}
            if(opts.Turns!=null){Flag("ENCOUNTER_QUEUE");Flag("BATTLE_ENTRY");Flag("MULTI_ENTRY");Flag("INITIATIVE");File.WriteAllText(Path.Combine(ipc,"initiative-start"),opts.Turns);File.WriteAllText(Path.Combine(ipc,"initiative-seed"),opts.TurnSeed.ToString(CultureInfo.InvariantCulture));}
            if(opts.Money){Flag("LOOT");Flag("MONEY");}
            if(opts.Aid){Check(opts.Turns!=null,"Aid journal requires original round state");Flag("COMBAT_ACTIONS");Flag("AID_PROOF");}
            if(opts.PathStop)Flag("PATH_STOP_PROOF");if(opts.Stealth)Flag("STEALTH_PROOF");if(opts.Doors)Flag("DOOR_VIEW_PROOF");if(opts.Rooms)Flag("ROOM_VIEW_PROOF");if(opts.Ground)Flag("VISIBLE_LOOT_PROOF");
            psi.Environment.Remove("SC13_SESSION_CONTAINER_VIEW_PROOF"); // not supported in parallel contexts
            psi.Environment.Remove("SC13_SESSION_CONTAINER_ACTION_PROOF");
            psi.Environment.Remove("SC13_SESSION_CONTAINER_PICKUP_PROOF");
            psi.Environment.Remove("SC13_SESSION_CONTAINER_COMBAT_PICKUP_PROOF");
            if(opts.PayrollBudget!=null){Check(opts.RpcOwners!=null&&opts.Turns!=null,"Payroll needs original ownership and queue");Flag("RPC_PAYROLL");}
            if(mode!=Mode.Walk)psi.Environment["SC13_SESSION_QA_MAP_SNAPSHOT"]="1";
            if(mode==Mode.Candidate)foreach(var flag in new[]{"QA_MAP_PATCH","QA_ACTOR_PATCH","QA_PROFILE_APPLY","QA_PROFILE_UNLOADED","QA_DEFER_RECONCILIATION"})psi.Environment["SC13_SESSION_"+flag]="1";
            var p=Process.Start(psi)??throw new IOException("Native context did not start");
            // Drain output without logging native/private paths or unbounded buffers.
            p.OutputDataReceived+=(_,_)=>{};p.ErrorDataReceived+=(_,_)=>{};p.BeginOutputReadLine();p.BeginErrorReadLine();
            return new(p,scratch,ipc,allPresent,stop,mode,opts);
        }
        catch{Directory.Delete(scratch,true);throw;}
    }
    void Atomic(string name,string text)
    {
        Check(!disposed&&Path.GetFileName(name)==name,"Invalid IPC path");var path=Path.Combine(ipc,name);var temp=path+".new";File.WriteAllText(temp,text);File.Move(temp,path,true);
    }
    byte[] Read(string name,int max)
    {
        Check(Path.GetFileName(name)==name,"Invalid IPC file");var f=new FileInfo(Path.Combine(ipc,name));
        Check(f.Exists&&f.LinkTarget is null&&f.Length<=max,"Missing or oversized native IPC");var b=File.ReadAllBytes(f.FullName);Check(b.Length<=max,"Oversized native IPC");return b;
    }
    string Text(string name,int max=65536)=>System.Text.Encoding.UTF8.GetString(Read(name,max)).Trim();
    string? Optional(string name,int max=65536)=>File.Exists(Path.Combine(ipc,name))?Text(name,max):null;
    void Pulse(bool all){lock(permitGate){long n=Interlocked.Read(ref save);var extra=options.Turns!=null?$" {n}":"";if(options.PayrollBudget!=null)extra+=$" {checked(options.WalletGeneration+n)} {options.PayrollBudget}";Atomic("permit",$"{++permit} 0 {(all?1:0)} {DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+1000} 0{extra}\n");}}
    void CheckLive()
    {
        stop.ThrowIfCancellationRequested();if(!present()){Pulse(false);throw new OperationCanceledException("Active campaign member absent");}
        Check(!process.HasExited&&!File.Exists(Path.Combine(ipc,"error")),"Original context stopped");
        Pulse(true);
    }
    State? ReadState()
    {
        var value=Optional("status",512);if(value is null)return null;var f=value.Split(' ');Check(f.Length==8,"Invalid native status");
        Check(f[0] is "starting" or "paused" or "running" or "checkpoint-pending" or "due-encounter" or "transition" or "native-hold","Unexpected native phase");
        return new(f[0],long.Parse(f[1]),uint.Parse(f[2]),long.Parse(f[3]),f[4]=="1",int.Parse(f[5]),int.Parse(f[6]),int.Parse(f[7]));
    }
    async Task<State> WaitAsync(Func<State,bool> predicate,int seconds)
    {
        var watch=Stopwatch.StartNew();State? last=null;while(watch.Elapsed.TotalSeconds<seconds){CheckLive();last=ReadState();if(last!=null&&predicate(last))return last;await Task.Delay(95,stop);}
        throw new TimeoutException($"Original context did not reach a safe boundary (phase={last?.Phase}, scene={last?.Scene}, save={last?.Save}, world={last?.World})");
    }
    static bool AtBoundary(State s,int scene,long n,uint world)=>s.Paused&&s.Scene==scene&&s.Save==n&&s.World==world&&s.Compression==0;
    static bool Settled(State s,int scene,long n,uint world)=>s.Phase=="paused"&&AtBoundary(s,scene,n,world);
    bool CheckpointReady(State s,int scene,long n,uint world)=>AtBoundary(s,scene,n,world)&&(s.Phase=="paused"||(options.PayrollBudget!=null&&s.Phase=="native-hold"));
    // Native payroll deliberately holds after saving until a new wallet
    // revision is acknowledged. This is a private zero-compression worker:
    // acknowledge only the already verified, unchanged wallet checkpoint.
    async Task Acknowledge(Checkpoint checkpoint,int scene)
    {
        Check(checkpoint.Receipts["departures"]=="departures-2 0"&&checkpoint.Receipts.GetValueOrDefault("arrivals","arrivals-1 0")=="arrivals-1 0","Local lifecycle effect requires global barrier");
        Interlocked.Exchange(ref save,checkpoint.Serial);Pulse(present());
        await WaitAsync(s=>Settled(s,scene,checkpoint.Serial,checkpoint.World),15);
    }
    internal async Task InitializeAsync(int scene,uint world)
    {await operation.WaitAsync(stop);try{await WaitAsync(s=>Settled(s,scene,0,world)&&Optional("roster")!=null,75);}finally{operation.Release();}}
    internal async Task<uint> InitializeAsync(int scene)
    {await operation.WaitAsync(stop);try{return (await WaitAsync(s=>Settled(s,scene,0,s.World)&&Optional("roster")!=null,75)).World;}finally{operation.Release();}}
    internal string PrivateRoster()=>Text("roster",16384);
    internal string PrivateInventory()=>Text("inventory",65536);
    // Internal only; the campaign supervisor must parse via its existing
    // authenticated tactical projection and never return this raw IPC text.
    internal string PrivateView(int slot,string sector)
    {
        var text=Text($"tactical-{slot}");var h=text.Split('\n')[0].Split(' ');
        Check(h.Length==7&&h[1]=="v2"&&long.Parse(h[2])==save&&string.Join(":",h.Skip(4))==sector,"Stale/private tactical projection");return text;
    }
    internal int Grid(int slot,int actor,string sector)
    {
        var rows=PrivateView(slot,sector).Split('\n',StringSplitOptions.RemoveEmptyEntries);var header=rows[0].Split(' ');
        Check(header.Length==7&&header[1]=="v2"&&long.Parse(header[2])==save&&string.Join(":",header.Skip(4))==sector,"Stale/private tactical projection");
        var a=rows.Skip(1).Where(r=>r.StartsWith("A ")).Select(r=>r.Split(' ')).Single(r=>int.Parse(r[1])==actor&&int.Parse(r[2])==slot);return int.Parse(a[5]);
    }
    string Revision(int slot,string file)
    {
        var h=Text(file).Split('\n')[0].Split(' ');Check(h.Length>=2&&long.TryParse(h[file=="roster"?1:0],out _),"Invalid native revision");return h[file=="roster"?1:0];
    }
    Checkpoint ReadCheckpoint(long serial,uint world,string? sector)
    {
        string name=$"checkpoint-{serial}";Check(uint.Parse(Text(name+".world",32))==world,"Local clock changed");
        var finance=Text(name+".finance",1024).Split('\n');var f=finance[0].Split(' ');
        Check(finance.Length==1&&f.Length==4&&f[0]=="sc13-finance-1"&&f[1]==f[2]&&f[3]=="0","Local finance effect requires global barrier");
        string Canonical(string suffix){var rows=Text(name+suffix).Split('\n');var hdr=rows[0].Split(' ');Check(hdr.Length>=3&&long.Parse(hdr[2])==serial,"Invalid checkpoint sidecar");return string.Join('\n',rows.Skip(1));}
        var scope=world+"\n"+finance[0]+"\n"+Canonical(".lifecycle")+"\n"+Canonical(".inventory");
        if(options.CreditAccount!=null)scope+="\n"+Text(name+".credit",8192);
        if(options.Turns!=null)scope+="\n"+Text(name+".turns",4096);
        if(options.Aid)scope+="\n"+Text(name+".aid",16384);
        var global=Convert.ToHexStringLower(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(scope)));
        var receipts=new Dictionary<string,string>{{"finance",Text(name+".finance",1024)},{"lifecycle",Text(name+".lifecycle",16384)},{"inventory",Text(name+".inventory",65536)},{"departures",Text(name+".departures",4096)}};
        if(Optional(name+".arrivals",16384) is {} arrivals)receipts.Add("arrivals",arrivals);
        if(options.CreditAccount!=null)receipts.Add("credit",Text(name+".credit",8192));
        if(options.Turns!=null)receipts.Add("turns",Text(name+".turns",4096));
        if(options.Aid){var aid=Text(name+".aid",16384);Check(aid=="aid-1 0","Local aid effect requires global barrier");receipts.Add("aid",aid);}
        Check(Optional(name+".meanwhile",80)==null,"Original cinematic requires ordinary authority");
        return new(Read(name+".sav",16777216),sector is null?null:CoopNativeContextCapsule.ReadLoaded(ipc,serial,sector,world),global,serial,world,receipts);
    }
    internal async Task<Checkpoint> VisitAsync(int slot,int actor,string sector,bool enter,uint world)
    {
        await operation.WaitAsync(stop);try
        {
            int from=enter?1:2,to=enter?2:1;await WaitAsync(s=>Settled(s,from,save,world),15);
            long seq=++visit,next=save+1;Atomic("sector",$"{seq} {slot} {actor} {Revision(slot,"roster")} {(enter?"enter":"leave")}\n");
            await WaitAsync(s=>{var receipt=Optional("sector-result",128);if(receipt==$"{seq} rejected {save}")throw new InvalidDataException("Original sector visit rejected");return receipt==$"{seq} applied {next}"&&CheckpointReady(s,to,next,world);},45);
            var checkpoint=ReadCheckpoint(next,world,enter?sector:null);await Acknowledge(checkpoint,to);return checkpoint;
        }
        finally{operation.Release();}
    }
    internal async Task<Move> WalkAsync(Checkpoint before,IReadOnlyDictionary<int,int> ownedSlots,int slot,int actor,int target)
    {
        await operation.WaitAsync(stop);try
        {
            var capsule=before.Capsule??throw new InvalidDataException("Missing context entry capsule");
            Check(ownedSlots.TryGetValue(actor,out int owner)&&owner==slot&&capsule.Members.Any(m=>m.Profile==actor&&m.Slot==slot)&&target is >=0 and <25600,"Forbidden context movement");
            await WaitAsync(s=>Settled(s,2,save,before.World),15);
            Check(Grid(slot,actor,capsule.Sector)==capsule.Members.Single(m=>m.Profile==actor).Grid,"Local position disagrees with anchored entry");
            var seq=++command;long next=save+1;var started=Stopwatch.GetTimestamp();bool pending=false;
            Atomic("command",$"{seq} {slot} {actor} {Revision(slot,$"tactical-{slot}")} walk {target}\n");
            await WaitAsync(s=>{pending|=s.Phase=="checkpoint-pending";var receipt=Optional("command-result",128);if(receipt==$"{seq} rejected {save}")throw new InvalidDataException("Original walk rejected");return receipt==$"{seq} applied {next}"&&CheckpointReady(s,2,next,before.World);},100);
            var result=ReadCheckpoint(next,before.World,capsule.Sector);
            Check(result.GlobalFingerprint==before.GlobalFingerprint,"Unreconciled global context effect");
            var effects=CoopNativeContextCapsule.ValidateLocalWalk(capsule,result.Capsule!,ownedSlots,actor,target);
            await Acknowledge(result,2);Check(Grid(slot,actor,capsule.Sector)==target,"Unreconciled original position");
            return new(result,effects,started,Stopwatch.GetTimestamp(),pending);
        }
        finally{operation.Release();}
    }
    public async ValueTask DisposeAsync()
    {
        if(disposed)return;await operation.WaitAsync();try
        {
            if(disposed)return;heartbeatStop.Cancel();try{await heartbeat;}catch{}try{Pulse(false);}catch{}disposed=true;heartbeatStop.Dispose();
            if(!process.HasExited)try{process.Kill(true);}catch{}try{await process.WaitForExitAsync();}catch{}process.Dispose();
            try{Directory.Delete(scratch,true);}catch{}
        }finally{operation.Release();}
    }
}
