using System.Text;
using System.Text.Json;

// Experimental peaceful-sector admission after a committed reconciliation.
// This fixed-membership contract is intentionally narrower than a global
// transfer/combat barrier; those require separate original-engine receipts.
public sealed partial class CoopSectorContextLedger
{
    public sealed record FreshSector(string Sector,byte[] Checkpoint,Member[] Members,FreshProfile[] Profiles);
    public sealed record FreshProfile(int Profile,byte[] Snapshot);
    // Authority-only evidence of a serialized original admission that changed
    // NPC scope. The previous and final canonical hashes bind the exact set
    // of lease changes. Owned actor leases may never change via this path.
    public sealed record ProfileLeaseChange(int Profile,string? BeforeSector,string? AfterSector);
    public sealed record OriginalLeaseTransition(string PriorHash,string FinalHash,ProfileLeaseChange[] Changes);
    public (int Profile,string Sector)[] ActiveProfileLeases()
    {
        using var q=Cmd(null,"SELECT profile,sector FROM sc13_context_profile WHERE active=1 ORDER BY profile");
        using var r=q.ExecuteReader();var list=new List<(int,string)>();while(r.Read())list.Add((r.GetInt32(0),r.GetString(1)));return list.ToArray();
    }
    public AuthorityHead Reanchor(string batch,AuthorityHead prior,uint world,string fingerprint,FreshSector[] fresh,byte[] canonical,OriginalLeaseTransition? originalTransition=null)
    {
        if(!Key(batch,64)||prior.Epoch<1||prior.GlobalRevision<1||!Digest(prior.Hash)||!Digest(fingerprint)||
           canonical.Length is <=0 or >16777216||fresh.Length==0||fresh.Select(s=>s.Sector).Distinct().Count()!=fresh.Length||
           fresh.Any(s=>!Sector(s.Sector)||s.Checkpoint.Length is <=0 or >16777216||s.Members.Length==0||
               s.Members.Any(m=>m.Sector!=s.Sector||!Grid(m.Grid)||!Key(m.Account,128))||
               s.Profiles.Any(p=>p.Profile is <0 or >=200||p.Snapshot.Length!=718))||
           fresh.SelectMany(s=>s.Members).Select(m=>m.Actor).Distinct().Count()!=fresh.Sum(s=>s.Members.Length)||
           fresh.SelectMany(s=>s.Profiles).Select(p=>p.Profile).Distinct().Count()!=fresh.Sum(s=>s.Profiles.Length))
            throw new InvalidDataException("Invalid fresh context set");
        var hash=Hash(canonical);var rev=checked(prior.GlobalRevision+1);
        var manifestHash=Hash(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new{Transition=originalTransition,Sectors=fresh.OrderBy(s=>s.Sector).Select(s=>new{s.Sector,
            Checkpoint=Hash(s.Checkpoint),Members=s.Members.OrderBy(m=>m.Actor),Profiles=s.Profiles.OrderBy(p=>p.Profile).Select(p=>new{p.Profile,Hash=Hash(p.Snapshot)})})})));
        using var tx=db.BeginTransaction(deferred:false);
        using(var q=Cmd(tx,"SELECT epoch,prior_revision,next_revision,prior_hash,next_hash,manifest_hash FROM sc13_context_reanchor WHERE batch_id=$id",("$id",batch)))
        using(var r=q.ExecuteReader())if(r.Read())
        {
            if(r.GetInt64(0)!=prior.Epoch||r.GetInt64(1)!=prior.GlobalRevision||r.GetInt64(2)!=rev||r.GetString(3)!=prior.Hash||r.GetString(4)!=hash||r.GetString(5)!=manifestHash)
                throw new InvalidDataException("Conflicting re-anchor retry");
            return new(prior.Epoch,rev,hash);
        }
        if((long)Scalar(tx,"SELECT count(*) FROM sc13_context_global WHERE singleton=1 AND admission=0 AND epoch=$e AND global_revision=$g AND world=$w AND fingerprint=$f",("$e",prior.Epoch),("$g",prior.GlobalRevision),("$w",(long)world),("$f",fingerprint))! !=1||
           (long)Scalar(tx,"SELECT count(*) FROM sc13_context_command WHERE result IN('pending','global-required')")! !=0)
            throw new InvalidOperationException("Closed reconciled barrier required");
        using(var q=Cmd(tx,"SELECT checkpoint FROM sc13_context_authority WHERE singleton=1 AND epoch=$e AND global_revision=$g AND hash=$h",("$e",prior.Epoch),("$g",prior.GlobalRevision),("$h",prior.Hash)))
            if(q.ExecuteScalar() is not byte[] old||Hash(old)!=prior.Hash)throw new InvalidDataException("Stale authority");
        var sectors=new List<string>();using(var q=Cmd(tx,"SELECT sector,global_revision,hash,checkpoint FROM sc13_context_head ORDER BY sector"))
        using(var r=q.ExecuteReader())while(r.Read())
        {if(r.GetInt64(1)!=prior.GlobalRevision-1||Hash((byte[])r[3])!=r.GetString(2))throw new InvalidDataException("Old context is not fenced");sectors.Add(r.GetString(0));}
        if(!sectors.SequenceEqual(fresh.Select(s=>s.Sector).Order(StringComparer.Ordinal)))throw new InvalidDataException("Incomplete re-anchor");
        var members=new List<Member>();using(var q=Cmd(tx,"SELECT actor,account,sector,grid FROM sc13_context_actor ORDER BY actor"))
        using(var r=q.ExecuteReader())while(r.Read())members.Add(new(r.GetInt32(0),r.GetString(1),r.GetString(2),r.GetInt32(3)));
        if(!members.SequenceEqual(fresh.SelectMany(s=>s.Members).OrderBy(m=>m.Actor)))throw new InvalidDataException("Changed membership or position requires global barrier");
        var profiles=new List<(int,string)>();using(var q=Cmd(tx,"SELECT profile,sector,hash,snapshot FROM sc13_context_profile WHERE active=1 ORDER BY profile"))
        using(var r=q.ExecuteReader())while(r.Read())
        {if(Hash((byte[])r[3])!=r.GetString(2))throw new InvalidDataException("Broken previous profile");profiles.Add((r.GetInt32(0),r.GetString(1)));}
        var freshProfiles=fresh.SelectMany(s=>s.Profiles.Select(p=>(p.Profile,s.Sector))).OrderBy(p=>p.Profile).ToArray();
        var oldMap=profiles.ToDictionary(p=>p.Item1,p=>p.Item2);var newMap=freshProfiles.ToDictionary(p=>p.Profile,p=>p.Sector);
        var changes=oldMap.Keys.Union(newMap.Keys).Order().Select(p=>new ProfileLeaseChange(p,oldMap.GetValueOrDefault(p),newMap.GetValueOrDefault(p))).Where(p=>p.BeforeSector!=p.AfterSector).ToArray();
        if(changes.Any(x=>members.Any(m=>m.Actor==x.Profile)))throw new InvalidDataException("Owned profile lease cannot change during peaceful admission");
        if(changes.Length!=0&&(originalTransition==null||originalTransition.PriorHash!=prior.Hash||originalTransition.FinalHash!=hash||!originalTransition.Changes.SequenceEqual(changes)))
            throw new InvalidDataException("Changed NPC leases require exact original global admission receipt");
        if(changes.Length==0&&originalTransition!=null&&(originalTransition.PriorHash!=prior.Hash||originalTransition.FinalHash!=hash||originalTransition.Changes.Length!=0))
            throw new InvalidDataException("Conflicting original admission receipt");
        foreach(var change in changes.Where(p=>p.AfterSector==null))
            if(Exec(tx,"UPDATE sc13_context_profile SET active=0,revision=revision+1 WHERE profile=$p AND sector=$s AND active=1",("$p",change.Profile),("$s",change.BeforeSector!))!=1)throw new InvalidDataException("Stale retired NPC lease");
        foreach(var s in fresh)
        {
            if(Exec(tx,"UPDATE sc13_context_head SET lease=lease+1,revision=revision+1,global_revision=$g,hash=$h,checkpoint=$b WHERE sector=$s AND global_revision=$old",("$g",rev),("$h",Hash(s.Checkpoint)),("$b",s.Checkpoint),("$s",s.Sector),("$old",prior.GlobalRevision-1))!=1)throw new InvalidDataException("Stale local context");
            foreach(var p in s.Profiles)
            {
                // Preserve old profile rows (historical effect FK) even when
                // a lease is retired or later acquired in another sector.
                if(Exec(tx,"INSERT INTO sc13_context_profile(profile,sector,revision,hash,snapshot,active) VALUES($p,$s,0,$h,$b,1) ON CONFLICT(profile) DO UPDATE SET sector=excluded.sector,revision=revision+1,hash=excluded.hash,snapshot=excluded.snapshot,active=1",("$h",Hash(p.Snapshot)),("$b",p.Snapshot),("$p",p.Profile),("$s",s.Sector))!=1)throw new InvalidDataException("Stale profile");
            }
        }
        if(Exec(tx,"UPDATE sc13_context_authority SET global_revision=$g,hash=$h,checkpoint=$b WHERE singleton=1 AND epoch=$e AND global_revision=$old AND hash=$prior",("$g",rev),("$h",hash),("$b",canonical),("$e",prior.Epoch),("$old",prior.GlobalRevision),("$prior",prior.Hash))!=1||
           Exec(tx,"UPDATE sc13_context_global SET global_revision=$g WHERE singleton=1 AND epoch=$e AND global_revision=$old AND admission=0",("$g",rev),("$e",prior.Epoch),("$old",prior.GlobalRevision))!=1)throw new InvalidDataException("Stale global re-anchor");
        Exec(tx,"INSERT INTO sc13_context_reanchor VALUES($id,$e,$old,$g,$prior,$h,$m)",("$id",batch),("$e",prior.Epoch),("$old",prior.GlobalRevision),("$g",rev),("$prior",prior.Hash),("$h",hash),("$m",manifestHash));
        tx.Commit();return new(prior.Epoch,rev,hash);
    }
}
