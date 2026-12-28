using System.Globalization;

internal sealed class CoopContextReconcileRefusal(string message):Exception(message);

internal sealed partial class CoopContextProcess
{
    long snapshotSeq,mapSeq,actorSeq,npcSeq;
    static string Coordinates(string sector)
    {var a=sector.Split(':');Check(a.Length==3&&int.Parse(a[0]) is >=1 and <=16&&int.Parse(a[1]) is >=1 and <=16&&a[2]=="0","Unsupported context sector");return string.Join(' ',a);}
    async Task<CoopNativeUnloadedProjection.Projection> SnapshotCore(string sector,uint world)
    {
        Check(mode!=Mode.Walk,"Snapshot requires a private projection worker");await WaitAsync(s=>Settled(s,1,save,world),15);
        long seq=++snapshotSeq;Atomic("qa-map-snapshot",$"{seq} {Coordinates(sector)}\n");
        await WaitAsync(s=>{var receipt=Optional("qa-map-result",128);if(receipt!=null&&receipt.StartsWith(seq+" ",StringComparison.Ordinal)&&receipt!=$"{seq} captured {save}")throw new InvalidDataException("Original unloaded snapshot rejected: "+receipt);return receipt==$"{seq} captured {save}"&&Settled(s,1,save,world);},30);
        return CoopNativeUnloadedProjection.Read(ipc,seq,sector,world);
    }
    internal async Task<CoopNativeUnloadedProjection.Projection> SnapshotAsync(string sector,uint world)
    {await operation.WaitAsync(stop);try{return await SnapshotCore(sector,world);}finally{operation.Release();}}
    async Task StageRequest(string command,string receipt,long seq,string payload,uint world)
    {
        Check(mode==Mode.Candidate,"Patch requires isolated candidate process");Atomic(command,$"{seq} {payload}\n");
        await WaitAsync(s=>{var response=Optional(receipt,128);if(response!=null&&response.StartsWith(seq+" ",StringComparison.Ordinal)&&response!=$"{seq} staged {save}")throw new CoopContextReconcileRefusal("Original candidate refused exact patch");return response==$"{seq} staged {save}"&&Settled(s,1,save,world);},30);
    }
    void WriteMaps(string folder,Dictionary<string,byte[]> files)
    {
        var path=Path.Combine(ipc,folder);if(Directory.Exists(path))Directory.Delete(path,true);Directory.CreateDirectory(path);
        foreach(var (name,bytes) in files){Check(Path.GetFileName(name)==name&&bytes.Length<=8*1024*1024,"Invalid map data");File.WriteAllBytes(Path.Combine(path,name),bytes);}
    }
    internal async Task StageAsync(CoopNativeUnloadedProjection.Projection before,CoopNativeUnloadedProjection.Projection after,IReadOnlyDictionary<int,int> ownedSlots,(int Profile,string Category,int[] Offsets)[] expectedProfileChanges)
    {
        await operation.WaitAsync(stop);try
        {
            Check(mode==Mode.Candidate&&CoopNativeUnloadedProjection.SameGlobal(before,after)&&before.Flags==after.Flags&&before.Metadata==after.Metadata&&before.Npcs.Keys.ToHashSet().SetEquals(after.Npcs.Keys)&&before.Actors.Keys.ToHashSet().SetEquals(after.Actors.Keys),"Unsupported unloaded delta");
            var baseline=await SnapshotCore(before.Sector,before.World);if(!CoopNativeUnloadedProjection.SameLocal(before,baseline))throw new CoopContextReconcileRefusal("Exact original unloaded preimage mismatch");
            var coord=Coordinates(before.Sector);var changedNpcs=CoopNativeUnloadedProjection.ChangedNpcs(before,after);
            if(!changedNpcs.SequenceEqual(expectedProfileChanges.Select(p=>p.Profile).Order())||changedNpcs.Any(p=>ownedSlots.ContainsKey(p)))
                throw new CoopContextReconcileRefusal($"Loaded/unloaded local profile scope mismatch {before.Sector}: unloaded IDs={string.Join(',',changedNpcs)}; loaded IDs/offsets={string.Join(';',expectedProfileChanges.Select(p=>$"{p.Profile}:{p.Category}:{string.Join(',',p.Offsets)}"))}; unloaded offsets={string.Join(';',changedNpcs.Where(p=>before.Npcs.ContainsKey(p)&&after.Npcs.ContainsKey(p)).Select(p=>$"{p}:{string.Join(',',Enumerable.Range(0,718).Where(i=>before.Npcs[p][i]!=after.Npcs[p][i]))}"))}");
            if(before.Maps.Count!=after.Maps.Count||before.Maps.Any(p=>!after.Maps.TryGetValue(p.Key,out var x)||!p.Value.SequenceEqual(x)))
            {WriteMaps("qa-map-before",before.Maps);WriteMaps("qa-map-after",after.Maps);await StageRequest("qa-map-patch","qa-map-patch-result",++mapSeq,coord,before.World);}
            foreach(var (actor,old) in before.Actors)
            {
                var next=after.Actors[actor];Check(ownedSlots.TryGetValue(actor,out int slot)&&old[1]==slot&&next[1]==slot,"Unowned actor patch");
                if(old.SequenceEqual(next))continue;
                var payload=coord+" "+string.Join(' ',old.Concat(next).Select(x=>x.ToString(CultureInfo.InvariantCulture)));
                await StageRequest("qa-actor-patch","qa-actor-result",++actorSeq,payload,before.World);
            }
            foreach(int id in changedNpcs)
            {File.WriteAllBytes(Path.Combine(ipc,"qa-profile-before.bin"),before.Npcs[id]);File.WriteAllBytes(Path.Combine(ipc,"qa-profile-after.bin"),after.Npcs[id]);await StageRequest("qa-profile-apply","qa-profile-result",++npcSeq,$"{id} {coord}",before.World);}
            var staged=await SnapshotCore(before.Sector,before.World);Check(CoopNativeUnloadedProjection.SameLocal(staged,after)&&CoopNativeUnloadedProjection.SameGlobal(staged,baseline)&&baseline.ProfileDigests.Where(p=>p.Value!=staged.ProfileDigests[p.Key]).Select(p=>p.Key).Order().SequenceEqual(changedNpcs),"Candidate escaped exact scope");
        }
        finally{operation.Release();}
    }
}
