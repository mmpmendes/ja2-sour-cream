using System.Text.Json;
using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

static class NativeContextProcessQa
{
    static void Check(bool ok){if(!ok)throw new InvalidDataException("Native driver proof mismatch");}
    static string Hash(byte[] bytes)=>Convert.ToHexStringLower(SHA256.HashData(bytes));
    internal static async Task Run(string[] args)
    {
        Check(args.Length==5);var fixture=args[1];var engine=args[2];var game=args[3];var artifact=args[4];
        using var m=JsonDocument.Parse(File.ReadAllText(Path.ChangeExtension(fixture,".json")));var root=m.RootElement;
        byte[] source=File.ReadAllBytes(fixture);Check(root.GetProperty("kind").GetString()=="explicit-disposable-sc13-sector-context-fixture-v1"&&Hash(source)==root.GetProperty("sha256").GetString());
        uint world=root.GetProperty("world").GetUInt32();var seed=new CoopContextProcess.Seed(source,[new(1,51),new(2,52)],[],39000);bool present=true;
        using var timeout=new CancellationTokenSource(TimeSpan.FromMinutes(7));
        var barrier=new CoopContextBarrier(engine,game,artifact,seed,()=>present,timeout.Token);
        bool map=args[0]=="--sector-driver-map-qa";
        var admitted=map?await barrier.PrepareAsync(new(1,51,"13:2:0"),new(2,52,"13:3:0"),world):await barrier.PrepareAsync(new(2,52,"13:3:0"),new(1,51,"13:2:0"),world);
        var c13=map?admitted.SecondEntry:admitted.FirstEntry;var b13=map?admitted.FirstEntry:admitted.SecondEntry;var anchor=admitted.Anchor;
        Check(b13.GlobalFingerprint==c13.GlobalFingerprint&&anchor.GlobalFingerprint==c13.GlobalFingerprint);
        await using var a=CoopContextProcess.Start(engine,game,artifact,seed with{Checkpoint=b13.Bytes},()=>present,timeout.Token);
        await using var b=CoopContextProcess.Start(engine,game,artifact,seed with{Checkpoint=c13.Bytes},()=>present,timeout.Token);
        await Task.WhenAll(a.InitializeAsync(2,world),b.InitializeAsync(2,world));
        var positions=new[]{b13.Capsule!.Members.Single().Grid,c13.Capsule!.Members.Single().Grid};
        Check(a.Grid(1,51,"13:2:0")==positions[0]&&b.Grid(2,52,"13:3:0")==positions[1]&&positions.All(p=>p/160==(p+1)/160));
        var owners=new Dictionary<int,int>{{51,1},{52,2}};
        // Presence failure must not write a movement command or mutate state.
        present=false;try{await a.WalkAsync(b13,owners,1,51,positions[0]+1);throw new InvalidDataException("Missing pause");}catch(OperationCanceledException){}
        Check(!File.Exists(Path.Combine(a.PrivateDirectory,"command"))&&a.Save==0);present=true;
        await using var coordinator=new CoopContextCoordinator(Path.Combine(artifact,"driver-staging.sqlite"),1,0,world,anchor.Bytes,[new(a,b13),new(b,c13)],[new("player-1",1,51),new("player-2",2,52)],()=>present);
        var w1=new CoopSectorContextLedger.Walk("player-1","walk-1",1,0,"13:2:0",1,0,51,positions[0],positions[0]+1);
        var w2=new CoopSectorContextLedger.Walk("player-2","walk-2",1,0,"13:3:0",1,0,52,positions[1],positions[1]+1);
        Check(await coordinator.WalkAsync("player-2",w1)==new CoopContextCoordinator.WalkReply("forbidden",0));
        Check(coordinator.PrivateView("player-2",51)==null&&coordinator.PrivateView("player-1",51)!=null);
        var tasks=new[]{coordinator.WalkAsync("player-1",w1),coordinator.WalkAsync("player-2",w2)};
        var moves=await Task.WhenAll(tasks);Check(moves.All(r=>r.Result=="applied"&&r.ObservedPending)&&moves.Max(r=>r.Started)<moves.Min(r=>r.Finished));
        Check((await coordinator.WalkAsync("player-1",w1)).Result=="applied");
        var final=await coordinator.CloseAndDrainAsync();Check(final.Sectors.Length==2&&final.Members.All(p=>p.Grid==positions[p.Actor-51]+1)&&Hash(coordinator.ReadCanonical())==Hash(anchor.Bytes));
        Check(final.Sectors.All(h=>Hash(coordinator.ReadStagedCheckpoint(h))==h.Hash));
        Check((await coordinator.WalkAsync("player-1",w1 with{Id="late"})).Result=="barrier-or-absent");
        // Original reconciliation is now part of C# barrier, not Python.
        var committed=await barrier.ReconcileAsync(coordinator,admitted,owners,"native-csharp-barrier",args[0]=="--sector-driver-fallback-qa",returnToMap:map);
        Check((!map||committed.Candidate.Capsule==null)&&committed.Head.GlobalRevision==1&&committed.Head.Hash==Hash(committed.Candidate.Bytes)&&(!args[0].EndsWith("fallback-qa")||committed.SerialFallback));
        CampaignContextPublicationQa.Run(anchor.Bytes,committed.Candidate.Bytes,Path.Combine(artifact,"main-campaign-authority.sqlite"));
        var result=new{nativeDriver=true,coordinator=true,realConcurrentWalks=2,observedPending=true,absentRejected=true,world,globalAuthorityUnchangedUntilBarrier=true,stagingPersisted=true,originalReconciliation=true,realWalletPublication=true,serialFallback=committed.SerialFallback,refusal=committed.Refusal,hash=committed.Head.Hash};
        File.WriteAllText(Path.Combine(artifact,"result.json"),JsonSerializer.Serialize(result));Console.WriteLine(JsonSerializer.Serialize(result));
    }
}
