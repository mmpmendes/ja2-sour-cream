using System.Text.Json;
using Microsoft.Data.Sqlite;

static partial class SectorContextNativeQa
{
    sealed record FreshEvidence(int Slot,string Entry,string Local,int From,int To);
    sealed record AnchorEvidence(string Prior,string Canonical,FreshEvidence[] Sectors);
    static void RunReanchor(string input)
    {
        string root=Path.GetFullPath(input);Check(Path.GetFileName(root).StartsWith("sc13-sector-context-qa-")&&Directory.Exists(root));
        var e=JsonSerializer.Deserialize<AnchorEvidence>(Read(root,"reanchor.json"),Json)!;
        Check(e!=null&&e.Sectors.Select(p=>p.Slot).SequenceEqual(new[]{1,2})&&e.Prior==Path.Combine(root,"shared-committed.sav"));
        foreach(var path in e!.Sectors.SelectMany(p=>new[]{p.Entry,p.Local}).Append(e.Canonical).Append(e.Prior))Check(Path.GetFullPath(path).StartsWith(root+Path.DirectorySeparatorChar,StringComparison.Ordinal)&&File.Exists(path));
        var original=File.ReadAllBytes(e.Prior);var canonical=File.ReadAllBytes(e.Canonical);
        var cs="Data Source="+Path.Combine(root,"shared-authority.sqlite")+";Foreign Keys=True";
        var fresh=new List<CoopSectorContextLedger.FreshSector>();var local=new List<(Worker W,FreshEvidence E,Scope A,Scope B)>();
        var fp=BoundedAnchor(FromSave(1,e.Canonical),SaveSerial(e.Canonical));
        foreach(var p in e.Sectors)
        {
            var a=FromSave(p.Slot,p.Entry);var w=FromSave(p.Slot,p.Local);long es=SaveSerial(p.Entry),ls=SaveSerial(p.Local);
            var old=ReadScope(a,es);var next=ReadScope(w,ls);
            Check(BoundedAnchor(a,es)==fp&&BoundedAnchor(w,ls)==fp&&Grid(w,ls)==p.To&&Read(w.Ipc,"command-result")=="1 applied 1");
            var m=Lines(Read(Path.Combine(a.Ipc,$"checkpoint-{es}.capsule"),"manifest")).Where(r=>r.StartsWith("M ")).Select(Fields).Single();
            Check(m[1]==w.Actor.ToString()&&m[2]==w.Slot.ToString()&&int.Parse(m[3])==p.From&&p.From!=p.To);
            _=LocalEffects(old,next);fresh.Add(new(w.Sector,File.ReadAllBytes(p.Entry),[new(w.Actor,w.Account,w.Sector,p.From)],old.Local.Select(q=>new CoopSectorContextLedger.FreshProfile(q.Key,q.Value)).ToArray()));
            local.Add((w,p,old,next));
        }
        void Reject(Action a){try{a();}catch(InvalidDataException){return;}catch(InvalidOperationException){return;}throw new InvalidDataException("Expected refusal");}
        CoopSectorContextLedger.AuthorityHead prior,head;CoopSectorContextLedger.Manifest reopened;CoopSectorContextLedger.OriginalLeaseTransition transition;
        using(var db=new SqliteConnection(cs))
        {
            db.Open();var l=new CoopSectorContextLedger(db);prior=l.ReadAuthority().Head;Check(prior.GlobalRevision==1&&prior.Hash==Hash(original));
            // Original serial reentry evidence is independently verified above.
            // Only NPC-local categories may acquire or retire a lease here.
            var old=l.ActiveProfileLeases().ToDictionary(p=>p.Profile,p=>p.Sector);
            var current=fresh.SelectMany(s=>s.Profiles.Select(p=>(p.Profile,s.Sector))).ToDictionary(p=>p.Profile,p=>p.Sector);
            var changes=old.Keys.Union(current.Keys).Order().Select(p=>new CoopSectorContextLedger.ProfileLeaseChange(p,old.GetValueOrDefault(p),current.GetValueOrDefault(p))).Where(p=>p.BeforeSector!=p.AfterSector).ToArray();
            Check(changes.All(p=>p.Profile is not (51 or 52)&&(!current.ContainsKey(p.Profile)||local.Single(x=>x.W.Sector==current[p.Profile]).A.Profiles[p.Profile].Category=="npc-local")));
            transition=new(prior.Hash,Hash(canonical),changes);
            Reject(()=>l.OpenAdmission());Reject(()=>l.Reanchor("partial",prior,111900,fp,[fresh[0]],canonical,transition));
            if(changes.Length>0)Reject(()=>l.Reanchor("unverified-npc",prior,111900,fp,fresh.ToArray(),canonical));
            using(var t=db.CreateCommand()){t.CommandText="CREATE TRIGGER sc13_anchor_abort BEFORE INSERT ON sc13_context_reanchor BEGIN SELECT RAISE(ABORT,'test rollback'); END";t.ExecuteNonQuery();}
            try{l.Reanchor("rollback",prior,111900,fp,fresh.ToArray(),canonical,transition);throw new InvalidDataException("Rollback missing");}catch(SqliteException ex) when(ex.SqliteErrorCode==19){}
            Check(l.ReadAuthority().Checkpoint.SequenceEqual(original));Reject(()=>l.OpenAdmission());
            using(var t=db.CreateCommand()){t.CommandText="DROP TRIGGER sc13_anchor_abort";t.ExecuteNonQuery();}
            head=l.Reanchor("fresh",prior,111900,fp,fresh.ToArray(),canonical,transition);Check(head.GlobalRevision==2&&head.Hash==Hash(canonical));
            reopened=l.Freeze();Check(reopened.Sectors.All(h=>h.Lease==3&&h.Revision==2&&h.GlobalRevision==2));
        }
        using(var db=new SqliteConnection(cs))
        {
            db.Open();var l=new CoopSectorContextLedger(db);Check(l.ReadAuthority().Checkpoint.SequenceEqual(canonical));
            Check(l.Reanchor("fresh",prior,111900,fp,fresh.ToArray(),canonical,transition)==head);l.OpenAdmission();
            foreach(var x in local)
            {
                var h=reopened.Sectors.Single(s=>s.Sector==x.W.Sector);Check(l.ReadCheckpoint(h.Sector,h.Lease).SequenceEqual(File.ReadAllBytes(x.E.Entry)));
                var w=new CoopSectorContextLedger.Walk(x.W.Account,"again-"+x.W.Slot,1,2,x.W.Sector,h.Lease,h.Revision,x.W.Actor,x.E.From,x.E.To);
                Check(l.Begin(w with{Id="stale-"+x.W.Slot,Lease=1,GlobalRevision=0}).Result=="barrier-or-stale");
                Check(l.Begin(w).Result=="pending");Check(l.Complete(new(w.Account,w.Id,w.Epoch,w.GlobalRevision,w.Sector,w.Lease,w.Revision,w.Actor,w.From,w.To,111900,fp,File.ReadAllBytes(x.E.Local),LocalEffects(x.A,x.B))).Result=="applied");
            }
            l.CloseAdmission();var f=l.Freeze();Check(f.Members.All(m=>local.Single(x=>x.W.Actor==m.Actor).E.To==m.Grid)&&l.ReadAuthority().Head==head);
            Succeed(new{result="reanchored",hash=head.Hash,globalRevision=head.GlobalRevision,secondWalks=2,rollback=true,restart=true,staleRejected=true,npcLeaseChanges=transition.Changes.Length});
        }
    }
}
