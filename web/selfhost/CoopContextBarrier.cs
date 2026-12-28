using System.Security.Cryptography;

// Original serialized admission and reconciliation for exactly two peaceful
// surface sectors. This is the private supervisor-side operation, not a
// browser API. A rejected preimage never publishes a candidate.
internal sealed class CoopContextBarrier(string engine,string game,string privateParent,CoopContextProcess.Seed seed,Func<bool> present,CancellationToken cancel)
{
    internal sealed record Visit(int Slot,int Actor,string Sector);
    internal sealed record Admitted(Visit First,Visit Second,CoopContextProcess.Checkpoint FirstEntry,CoopContextProcess.Checkpoint SecondEntry,CoopContextProcess.Checkpoint Anchor,CoopNativeUnloadedProjection.Projection FirstBefore,CoopNativeUnloadedProjection.Projection SecondBefore);
    internal sealed record Published(CoopSectorContextLedger.AuthorityHead Head,CoopContextProcess.Checkpoint Candidate,bool SerialFallback=false,string? Refusal=null);
    sealed record Unloaded(CoopNativeUnloadedProjection.Projection Projection,CoopContextProcess.Checkpoint Anchor,CoopContextProcess.Checkpoint OtherEntry);
    static void Check(bool yes,string detail){if(!yes)throw new InvalidDataException(detail);}
    static string Hash(byte[] bytes)=>Convert.ToHexStringLower(SHA256.HashData(bytes));
    CoopContextProcess Start(byte[] checkpoint,CoopContextProcess.Mode mode)=>CoopContextProcess.Start(engine,game,privateParent,seed with{Checkpoint=checkpoint},present,cancel,mode);
    async Task<Unloaded> Unload(CoopContextProcess.Checkpoint source,Visit local,Visit other,uint world)
    {
        await using var p=Start(source.Bytes,CoopContextProcess.Mode.Projection);await p.InitializeAsync(2,world);
        await p.VisitAsync(local.Slot,local.Actor,local.Sector,false,world);
        var entry=await p.VisitAsync(other.Slot,other.Actor,other.Sector,true,world);
        var anchor=await p.VisitAsync(other.Slot,other.Actor,other.Sector,false,world);
        var snapshot=await p.SnapshotAsync(local.Sector,world);
        Check(source.GlobalFingerprint==entry.GlobalFingerprint&&source.GlobalFingerprint==anchor.GlobalFingerprint,"Original admission changed global finance/roster/inventory");
        return new(snapshot,anchor,entry);
    }
    internal async Task<Admitted> PrepareAsync(Visit first,Visit second,uint world)
    {
        Check(first.Sector!=second.Sector&&first.Actor!=second.Actor,"Two distinct original sectors required");
        CoopContextProcess.Checkpoint a;
        await using(var p=Start(seed.Checkpoint,CoopContextProcess.Mode.Walk))
        {await p.InitializeAsync(1,world);a=await p.VisitAsync(first.Slot,first.Actor,first.Sector,true,world);}
        var exact=await Unload(a,first,second,world);
        // Regenerate the second sector's exact unloaded preimage from the
        // very same canonical anchor through original first-sector reentry.
        CoopNativeUnloadedProjection.Projection secondBefore;
        await using(var p=Start(exact.Anchor.Bytes,CoopContextProcess.Mode.Projection))
        {await p.InitializeAsync(1,world);await p.VisitAsync(first.Slot,first.Actor,first.Sector,true,world);await p.VisitAsync(first.Slot,first.Actor,first.Sector,false,world);secondBefore=await p.SnapshotAsync(second.Sector,world);}
        Check(a.Capsule!.Facts==exact.OtherEntry.Capsule!.Facts&&a.Capsule.NonSchedule.SequenceEqual(exact.OtherEntry.Capsule.NonSchedule),"Original visits changed global quest/event scope");
        return new(first,second,a,exact.OtherEntry,exact.Anchor,exact.Projection,secondBefore);
    }
    static (int Profile,string Category,int[] Offsets)[] ProfileChanges(CoopContextProcess.Checkpoint before,CoopContextProcess.Checkpoint after)
    {
        var a=before.Capsule!;var b=after.Capsule!;Check(a.Sector==b.Sector&&a.World==b.World&&a.Facts==b.Facts&&a.NonSchedule.SequenceEqual(b.NonSchedule),"Local checkpoint changed global scope");
        return a.Profiles.Where(p=>p.Value.Digest!=b.Profiles[p.Key].Digest).Select(p=>{var next=b.Profiles[p.Key];Check(p.Value.Category==next.Category&&p.Value.Snapshot!=null&&next.Snapshot!=null,"Local change out of scope");return (p.Key,p.Value.Category,Enumerable.Range(0,718).Where(i=>p.Value.Snapshot![i]!=next.Snapshot![i]).ToArray());}).OrderBy(p=>p.Key).ToArray();
    }
    static void Reentry(CoopContextProcess.Checkpoint loaded,CoopContextProcess.Checkpoint expected,CoopNativeUnloadedProjection.Projection prior)
    {
        var a=loaded.Capsule!;var b=expected.Capsule!;
        Check(a.Sector==b.Sector&&a.World==b.World&&a.Facts==prior.Facts&&a.NonSchedule.SequenceEqual(prior.Events)&&a.Members.Select(m=>(m.Profile,m.Slot,m.Grid)).SequenceEqual(b.Members.Select(m=>(m.Profile,m.Slot,m.Grid)))&&loaded.GlobalFingerprint==expected.GlobalFingerprint,"Original reentry does not match local checkpoint");
    }
    static void VerifyUnloadedPositions(CoopNativeUnloadedProjection.Projection remote,CoopContextProcess.Checkpoint expected)
    {
        var capsule=expected.Capsule!;
        Check(remote.Sector==capsule.Sector&&remote.World==capsule.World,"Unloaded original sector/world diverged");
        Check(remote.Facts==capsule.Facts&&remote.Events.SequenceEqual(capsule.NonSchedule),"Unloaded original facts/events diverged");
        var actual=remote.Actors.Values.Select(m=>(Profile:m[0],Slot:m[1],Grid:m[5])).OrderBy(m=>m.Profile).ToArray();
        var wanted=capsule.Members.Select(m=>(m.Profile,m.Slot,m.Grid)).OrderBy(m=>m.Profile).ToArray();
        Check(actual.SequenceEqual(wanted),$"Unloaded original actor positions diverged in {remote.Sector}: actual={string.Join(';',actual)} wanted={string.Join(';',wanted)}");
    }
    async Task<CoopContextProcess.Checkpoint> ReturnToMap(CoopContextProcess process,Admitted admitted,CoopContextProcess.Checkpoint first,CoopContextProcess.Checkpoint second,CoopContextProcess.Checkpoint loaded)
    {
        // Publish the original strategic scene, never a tactical save merely
        // labelled as a map. Both sectors must remain exact after unloading.
        uint world=admitted.Anchor.World;var visit=admitted.Second;
        var map=await process.VisitAsync(visit.Slot,visit.Actor,visit.Sector,false,world);
        Check(map.GlobalFingerprint==loaded.GlobalFingerprint,"Original map transition changed global scope");
        VerifyUnloadedPositions(await process.SnapshotAsync(admitted.First.Sector,world),first);
        // JA2 keeps its most recently loaded tactical world resident even
        // on the map screen. Its unloaded-snapshot guard correctly refuses
        // that sector. Verify the exact candidate by reloading its bytes in
        // a fresh private engine and visiting BOTH original sectors instead;
        // no position/scope checks are skipped and the proof is not published.
        await using var verify=Start(map.Bytes,CoopContextProcess.Mode.Projection);await verify.InitializeAsync(1,world);
        var a=admitted.First;var b=admitted.Second;
        Reentry(await verify.VisitAsync(a.Slot,a.Actor,a.Sector,true,world),first,admitted.FirstBefore);
        await verify.VisitAsync(a.Slot,a.Actor,a.Sector,false,world);
        Reentry(await verify.VisitAsync(b.Slot,b.Actor,b.Sector,true,world),second,admitted.SecondBefore);
        return map;
    }
    internal async Task<Published> ReconcileAsync(CoopContextCoordinator coordinator,Admitted admitted,IReadOnlyDictionary<int,int> ownedSlots,string batch,bool verifySerialFallback=false,bool returnToMap=false)
    {
        var frozen=await coordinator.CloseAndDrainAsync();var first=admitted.First;var second=admitted.Second;uint world=admitted.Anchor.World;
        Check(frozen.Sectors.Length==2&&frozen.GlobalIntents.Length==0&&Hash(coordinator.ReadCanonical())==Hash(admitted.Anchor.Bytes),"Invalid exact canonical barrier");
        var h1=frozen.Sectors.Single(s=>s.Sector==first.Sector);var h2=frozen.Sectors.Single(s=>s.Sector==second.Sector);
        var a=coordinator.ReadStagedHead(h1);var b=coordinator.ReadStagedHead(h2);
        if(verifySerialFallback)return await SerialReplay(coordinator,admitted,ownedSlots,batch,frozen,h1,h2,a,b,"Explicit disposable serial fallback proof",returnToMap);
        try{return await Exact(coordinator,admitted,ownedSlots,batch,frozen,h1,h2,a,b,returnToMap);}
        catch(CoopContextReconcileRefusal ex){return await SerialReplay(coordinator,admitted,ownedSlots,batch,frozen,h1,h2,a,b,ex.Message,returnToMap);}
    }
    async Task<Published> Exact(CoopContextCoordinator coordinator,Admitted admitted,IReadOnlyDictionary<int,int> ownedSlots,string batch,CoopSectorContextLedger.Manifest frozen,CoopSectorContextLedger.Head h1,CoopSectorContextLedger.Head h2,CoopContextProcess.Checkpoint a,CoopContextProcess.Checkpoint b,bool returnToMap)
    {
        var first=admitted.First;var second=admitted.Second;uint world=admitted.Anchor.World;
        var after1=await Unload(a,first,second,world);var after2=await Unload(b,second,first,world);
        await using var candidate=Start(admitted.Anchor.Bytes,CoopContextProcess.Mode.Candidate);await candidate.InitializeAsync(1,world);
        await candidate.StageAsync(admitted.FirstBefore,after1.Projection,ownedSlots,ProfileChanges(admitted.FirstEntry,a));
        Reentry(await candidate.VisitAsync(first.Slot,first.Actor,first.Sector,true,world),a,admitted.FirstBefore);
        var step1=await candidate.VisitAsync(first.Slot,first.Actor,first.Sector,false,world);
        await candidate.StageAsync(admitted.SecondBefore,after2.Projection,ownedSlots,ProfileChanges(admitted.SecondEntry,b));
        Reentry(await candidate.VisitAsync(second.Slot,second.Actor,second.Sector,true,world),b,admitted.SecondBefore);
        await candidate.VisitAsync(second.Slot,second.Actor,second.Sector,false,world);
        var remote=await candidate.SnapshotAsync(first.Sector,world);
        VerifyUnloadedPositions(remote,a);
        var final=await candidate.VisitAsync(second.Slot,second.Actor,second.Sector,true,world);Reentry(final,b,admitted.SecondBefore);
        if(returnToMap)final=await ReturnToMap(candidate,admitted,a,b,final);
        string prior=Hash(admitted.Anchor.Bytes),middle=Hash(step1.Bytes),end=Hash(final.Bytes);
        var proofs=new[]{new CoopSectorContextLedger.ReconciledSector(h1,prior,middle),new CoopSectorContextLedger.ReconciledSector(h2,middle,end)};
        var head=coordinator.PublishCandidate(batch,frozen,prior,proofs,final.Bytes);Check(head.Hash==end&&Hash(coordinator.ReadCanonical())==end,"Staged authority mismatch");
        return new(head,final);
    }
    // Exact replay is preferred. If original unload normalization differs,
    // replay only the already accepted peaceful walk intents in deterministic
    // sector order using a single original engine, not any raw patch. NPC
    // local scheduling may differ; all player positions and global invariants
    // must still match. No inventory/combat/NPC transaction is accepted here.
    async Task<Published> SerialReplay(CoopContextCoordinator coordinator,Admitted admitted,IReadOnlyDictionary<int,int> ownedSlots,string batch,
        CoopSectorContextLedger.Manifest frozen,CoopSectorContextLedger.Head h1,CoopSectorContextLedger.Head h2,CoopContextProcess.Checkpoint a,CoopContextProcess.Checkpoint b,string refusal,bool returnToMap)
    {
        Check(Hash(coordinator.ReadCanonical())==Hash(admitted.Anchor.Bytes),"Exact refusal already changed canonical authority");
        var journal=coordinator.AcceptedWalks();Check(journal.All(w=>w.GlobalRevision==frozen.GlobalRevision&&w.Epoch==frozen.Epoch&&ownedSlots.ContainsKey(w.Actor)),"Unscoped serial fallback intent");
        uint world=admitted.Anchor.World;await using var p=Start(admitted.Anchor.Bytes,CoopContextProcess.Mode.Projection);await p.InitializeAsync(1,world);
        async Task<CoopContextProcess.Checkpoint> Replay(Visit visit,CoopContextProcess.Checkpoint expected,CoopNativeUnloadedProjection.Projection baseline)
        {
            var current=await p.VisitAsync(visit.Slot,visit.Actor,visit.Sector,true,world);
            foreach(var walk in journal.Where(w=>w.Sector==visit.Sector))
            {
                int slot=ownedSlots[walk.Actor];Check(p.Grid(slot,walk.Actor,visit.Sector)==walk.From,"Serial fallback original position diverged");
                current=(await p.WalkAsync(current,ownedSlots,slot,walk.Actor,walk.To)).Checkpoint;
            }
            Reentry(current,expected,baseline);return current;
        }
        await Replay(admitted.First,a,admitted.FirstBefore);var middle=await p.VisitAsync(admitted.First.Slot,admitted.First.Actor,admitted.First.Sector,false,world);
        await Replay(admitted.Second,b,admitted.SecondBefore);await p.VisitAsync(admitted.Second.Slot,admitted.Second.Actor,admitted.Second.Sector,false,world);
        var remote=await p.SnapshotAsync(admitted.First.Sector,world);VerifyUnloadedPositions(remote,a);
        var final=await p.VisitAsync(admitted.Second.Slot,admitted.Second.Actor,admitted.Second.Sector,true,world);Reentry(final,b,admitted.SecondBefore);
        if(returnToMap)final=await ReturnToMap(p,admitted,a,b,final);
        string prior=Hash(admitted.Anchor.Bytes),mid=Hash(middle.Bytes),end=Hash(final.Bytes);
        var proofs=new[]{new CoopSectorContextLedger.ReconciledSector(h1,prior,mid,"serial-walk-replay"),new CoopSectorContextLedger.ReconciledSector(h2,mid,end,"serial-walk-replay")};
        var head=coordinator.PublishCandidate(batch,frozen,prior,proofs,final.Bytes);Check(head.Hash==end&&Hash(coordinator.ReadCanonical())==end,"Serial fallback authority mismatch");return new(head,final,true,refusal);
    }

}
