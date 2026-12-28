// Recover only durable accepted local walk intents from the original
// campaign checkpoint. Never infer a completed write from a lost reply nor
// consume a browser-provided checkpoint. Replays are deterministic and must
// reproduce the owned grids and unchanged global scope before publication.
internal static class CoopContextCrashRecovery
{
    static void Check(bool yes,string message){if(!yes)throw new InvalidDataException(message);}
    internal static async Task<CoopContextProcess.Checkpoint> ReplayAsync(string engine,string game,string scratch,CoopContextProcess.Seed seed,
        CoopContextBarrier.Visit first,CoopContextBarrier.Visit second,uint world,CoopSectorContextLedger.RecoveryJournal journal,IReadOnlyDictionary<int,int> owned,Func<bool> present,CancellationToken cancel)
    {
        await using var p=CoopContextProcess.Start(engine,game,scratch,seed,present,cancel,CoopContextProcess.Mode.Projection);await p.InitializeAsync(1,world);
        string? facts=null;string[]? events=null;
        async Task<CoopContextProcess.Checkpoint> Sector(CoopContextBarrier.Visit visit)
        {
            var cp=await p.VisitAsync(visit.Slot,visit.Actor,visit.Sector,true,world);Check(cp.GlobalFingerprint==journal.Fingerprint,"Recovered original global state diverged");
            facts??=cp.Capsule!.Facts;events??=cp.Capsule!.NonSchedule;Check(cp.Capsule!.Facts==facts&&cp.Capsule.NonSchedule.SequenceEqual(events),"Recovered original entry changed facts/events");
            foreach(var walk in journal.Accepted.Where(w=>w.Sector==visit.Sector))
            {
                Check(owned.TryGetValue(walk.Actor,out int slot)&&p.Grid(slot,walk.Actor,visit.Sector)==walk.From,"Recovered walk preimage position diverged");
                cp=(await p.WalkAsync(cp,owned,slot,walk.Actor,walk.To)).Checkpoint;
            }
            var expected=journal.Members.Where(m=>m.Sector==visit.Sector).Select(m=>(m.Actor,m.Grid)).OrderBy(m=>m.Actor).ToArray();
            Check(cp.Capsule!.Members.Select(m=>(m.Profile,m.Grid)).OrderBy(m=>m.Profile).SequenceEqual(expected)&&cp.GlobalFingerprint==journal.Fingerprint,"Recovered final actor positions diverged");
            return cp;
        }
        await Sector(first);await p.VisitAsync(first.Slot,first.Actor,first.Sector,false,world);
        await Sector(second);var final=await p.VisitAsync(second.Slot,second.Actor,second.Sector,false,world);
        var remote=await p.SnapshotAsync(first.Sector,world);
        Check(remote.Actors.Values.All(m=>journal.Members.Any(x=>x.Actor==m[0]&&x.Grid==m[5]&&x.Sector==first.Sector))&&final.GlobalFingerprint==journal.Fingerprint&&remote.Facts==facts&&remote.Events.SequenceEqual(events!),"Recovered first-sector position or scope diverged");
        return final;
    }
}
