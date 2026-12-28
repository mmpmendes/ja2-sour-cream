using System.Text.Json;
using Microsoft.Data.Sqlite;

// A bounded, discarded fixture adapter. Verifies actual original-engine files,
// never accepts a client-supplied receipt and never exposes a server route.
static partial class SectorContextNativeQa
{
    sealed record SharedProof(int Slot,string Before,string Base,string After,string Staged,string Entry,string Local,string Reentry,string End,int Grid);
    sealed record SharedEvidence(string Anchor,string Candidate,string Remote,SharedProof[] Sectors);
    sealed record Projection(string Facts,string[] NonSchedule,string[] Fields,Dictionary<int,string> Profiles,int Grid);
    static long SaveSerial(string path)=>long.Parse(Path.GetFileNameWithoutExtension(path).Split('-')[1]);
    static Worker FromSave(int slot,string path)=>new(slot,50+slot,slot==1?"A":"B",$"13:{slot+1}:0",Path.GetDirectoryName(path)!,0);
    static Projection ReadProjection(string folder,int slot)
    {
        var rows=Lines(Read(folder,"manifest"));var h=Fields(rows[0]);
        Check(h.Length==6&&h[0]=="unloaded-snapshot-1"&&string.Join(":",h.Skip(2).Take(3))==$"13:{slot+1}:0"&&h[5]=="111900");
        var fields=new List<string>();var names=new HashSet<string>{"manifest"};
        var profiles=rows.Where(r=>r.StartsWith("P ")).Select(Fields).ToDictionary(r=>int.Parse(r[1]),r=>r[3]);Check(profiles.Count==200);
        foreach(var row in rows.Where(r=>r.StartsWith("F ")||r.StartsWith("L ")))
        {
            var f=Fields(row);bool map=f[0]=="F";string name=f[^1];int id=int.Parse(f[1]);
            Check(map?(f.Length==5&&id is >=0 and <10&&name==$"map-{id}.bin"):(f.Length==4&&id is >=0 and <200&&name==$"profile-{id}.bin"));
            Check(names.Add(name));var bytes=Bytes(folder,name);Check(bytes.Length==int.Parse(f[^2]));
            if(!map)Check(ProfileDigest(bytes)==profiles[id]);
            fields.Add(row+" "+Hash(bytes));
        }
        Check(Directory.GetFiles(folder).Select(Path.GetFileName).ToHashSet().SetEquals(names));
        var actor=rows.Single(r=>r.StartsWith("A "));var a=Fields(actor);Check(a.Length==16&&a[1]==(50+slot).ToString()&&a[2]==slot.ToString());
        fields.Add(actor);fields.Add(rows.Single(r=>r.StartsWith("B ")));fields.Add(rows.Single(r=>r.StartsWith("T ")));
        return new(Fields(rows.Single(r=>r.StartsWith("S ")))[1],rows.Where(r=>r.StartsWith("E other ")).Order(StringComparer.Ordinal).ToArray(),fields.Order(StringComparer.Ordinal).ToArray(),profiles,int.Parse(a[6]));
    }
    static void SameGlobal(Projection a,Projection b)=>Check(a.Facts==b.Facts&&a.NonSchedule.SequenceEqual(b.NonSchedule));
    static void VerifyProjection(Projection a,Projection b){SameGlobal(a,b);Check(a.Fields.SequenceEqual(b.Fields)&&a.Grid==b.Grid);}
    static void RunShared(string input)
    {
        var root=Path.GetFullPath(input);Check(Path.GetFileName(root).StartsWith("sc13-sector-context-qa-")&&Directory.Exists(root));
        var e=JsonSerializer.Deserialize<SharedEvidence>(Read(root,"shared-reconciliation.json"),Json)!;
        Check(e!=null&&e.Sectors.Select(p=>p.Slot).SequenceEqual(new[]{2,1}));
        void Inside(string path){Check(Path.GetFullPath(path).StartsWith(root+Path.DirectorySeparatorChar,StringComparison.Ordinal)&&(File.Exists(path)||Directory.Exists(path)));}
        var dbfile=Path.Combine(root,"shared-authority.sqlite");Check(!File.Exists(dbfile));
        foreach(var p in e!.Sectors)foreach(var path in new[]{p.Before,p.Base,p.After,p.Staged,p.Entry,p.Local,p.Reentry,p.End})Inside(path);
        foreach(var path in new[]{e.Anchor,e.Candidate,e.Remote})Inside(path);
        var original=File.ReadAllBytes(e.Anchor);var final=File.ReadAllBytes(e.Candidate);
        Check(e.Candidate==e.Sectors[^1].End&&Hash(original)!=Hash(final));
        var fp=BoundedAnchor(FromSave(1,e.Anchor),SaveSerial(e.Anchor));
        var parts=new List<(SharedProof P,Worker W,Scope Initial,Scope Next,int From,byte[] Before,byte[] After)>();
        foreach(var p in e.Sectors)
        {
            var before=ReadProjection(p.Before,p.Slot);var @base=ReadProjection(p.Base,p.Slot);
            var after=ReadProjection(p.After,p.Slot);var staged=ReadProjection(p.Staged,p.Slot);
            VerifyProjection(before,@base);VerifyProjection(after,staged);SameGlobal(@base,staged);
            Check(before.Grid!=p.Grid&&staged.Grid==p.Grid);
            // Validate local worker's native checkpoint, ownership projection,
            // and independently recompute profile effects against original entry.
            var entry=FromSave(p.Slot,p.Entry);var w=FromSave(p.Slot,p.Local);
            var es=SaveSerial(p.Entry);var ls=SaveSerial(p.Local);
            var initial=ReadScope(entry,es);var next=ReadScope(w,ls);
            var genericBefore=CoopNativeContextCapsule.ReadLoaded(entry.Ipc,es,w.Sector,111900);
            var genericAfter=CoopNativeContextCapsule.ReadLoaded(w.Ipc,ls,w.Sector,111900);
            var genericEffects=CoopNativeContextCapsule.ValidateLocalWalk(genericBefore,genericAfter,new Dictionary<int,int>{{51,1},{52,2}},w.Actor,p.Grid);
            Check(genericBefore.Members.Single().Grid==before.Grid&&genericEffects.Select(d=>d.Profile).SequenceEqual(LocalEffects(initial,next).Select(d=>d.Profile)));
            Check(Grid(w,ls)==p.Grid&&Read(w.Ipc,"command-result")=="1 applied 1");
            Check(BoundedAnchor(entry,es)==fp&&BoundedAnchor(w,ls)==fp);
            var reentry=FromSave(p.Slot,p.Reentry);var rs=SaveSerial(p.Reentry);
            var rscope=ReadScope(reentry,rs);Check(rscope.Facts==initial.Facts&&rscope.NonSchedule.SequenceEqual(initial.NonSchedule));
            var m=Lines(Read(Path.Combine(reentry.Ipc,$"checkpoint-{rs}.capsule"),"manifest")).Where(r=>r.StartsWith("M ")).Select(Fields).Single();
            Check(m[1]==(50+p.Slot).ToString()&&m[2]==p.Slot.ToString()&&int.Parse(m[3])==p.Grid);
            Check(BoundedAnchor(reentry,rs)==fp&&BoundedAnchor(FromSave(p.Slot,p.End),SaveSerial(p.End))==fp);
            var changed=@base.Profiles.Where(q=>q.Value!=staged.Profiles[q.Key]).Select(q=>q.Key).ToHashSet();
            var localChanges=LocalEffects(initial,next);
            if(!changed.SetEquals(localChanges.Select(q=>q.Profile)))
            {
                // Emit only IDs, categories and byte offsets, never raw profile data.
                var details=localChanges.Select(d=>new{d.Profile,Category=initial.Profiles[d.Profile].Category,
                    Offsets=Enumerable.Range(0,d.After.Length).Where(i=>initial.Local[d.Profile][i]!=d.After[i]).ToArray()});
                throw new InvalidDataException($"Slot {p.Slot} loaded/unloaded profile effect mismatch: unloaded {string.Join(',',changed)}; loaded {JsonSerializer.Serialize(details)}");
            }
            parts.Add((p,w,initial,next,before.Grid,File.ReadAllBytes(p.Entry),File.ReadAllBytes(p.Local)));
        }
        var remote=ReadProjection(e.Remote,2);Check(remote.Grid==e.Sectors[0].Grid);
        var cs="Data Source="+dbfile+";Foreign Keys=True";
        CoopSectorContextLedger.Manifest frozen;CoopSectorContextLedger.ReconciledSector[] proofs;
        void Reject(Action a){try{a();}catch(InvalidDataException){return;}catch(InvalidOperationException){return;}throw new InvalidDataException("Expected refusal");}
        using(var db=new SqliteConnection(cs))
        {
            db.Open();var l=new CoopSectorContextLedger(db);l.Create();l.Initialize(1,0,111900,fp);l.InitializeAuthority(original);
            foreach(var x in parts){l.Register(x.W.Sector,x.Before,[(x.W.Actor,x.W.Account,x.From)]);l.RegisterProfiles(x.W.Sector,x.Initial.Local.Select(p=>(p.Key,p.Value)).ToArray());}
            l.OpenAdmission();
            foreach(var x in parts)
            {
                var w=new CoopSectorContextLedger.Walk(x.W.Account,"shared-"+x.W.Slot,1,0,x.W.Sector,1,0,x.W.Actor,x.From,x.P.Grid);
                Check(l.Begin(w).Result=="pending");
                Check(l.Complete(new(w.Account,w.Id,w.Epoch,w.GlobalRevision,w.Sector,w.Lease,w.Revision,w.Actor,w.From,w.To,111900,fp,x.After,LocalEffects(x.Initial,x.Next))).Result=="applied");
            }
            l.CloseAdmission();frozen=l.Freeze();
            var chain=Hash(original);var ordered=new List<CoopSectorContextLedger.ReconciledSector>();
            foreach(var x in parts){var head=frozen.Sectors.Single(p=>p.Sector==x.W.Sector);Check(head.Hash==Hash(x.After));var end=Hash(File.ReadAllBytes(x.P.End));ordered.Add(new(head,chain,end));chain=end;}
            proofs=ordered.ToArray();Check(chain==Hash(final));
            Reject(()=>l.PublishReconciled("partial",frozen,Hash(original),[proofs[0]],File.ReadAllBytes(parts[0].P.End)));
            Check(l.ReadAuthority().Checkpoint.SequenceEqual(original));
        }
        using(var db=new SqliteConnection(cs))
        {
            db.Open();var l=new CoopSectorContextLedger(db);Check(l.ReadAuthority().Checkpoint.SequenceEqual(original));
            using(var t=db.CreateCommand()){t.CommandText="CREATE TRIGGER sc13_shared_abort BEFORE INSERT ON sc13_context_reconciliation BEGIN SELECT RAISE(ABORT,'test rollback'); END";t.ExecuteNonQuery();}
            try{l.PublishReconciled("rollback",frozen,Hash(original),proofs,final);throw new InvalidDataException("Rollback missing");}catch(SqliteException ex) when(ex.SqliteErrorCode==19){}
            Check(l.ReadAuthority().Checkpoint.SequenceEqual(original)&&l.Freeze().Sectors.SequenceEqual(frozen.Sectors));
            using(var t=db.CreateCommand()){t.CommandText="DROP TRIGGER sc13_shared_abort";t.ExecuteNonQuery();}
            Check(l.PublishReconciled("shared",frozen,Hash(original),proofs,final).Hash==Hash(final));
            Reject(()=>l.OpenAdmission());foreach(var h in frozen.Sectors)Reject(()=>l.ReadCheckpoint(h.Sector,h.Lease));
        }
        using(var db=new SqliteConnection(cs))
        {
            db.Open();var l=new CoopSectorContextLedger(db);var persisted=l.ReadAuthority();Check(persisted.Checkpoint.SequenceEqual(final)&&persisted.Head.GlobalRevision==1);
            Check(l.PublishReconciled("shared",frozen,Hash(original),proofs,final)==persisted.Head);
            Reject(()=>l.PublishReconciled("different",frozen,Hash(original),proofs,final));
            File.WriteAllBytes(Path.Combine(root,"shared-committed.sav"),persisted.Checkpoint);
            CampaignContextPublicationQa.Run(original,persisted.Checkpoint,Path.Combine(root,"main-campaign-authority.sqlite"));
            Succeed(new{result="published",hash=persisted.Head.Hash,sectors=2,rollback=true,reopened=true,staleFenced=true,idempotent=true});
        }
    }
}
