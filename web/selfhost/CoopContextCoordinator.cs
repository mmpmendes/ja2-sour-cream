using Microsoft.Data.Sqlite;

// Owns one private staging database for one campaign while the existing main
// authority is held at a safe barrier. Only the campaign supervisor can create
// this object; it never exposes capsule bytes or publishes a campaign itself.
internal sealed class CoopContextCoordinator : IAsyncDisposable
{
    internal sealed record AccountActor(string Account,int Slot,int Profile);
    internal sealed record Entry(CoopContextProcess Process,CoopContextProcess.Checkpoint Checkpoint);
    internal sealed record PrivateFrame(string Tactical,string Roster,long Save,long Lease,long Revision,int Grid,string Sector);
    internal sealed record WalkReply(string Result,long Revision,bool ObservedPending=false,long Started=0,long Finished=0);
    sealed class Local(Entry entry)
    {
        public CoopContextProcess Process{get;}=entry.Process;
        public CoopContextProcess.Checkpoint Head{get;set;}=entry.Checkpoint;
        public bool Busy;
        public Dictionary<int,string> Views{get;}=[];public string Roster="";public long Lease=1,Revision;
    }
    readonly object gate=new();readonly SqliteConnection db;readonly CoopSectorContextLedger ledger;
    readonly Dictionary<string,Local> locals=[];readonly Dictionary<int,AccountActor> owners;readonly IReadOnlyDictionary<int,int> slots;
    readonly Func<bool> present;readonly long epoch,global;readonly uint world;readonly string fingerprint;readonly List<Task> pending=[];
    bool closed,faulted,disposed;
    internal CoopContextCoordinator(string privateDb,long epoch,long global,uint world,byte[] canonical,Entry[] entries,AccountActor[] owned,Func<bool> allPresent)
    {
        if(entries.Length<2||entries.Length>10||owned.Length<2||!allPresent()||File.Exists(privateDb)||owned.Select(p=>p.Profile).Distinct().Count()!=owned.Length||
           owned.Any(p=>p.Account.Length==0||p.Slot is <1 or >10||p.Profile is <0 or >=200))throw new InvalidDataException("Invalid private campaign context admission");
        this.epoch=epoch;this.global=global;this.world=world;present=allPresent;owners=owned.ToDictionary(p=>p.Profile);slots=owned.ToDictionary(p=>p.Profile,p=>p.Slot);fingerprint=entries[0].Checkpoint.GlobalFingerprint;
        db=new SqliteConnection("Data Source="+privateDb+";Foreign Keys=True");db.Open();ledger=new(db);
        try
        {
            ledger.Create();ledger.Initialize(epoch,global,world,fingerprint);ledger.InitializeAuthority(canonical);
            foreach(var entry in entries)
            {
                var cp=entry.Checkpoint;var capsule=cp.Capsule??throw new InvalidDataException("No original entry capsule");
                if(cp.World!=world||cp.GlobalFingerprint!=fingerprint||!locals.TryAdd(capsule.Sector,new(entry))||capsule.Members.Any(m=>!owners.TryGetValue(m.Profile,out var a)||a.Slot!=m.Slot))throw new InvalidDataException("Context entry mismatch");
                ledger.Register(capsule.Sector,cp.Bytes,capsule.Members.Select(m=>(m.Profile,owners[m.Profile].Account,m.Grid)).ToArray());
                ledger.RegisterProfiles(capsule.Sector,capsule.Profiles.Where(p=>p.Value.Snapshot!=null).Select(p=>(p.Key,p.Value.Snapshot!)).ToArray());
                CaptureViews(locals[capsule.Sector]);
            }
            ledger.OpenAdmission();
        }
        catch{db.Dispose();throw;}
    }
    void CaptureViews(Local local)
    {
        var capsule=local.Head.Capsule!;local.Roster=local.Process.PrivateRoster();local.Views.Clear();foreach(var slot in capsule.Members.Select(m=>m.Slot).Distinct())local.Views.Add(slot,local.Process.PrivateView(slot,capsule.Sector));
    }
    // For use by existing server-side tactical parser only. The calling
    // account is authenticated by SessionSocket; no arbitrary sector lookup.
    internal string? PrivateView(string authenticatedAccount,int actingProfile)
    {
        lock(gate)
        {
            if(disposed||faulted||!owners.TryGetValue(actingProfile,out var owner)||owner.Account!=authenticatedAccount)return null;
            var local=locals.Values.SingleOrDefault(l=>l.Head.Capsule!.Members.Any(m=>m.Profile==actingProfile));
            return local!=null&&local.Views.TryGetValue(owner.Slot,out var view)?view:null;
        }
    }
    internal PrivateFrame? ReadPrivateFrame(string authenticatedAccount,int actingProfile)
    {
        lock(gate)
        {
            if(disposed||faulted||!owners.TryGetValue(actingProfile,out var owner)||owner.Account!=authenticatedAccount)return null;
            var local=locals.Values.SingleOrDefault(l=>l.Head.Capsule!.Members.Any(m=>m.Profile==actingProfile));
            if(local==null||!local.Views.TryGetValue(owner.Slot,out var view))return null;
            var m=local.Head.Capsule!.Members.Single(m=>m.Profile==actingProfile);
            return new(view,local.Roster,long.Parse(view.Split(' ')[2]),local.Lease,local.Revision,m.Grid,local.Head.Capsule.Sector);
        }
    }
    internal Task<WalkReply> WalkAsync(string authenticatedAccount,CoopSectorContextLedger.Walk request)
    {
        lock(gate)
        {
            pending.RemoveAll(t=>t.IsCompleted);
            if(disposed||closed||faulted||!present())return Task.FromResult(new WalkReply("barrier-or-absent",request.Revision));
            if(request.Account!=authenticatedAccount||!owners.TryGetValue(request.Actor,out var owner)||owner.Account!=authenticatedAccount||!locals.TryGetValue(request.Sector,out var local))return Task.FromResult(new WalkReply("forbidden",request.Revision));
            if(local.Busy)return Task.FromResult(new WalkReply("busy-sector",request.Revision));
            var reply=ledger.Begin(request);if(reply.Result!="pending")return Task.FromResult(new WalkReply(reply.Result,reply.Revision));
            local.Busy=true;var task=RunWalk(local,owner,request);pending.Add(task);return task;
        }
    }
    async Task<WalkReply> RunWalk(Local local,AccountActor owner,CoopSectorContextLedger.Walk request)
    {
        try
        {
            var movement=await local.Process.WalkAsync(local.Head,slots,owner.Slot,owner.Profile,request.To);
            lock(gate)
            {
                if(faulted||disposed){ledger.Fence(request.Sector);return new("barrier-required",request.Revision);}
                var cp=movement.Checkpoint;
                if(cp.World!=world||cp.GlobalFingerprint!=fingerprint)throw new InvalidDataException("Context global anchor changed");
                var reply=ledger.Complete(new(request.Account,request.Id,request.Epoch,request.GlobalRevision,request.Sector,request.Lease,request.Revision,request.Actor,request.From,request.To,world,fingerprint,cp.Bytes,movement.Effects));
                local.Head=cp;local.Revision=reply.Revision;CaptureViews(local);
                return new(reply.Result,reply.Revision,movement.ObservedPending,movement.Started,movement.Finished);
            }
        }
        catch(Exception ex) when(ex is InvalidDataException or IOException or TimeoutException or OperationCanceledException or InvalidOperationException or SqliteException)
        {
            lock(gate)
            {
                // No staged checkpoint can become authoritative after a
                // failed scope/permit. Fence both future writes and this lease;
                // supervisor must recover/replay through original authority.
                faulted=true;closed=true;ledger.CloseAdmission();ledger.Fence(request.Sector);return new("barrier-required",request.Revision);
            }
        }
        finally{lock(gate)local.Busy=false;}
    }
    internal async Task<CoopSectorContextLedger.Manifest> CloseAndDrainAsync()
    {
        Task[] tasks;lock(gate){closed=true;ledger.CloseAdmission();tasks=pending.ToArray();}
        await Task.WhenAll(tasks);lock(gate){if(faulted||disposed)throw new InvalidDataException("Context barrier needs original authority recovery");return ledger.Freeze();}
    }
    internal byte[] ReadStagedCheckpoint(CoopSectorContextLedger.Head head)
    {lock(gate){if(!closed||faulted||disposed)throw new InvalidOperationException("Closed verified barrier required");return ledger.ReadCheckpoint(head.Sector,head.Lease);}}
    internal byte[] ReadCanonical(){lock(gate)return ledger.ReadAuthority().Checkpoint;}
    internal CoopSectorContextLedger.Walk[] AcceptedWalks()
    {lock(gate){if(!closed||faulted||disposed)throw new InvalidOperationException("Closed valid barrier required");return ledger.AcceptedWalks();}}
    internal CoopContextProcess.Checkpoint ReadStagedHead(CoopSectorContextLedger.Head head)
    {lock(gate){var data=ReadStagedCheckpoint(head);var local=locals[head.Sector];if(!data.SequenceEqual(local.Head.Bytes))throw new InvalidDataException("Staged head mismatch");return local.Head;}}
    internal CoopSectorContextLedger.AuthorityHead PublishCandidate(string batch,CoopSectorContextLedger.Manifest manifest,string prior,CoopSectorContextLedger.ReconciledSector[] proofs,byte[] final)
    {lock(gate){if(!closed||faulted||disposed)throw new InvalidOperationException("Closed valid context barrier required");return ledger.PublishReconciled(batch,manifest,prior,proofs,final);}}
    public async ValueTask DisposeAsync()
    {
        Task[] tasks;lock(gate){if(disposed)return;closed=true;ledger.CloseAdmission();tasks=pending.ToArray();}
        try{await Task.WhenAll(tasks);}finally{lock(gate){disposed=true;db.Dispose();}foreach(var l in locals.Values)await l.Process.DisposeAsync();}
    }
}
