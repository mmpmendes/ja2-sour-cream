using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

// Experimental persistence contract for independent peaceful-sector contexts.
// NOT connected to the campaign runtime yet. Each local checkpoint is opaque,
// anchored to one global revision: never use it to replace/merge the campaign.
// Only a trusted original-worker adapter may construct a validated move receipt.
public sealed partial class CoopSectorContextLedger(SqliteConnection db)
{
    public sealed record Walk(string Account,string Id,long Epoch,long GlobalRevision,string Sector,long Lease,long Revision,int Actor,int From,int To);
    public sealed record Reply(string Result,long Revision);
    public sealed record ProfileDelta(int Profile,string BeforeHash,byte[] After);
    public sealed record Receipt(string Account,string Id,long Epoch,long GlobalRevision,string Sector,long Lease,long Revision,int Actor,int From,int To,
        uint World,string GlobalFingerprint,byte[] Checkpoint,ProfileDelta[]? LocalProfiles=null);
    public sealed record Head(string Sector,long Lease,long Revision,string Hash,long GlobalRevision);
    public sealed record Member(int Actor,string Account,string Sector,int Grid);
    public sealed record ProfileHead(int Profile,string Sector,string Hash,long Revision);
    public sealed record GlobalIntent(string Account,string Id,string Sector,string Reason);
    public sealed record Manifest(long Epoch,long GlobalRevision,uint World,string GlobalFingerprint,Head[] Sectors,Member[] Members,ProfileHead[] ProfileHeads,GlobalIntent[] GlobalIntents);
    public sealed record AuthorityHead(long Epoch,long GlobalRevision,string Hash);
    // Proof records trusted native adapter output for each sector. The final
    // canonical candidate is never assembled from client or local-save blobs.
    public sealed record ReconciledSector(Head LocalHead,string BeforeCanonicalHash,string AfterCanonicalHash,string Method="exact");
    static string Hash(byte[] bytes)=>Convert.ToHexStringLower(SHA256.HashData(bytes));
    static bool Digest(string s)=>s.Length==64&&s.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f');
    static bool Sector(string s)
    {
        var p=s.Split(':');return p.Length==3&&int.TryParse(p[0],out int x)&&int.TryParse(p[1],out int y)&&int.TryParse(p[2],out int z)&&x is >=1 and <=16&&y is >=1 and <=16&&z is >=0 and <=3&&s==$"{x}:{y}:{z}";
    }
    static bool Grid(int n)=>n is >=0 and <25600;
    static bool Key(string s,int max)=>!string.IsNullOrEmpty(s)&&s.Length<=max&&s.All(c=>char.IsAsciiLetterOrDigit(c)||c=='-');
    SqliteCommand Cmd(SqliteTransaction? tx,string sql,params (string,object)[] values)
    {
        var q=db.CreateCommand();q.Transaction=tx;q.CommandText=sql;
        foreach(var (n,v) in values)q.Parameters.AddWithValue(n,v);
        return q;
    }
    int Exec(SqliteTransaction? tx,string sql,params (string,object)[] values)
    {using var q=Cmd(tx,sql,values);return q.ExecuteNonQuery();}
    object? Scalar(SqliteTransaction? tx,string sql,params (string,object)[] values)
    {using var q=Cmd(tx,sql,values);return q.ExecuteScalar();}
    public void Create()
    {
        // This isolated ledger models exactly one campaign. The integration
        // must scope all rows by campaign before registering it in SelfHost.
        Exec(null,"""
        CREATE TABLE IF NOT EXISTS sc13_context_global(
          singleton INTEGER PRIMARY KEY CHECK(singleton=1),epoch INTEGER NOT NULL,global_revision INTEGER NOT NULL,
          world INTEGER NOT NULL,fingerprint TEXT NOT NULL,admission INTEGER NOT NULL CHECK(admission IN(0,1)));
        CREATE TABLE IF NOT EXISTS sc13_context_head(
          sector TEXT PRIMARY KEY,lease INTEGER NOT NULL,revision INTEGER NOT NULL,global_revision INTEGER NOT NULL,
          hash TEXT NOT NULL,checkpoint BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS sc13_context_actor(
          actor INTEGER PRIMARY KEY,account TEXT NOT NULL,sector TEXT NOT NULL REFERENCES sc13_context_head(sector),grid INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS sc13_context_command(
          account TEXT NOT NULL,request_id TEXT NOT NULL,sector TEXT NOT NULL REFERENCES sc13_context_head(sector),
          payload TEXT NOT NULL,result TEXT NOT NULL,revision INTEGER NOT NULL,receipt_hash TEXT,effect_hash TEXT,barrier_reason TEXT,
          PRIMARY KEY(account,request_id));
        CREATE TABLE IF NOT EXISTS sc13_context_profile(
          profile INTEGER PRIMARY KEY,sector TEXT NOT NULL REFERENCES sc13_context_head(sector),revision INTEGER NOT NULL,
          hash TEXT NOT NULL,snapshot BLOB NOT NULL,active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)));
        CREATE TABLE IF NOT EXISTS sc13_context_profile_effect(
          account TEXT NOT NULL,request_id TEXT NOT NULL,profile INTEGER NOT NULL REFERENCES sc13_context_profile(profile),
          prior_hash TEXT NOT NULL,next_hash TEXT NOT NULL,PRIMARY KEY(account,request_id,profile),
          FOREIGN KEY(account,request_id) REFERENCES sc13_context_command(account,request_id));
        CREATE TABLE IF NOT EXISTS sc13_context_authority(
          singleton INTEGER PRIMARY KEY CHECK(singleton=1),epoch INTEGER NOT NULL,global_revision INTEGER NOT NULL,
          hash TEXT NOT NULL,checkpoint BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS sc13_context_reconciliation(
          batch_id TEXT PRIMARY KEY,epoch INTEGER NOT NULL,prior_revision INTEGER NOT NULL,next_revision INTEGER NOT NULL,
          prior_hash TEXT NOT NULL,next_hash TEXT NOT NULL,manifest_hash TEXT NOT NULL,proof_hash TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sc13_context_reanchor(
          batch_id TEXT PRIMARY KEY,epoch INTEGER NOT NULL,prior_revision INTEGER NOT NULL,next_revision INTEGER NOT NULL,
          prior_hash TEXT NOT NULL,next_hash TEXT NOT NULL,manifest_hash TEXT NOT NULL);
        CREATE UNIQUE INDEX IF NOT EXISTS sc13_context_one_pending
          ON sc13_context_command(sector) WHERE result='pending';
        """);
    }
    public void Initialize(long epoch,long revision,uint world,string fingerprint)
    {
        if(epoch<1||revision<0||!Digest(fingerprint))throw new ArgumentException("Invalid global anchor");
        Exec(null,"INSERT INTO sc13_context_global VALUES(1,$e,$r,$w,$f,0)",("$e",epoch),("$r",revision),("$w",(long)world),("$f",fingerprint));
    }
    // Called with admission closed, at the common checkpoint boundary. Each
    // context appears once, including all players sharing that sector.
    public void Register(string sector,byte[] checkpoint,IReadOnlyList<(int Actor,string Account,int Grid)> actors)
    {
        if(!Sector(sector)||checkpoint.Length is <=0 or >16777216||actors.Count==0||actors.Count>18||
            actors.Any(a=>a.Actor is <0 or >=200||!Key(a.Account,128)||!Grid(a.Grid))||
            actors.Select(a=>a.Actor).Distinct().Count()!=actors.Count)throw new ArgumentException("Invalid sector snapshot");
        using var tx=db.BeginTransaction(deferred:false);
        if((long)Scalar(tx,"SELECT admission FROM sc13_context_global WHERE singleton=1")! !=0||
           (long)Scalar(tx,"SELECT count(*) FROM sc13_context_command WHERE result='pending'")! !=0)throw new InvalidOperationException("Barrier required");
        if((long)Scalar(tx,"SELECT count(*) FROM sc13_context_head WHERE sector=$s",("$s",sector))! !=0||
           actors.Any(a=>(long)Scalar(tx,"SELECT count(*) FROM sc13_context_actor WHERE actor=$a",("$a",a.Actor))! !=0))
            throw new InvalidDataException("Sector or actor already assigned");
        var rev=(long)Scalar(tx,"SELECT global_revision FROM sc13_context_global WHERE singleton=1")!;
        Exec(tx,"INSERT INTO sc13_context_head VALUES($s,1,0,$g,$h,$b)",("$s",sector),("$g",rev),("$h",Hash(checkpoint)),("$b",checkpoint));
        foreach(var a in actors)Exec(tx,"INSERT INTO sc13_context_actor VALUES($p,$a,$s,$g)",("$p",a.Actor),("$a",a.Account),("$s",sector),("$g",a.Grid));
        tx.Commit();
    }
    // Lease profiles to a sector only at an authoritative entry barrier.
    // These are effect ownership leases, not player control permission.
    public void RegisterProfiles(string sector,IReadOnlyList<(int Profile,byte[] Snapshot)> profiles)
    {
        if(!Sector(sector)||profiles.Count>200||profiles.Any(p=>p.Profile is <0 or >=200||p.Snapshot.Length!=718)||
           profiles.Select(p=>p.Profile).Distinct().Count()!=profiles.Count)throw new ArgumentException("Invalid local profile capsule");
        using var tx=db.BeginTransaction(deferred:false);
        if((long)Scalar(tx,"SELECT admission FROM sc13_context_global WHERE singleton=1")! !=0||
           (long)Scalar(tx,"SELECT count(*) FROM sc13_context_command WHERE result='pending'")! !=0||
           (long)Scalar(tx,"SELECT count(*) FROM sc13_context_head WHERE sector=$s",("$s",sector))! !=1||
           profiles.Any(p=>(long)Scalar(tx,"SELECT count(*) FROM sc13_context_profile WHERE profile=$p",("$p",p.Profile))! !=0))
            throw new InvalidDataException("Profile lease conflict or absent barrier");
        foreach(var p in profiles)Exec(tx,"INSERT INTO sc13_context_profile(profile,sector,revision,hash,snapshot,active) VALUES($p,$s,0,$h,$b,1)",("$p",p.Profile),("$s",sector),("$h",Hash(p.Snapshot)),("$b",p.Snapshot));
        tx.Commit();
    }
    // Initialize only while stopped, from the original authoritative
    // checkpoint; local tactical save heads never seed this record.
    public void InitializeAuthority(byte[] original)
    {
        if(original.Length is <=0 or >16777216)throw new InvalidDataException("Invalid authoritative checkpoint");
        using var tx=db.BeginTransaction(deferred:false);
        if((long)Scalar(tx,"SELECT count(*) FROM sc13_context_global WHERE singleton=1 AND admission=0")! !=1||
           (long)Scalar(tx,"SELECT count(*) FROM sc13_context_command WHERE result IN('pending','global-required')")! !=0)
            throw new InvalidOperationException("Quiescent authority required");
        Exec(tx,"INSERT INTO sc13_context_authority SELECT 1,epoch,global_revision,$h,$b FROM sc13_context_global WHERE singleton=1",("$h",Hash(original)),("$b",original));
        tx.Commit();
    }
    public (AuthorityHead Head,byte[] Checkpoint) ReadAuthority()
    {
        using var q=Cmd(null,"SELECT epoch,global_revision,hash,checkpoint FROM sc13_context_authority WHERE singleton=1");
        using var r=q.ExecuteReader();
        if(!r.Read())throw new InvalidDataException("Missing authoritative checkpoint");
        var data=(byte[])r[3];var head=new AuthorityHead(r.GetInt64(0),r.GetInt64(1),r.GetString(2));
        if(Hash(data)!=head.Hash)throw new InvalidDataException("Broken authoritative checkpoint");
        return (head,data);
    }
    // This transaction is the ONLY publication boundary for a reconciled
    // candidate. Native intermediate checkpoints remain private/discardable.
    // The adapter must independently verify each receipt, including
    // map+actor+NPC scope and an exact original reentry. We verify its entire
    // frozen manifest here, not just one sector; incomplete or stale work
    // cannot replace the original authority. No runtime exposure yet.
    public AuthorityHead PublishReconciled(string batch,Manifest expected,string priorHash,ReconciledSector[] proofs,byte[] final)
    {
        if(!Key(batch,64)||!Digest(priorHash)||final.Length is <=0 or >16777216||expected.Sectors.Length==0||
           expected.GlobalIntents.Length!=0||proofs.Length!=expected.Sectors.Length||
           proofs.Select(p=>p.LocalHead.Sector).Distinct().Count()!=proofs.Length||
           proofs.Any(p=>!Digest(p.BeforeCanonicalHash)||!Digest(p.AfterCanonicalHash)||
              p.BeforeCanonicalHash==p.AfterCanonicalHash||!expected.Sectors.Contains(p.LocalHead)||p.Method is not ("exact" or "serial-walk-replay")))
            throw new InvalidDataException("Incomplete reconciliation proof");
        var chain=priorHash;
        foreach(var p in proofs)
        {
            if(p.BeforeCanonicalHash!=chain)throw new InvalidDataException("Broken reconciliation chain");
            chain=p.AfterCanonicalHash;
        }
        var finalHash=Hash(final);if(chain!=finalHash)throw new InvalidDataException("Final candidate mismatch");
        var mh=Hash(System.Text.Encoding.UTF8.GetBytes(JsonSerializer.Serialize(expected)));
        var ph=Hash(System.Text.Encoding.UTF8.GetBytes(JsonSerializer.Serialize(proofs)));
        var revision=checked(expected.GlobalRevision+1);
        using var tx=db.BeginTransaction(deferred:false);
        using(var q=Cmd(tx,"SELECT epoch,prior_revision,next_revision,prior_hash,next_hash,manifest_hash,proof_hash FROM sc13_context_reconciliation WHERE batch_id=$id",("$id",batch)))
        using(var r=q.ExecuteReader())if(r.Read())
        {
            if(r.GetInt64(0)!=expected.Epoch||r.GetInt64(1)!=expected.GlobalRevision||r.GetInt64(2)!=revision||
               r.GetString(3)!=priorHash||r.GetString(4)!=finalHash||r.GetString(5)!=mh||r.GetString(6)!=ph)
                throw new InvalidDataException("Conflicting reconciliation replay");
            return new(expected.Epoch,revision,finalHash);
        }
        if((long)Scalar(tx,"SELECT count(*) FROM sc13_context_global WHERE singleton=1 AND admission=0 AND epoch=$e AND global_revision=$g AND world=$w AND fingerprint=$f",("$e",expected.Epoch),("$g",expected.GlobalRevision),("$w",(long)expected.World),("$f",expected.GlobalFingerprint))! !=1||
           (long)Scalar(tx,"SELECT count(*) FROM sc13_context_command WHERE result IN('pending','global-required')")! !=0)
            throw new InvalidOperationException("Global barrier changed or unresolved");
        // Verify all frozen heads, actor membership and profile leases in this
        // same write transaction. No stale snapshot or missing sector.
        var heads=new List<Head>();
        using(var q=Cmd(tx,"SELECT sector,lease,revision,hash,global_revision,checkpoint FROM sc13_context_head ORDER BY sector"))
        using(var r=q.ExecuteReader())while(r.Read())
        {
            var h=new Head(r.GetString(0),r.GetInt64(1),r.GetInt64(2),r.GetString(3),r.GetInt64(4));
            if(h.GlobalRevision!=expected.GlobalRevision||Hash((byte[])r[5])!=h.Hash)throw new InvalidDataException("Broken local checkpoint");
            heads.Add(h);
        }
        var members=new List<Member>();
        using(var q=Cmd(tx,"SELECT actor,account,sector,grid FROM sc13_context_actor ORDER BY actor"))
        using(var r=q.ExecuteReader())while(r.Read())members.Add(new(r.GetInt32(0),r.GetString(1),r.GetString(2),r.GetInt32(3)));
        var profiles=new List<ProfileHead>();
        using(var q=Cmd(tx,"SELECT profile,sector,hash,revision,snapshot FROM sc13_context_profile WHERE active=1 ORDER BY profile"))
        using(var r=q.ExecuteReader())while(r.Read())
        {
            var p=new ProfileHead(r.GetInt32(0),r.GetString(1),r.GetString(2),r.GetInt64(3));
            if(Hash((byte[])r[4])!=p.Hash)throw new InvalidDataException("Broken local profile");
            profiles.Add(p);
        }
        if(!heads.SequenceEqual(expected.Sectors)||!members.SequenceEqual(expected.Members)||!profiles.SequenceEqual(expected.ProfileHeads))
            throw new InvalidDataException("Frozen reconciliation manifest changed");
        // Re-hash current canonical bytes as well as compare-and-swap head.
        using(var q=Cmd(tx,"SELECT checkpoint FROM sc13_context_authority WHERE singleton=1 AND epoch=$e AND global_revision=$g AND hash=$h",("$e",expected.Epoch),("$g",expected.GlobalRevision),("$h",priorHash)))
        {
            if(q.ExecuteScalar() is not byte[] original||Hash(original)!=priorHash)throw new InvalidDataException("Stale authority");
        }
        if(Exec(tx,"UPDATE sc13_context_authority SET global_revision=$n,hash=$h,checkpoint=$b WHERE singleton=1 AND epoch=$e AND global_revision=$g AND hash=$old",("$n",revision),("$h",finalHash),("$b",final),("$e",expected.Epoch),("$g",expected.GlobalRevision),("$old",priorHash))!=1||
           Exec(tx,"UPDATE sc13_context_global SET global_revision=$n,admission=0 WHERE singleton=1 AND epoch=$e AND global_revision=$g AND admission=0",("$n",revision),("$e",expected.Epoch),("$g",expected.GlobalRevision))!=1||
           Exec(tx,"UPDATE sc13_context_head SET lease=lease+1 WHERE global_revision=$g",("$g",expected.GlobalRevision))!=heads.Count)
            throw new InvalidDataException("Concurrent authority update");
        Exec(tx,"INSERT INTO sc13_context_reconciliation VALUES($id,$e,$g,$n,$old,$h,$m,$p)",("$id",batch),("$e",expected.Epoch),("$g",expected.GlobalRevision),("$n",revision),("$old",priorHash),("$h",finalHash),("$m",mh),("$p",ph));
        // Old local heads retained but fenced; admission cannot reopen until
        // original workers are re-anchored to the new authority by a future
        // explicit barrier. No implicit reuse of stale local checkpoints.
        tx.Commit();return new(expected.Epoch,revision,finalHash);
    }

    public void OpenAdmission()
    {
        if(Exec(null,"UPDATE sc13_context_global SET admission=1 WHERE singleton=1 AND admission=0 AND NOT EXISTS(SELECT 1 FROM sc13_context_command WHERE result IN('pending','global-required')) AND EXISTS(SELECT 1 FROM sc13_context_head) AND NOT EXISTS(SELECT 1 FROM sc13_context_head WHERE global_revision<>sc13_context_global.global_revision)")!=1)
            throw new InvalidOperationException("Contexts not anchored");
    }
    public void CloseAdmission()=>Exec(null,"UPDATE sc13_context_global SET admission=0 WHERE singleton=1");
    public Reply Begin(Walk w)
    {
        if(!Key(w.Account,128)||!Key(w.Id,64)||!Sector(w.Sector)||!Grid(w.From)||!Grid(w.To)||w.From==w.To||w.Actor is <0 or >=200||w.Epoch<=0||w.GlobalRevision<0||w.Lease<=0||w.Revision<0)return new("invalid",w.Revision);
        var payload=JsonSerializer.Serialize(w);
        using var tx=db.BeginTransaction(deferred:false);
        using(var q=Cmd(tx,"SELECT payload,result,revision FROM sc13_context_command WHERE account=$a AND request_id=$i",("$a",w.Account),("$i",w.Id)))
        using(var reader=q.ExecuteReader())
            if(reader.Read())return new(reader.GetString(0)==payload?reader.GetString(1):"conflict",reader.GetInt64(2));
        if((long)Scalar(tx,"SELECT count(*) FROM sc13_context_actor WHERE actor=$p AND account=$a AND sector=$s",("$p",w.Actor),("$a",w.Account),("$s",w.Sector))! !=1)return new("forbidden",w.Revision);
        if((long)Scalar(tx,"SELECT count(*) FROM sc13_context_global WHERE singleton=1 AND epoch=$e AND global_revision=$g AND admission=1",("$e",w.Epoch),("$g",w.GlobalRevision))! !=1)return new("barrier-or-stale",w.Revision);
        if((long)Scalar(tx,"SELECT count(*) FROM sc13_context_head WHERE sector=$s AND lease=$l AND revision=$r AND global_revision=$g",("$s",w.Sector),("$l",w.Lease),("$r",w.Revision),("$g",w.GlobalRevision))! !=1)return new("stale-context",w.Revision);
        if((long)Scalar(tx,"SELECT grid FROM sc13_context_actor WHERE actor=$p",("$p",w.Actor))! !=w.From)return new("stale-position",w.Revision);
        if((long)Scalar(tx,"SELECT count(*) FROM sc13_context_command WHERE sector=$s AND result='pending'",("$s",w.Sector))! !=0)return new("busy-sector",w.Revision);
        Exec(tx,"INSERT INTO sc13_context_command VALUES($a,$i,$s,$p,'pending',$r,NULL,NULL,NULL)",("$a",w.Account),("$i",w.Id),("$s",w.Sector),("$p",payload),("$r",w.Revision));
        tx.Commit();return new("pending",w.Revision);
    }
    public Reply Complete(Receipt r)
    {
        if(r.Checkpoint.Length is <=0 or >16777216||!Digest(r.GlobalFingerprint))throw new InvalidDataException("Invalid checkpoint");
        using var tx=db.BeginTransaction(deferred:false);
        string payload;string result;long committed;string? receiptHash,effectHash;
        using(var q=Cmd(tx,"SELECT payload,result,revision,receipt_hash,effect_hash FROM sc13_context_command WHERE account=$a AND request_id=$i",("$a",r.Account),("$i",r.Id)))
        using(var reader=q.ExecuteReader())
        {
            if(!reader.Read())throw new InvalidDataException("Unknown command");
            payload=reader.GetString(0);result=reader.GetString(1);committed=reader.GetInt64(2);receiptHash=reader.IsDBNull(3)?null:reader.GetString(3);effectHash=reader.IsDBNull(4)?null:reader.GetString(4);
        }
        var w=JsonSerializer.Deserialize<Walk>(payload)??throw new InvalidDataException("Invalid journal");
        if(w.Account!=r.Account||w.Id!=r.Id||w.Epoch!=r.Epoch||w.GlobalRevision!=r.GlobalRevision||w.Sector!=r.Sector||w.Lease!=r.Lease||w.Revision!=r.Revision||w.Actor!=r.Actor||w.From!=r.From||w.To!=r.To)
            throw new InvalidDataException("Receipt scope mismatch");
        var receiptDigest=Hash(r.Checkpoint);
        var deltas=r.LocalProfiles??[];
        if(deltas.Length>200||deltas.Select(d=>d.Profile).Distinct().Count()!=deltas.Length||
           deltas.Any(d=>d.Profile is <0 or >=200||d.After.Length!=718||!Digest(d.BeforeHash)||d.BeforeHash==Hash(d.After)))
            throw new InvalidDataException("Invalid local effect envelope");
        var effectDigest=Hash(System.Text.Encoding.UTF8.GetBytes(JsonSerializer.Serialize(deltas.OrderBy(d=>d.Profile).Select(d=>new{d.Profile,d.BeforeHash,AfterHash=Hash(d.After)}))));
        if(result!="pending")
        {
            if(result=="applied"&&(receiptHash!=receiptDigest||effectHash!=effectDigest))throw new InvalidDataException("Conflicting replay");
            return new(result,committed); // no mutation on replay
        }
        if((long)Scalar(tx,"SELECT count(*) FROM sc13_context_global WHERE singleton=1 AND epoch=$e AND global_revision=$g AND world=$w AND fingerprint=$f",("$e",r.Epoch),("$g",r.GlobalRevision),("$w",(long)r.World),("$f",r.GlobalFingerprint))! !=1)
            throw new InvalidDataException("Global anchor changed during local walk");
        // A locally changed profile may only be replaced by its own sector,
        // starting at the exact authoritative hash, inside the walk transaction.
        foreach(var d in deltas)
        {
            var nextHash=Hash(d.After);
            if(Exec(tx,"UPDATE sc13_context_profile SET revision=revision+1,hash=$n,snapshot=$b WHERE profile=$p AND sector=$s AND hash=$old AND active=1",("$n",nextHash),("$b",d.After),("$p",d.Profile),("$s",r.Sector),("$old",d.BeforeHash))!=1)
                throw new InvalidDataException("Foreign or stale profile effect");
            Exec(tx,"INSERT INTO sc13_context_profile_effect VALUES($a,$i,$p,$old,$n)",("$a",r.Account),("$i",r.Id),("$p",d.Profile),("$old",d.BeforeHash),("$n",nextHash));
        }
        var next=checked(r.Revision+1);
        if(Exec(tx,"UPDATE sc13_context_head SET revision=$n,hash=$h,checkpoint=$b WHERE sector=$s AND lease=$l AND revision=$r AND global_revision=$g AND hash<>$h",("$n",next),("$h",receiptDigest),("$b",r.Checkpoint),("$s",r.Sector),("$l",r.Lease),("$r",r.Revision),("$g",r.GlobalRevision))!=1||
           Exec(tx,"UPDATE sc13_context_actor SET grid=$to WHERE actor=$p AND account=$a AND sector=$s AND grid=$from",("$to",r.To),("$p",r.Actor),("$a",r.Account),("$s",r.Sector),("$from",r.From))!=1||
           Exec(tx,"UPDATE sc13_context_command SET result='applied',revision=$n,receipt_hash=$h,effect_hash=$f WHERE account=$a AND request_id=$i AND result='pending'",("$n",next),("$h",receiptDigest),("$f",effectDigest),("$a",r.Account),("$i",r.Id))!=1)throw new InvalidDataException("Stale receipt");
        tx.Commit();return new("applied",next);
    }
    // A native rejected path leaves both local and global checkpoint unchanged.
    public Reply Reject(Walk w,uint world,string fingerprint)
    {
        using var tx=db.BeginTransaction(deferred:false);
        string payload,result;long revision;
        using(var q=Cmd(tx,"SELECT payload,result,revision FROM sc13_context_command WHERE account=$a AND request_id=$i",("$a",w.Account),("$i",w.Id)))
        using(var r=q.ExecuteReader())
        {
            if(!r.Read())throw new InvalidDataException("Unknown command");
            payload=r.GetString(0);result=r.GetString(1);revision=r.GetInt64(2);
        }
        if(payload!=JsonSerializer.Serialize(w))throw new InvalidDataException("Rejection scope mismatch");
        if(result!="pending")return new(result,revision);
        if((long)Scalar(tx,"SELECT count(*) FROM sc13_context_global WHERE singleton=1 AND epoch=$e AND global_revision=$g AND world=$w AND fingerprint=$f",("$e",w.Epoch),("$g",w.GlobalRevision),("$w",(long)world),("$f",fingerprint))! !=1||
           (long)Scalar(tx,"SELECT count(*) FROM sc13_context_head WHERE sector=$s AND lease=$l AND revision=$r AND global_revision=$g",("$s",w.Sector),("$l",w.Lease),("$r",w.Revision),("$g",w.GlobalRevision))! !=1)
            throw new InvalidDataException("Stale rejection");
        if(Exec(tx,"UPDATE sc13_context_command SET result='rejected' WHERE account=$a AND request_id=$i AND result='pending'",("$a",w.Account),("$i",w.Id))!=1)throw new InvalidDataException();
        tx.Commit();return new("rejected",revision);
    }
    // Only the private barrier reads already-accepted native walk intents.
    // Per-sector journal order is preserved for deterministic serial replay.
    internal sealed record RecoveryJournal(string Fingerprint,Member[] Members,Walk[] Accepted);
    internal RecoveryJournal RecoverJournal(long epoch,long revision,uint world,string originalHash)
    {
        using var tx=db.BeginTransaction(deferred:false);
        string fp;long current;
        using(var q=Cmd(tx,"SELECT epoch,global_revision,world,fingerprint FROM sc13_context_global WHERE singleton=1"))using(var r=q.ExecuteReader()){
            if(!r.Read()||r.GetInt64(0)!=epoch||r.GetInt64(2)!=world)throw new InvalidDataException("Recovered context scope changed");current=r.GetInt64(1);fp=r.GetString(3);}
        var canonical=ReadAuthorityWithin(tx);
        if(canonical.Epoch!=epoch||canonical.GlobalRevision!=current||current<revision||current>revision+1)throw new InvalidDataException("Recovered canonical revision mismatch");
        if(current==revision&&canonical.Hash!=originalHash)throw new InvalidDataException("Recovered canonical preimage mismatch");
        if(current==revision+1&&(long)Scalar(tx,"SELECT count(*) FROM sc13_context_reconciliation WHERE epoch=$e AND prior_revision=$g AND next_revision=$n AND prior_hash=$prior AND next_hash=$h",("$e",epoch),("$g",revision),("$n",current),("$prior",originalHash),("$h",canonical.Hash))! !=1)throw new InvalidDataException("Recovered candidate not proven");
        if((long)Scalar(tx,"SELECT count(*) FROM sc13_context_command WHERE result='global-required'")! !=0)throw new InvalidDataException("Unresolved global intent cannot be replayed as a walk");
        var heads=new HashSet<string>();using(var q=Cmd(tx,"SELECT sector,global_revision,hash,checkpoint FROM sc13_context_head"))using(var r=q.ExecuteReader())while(r.Read()){
            if(r.GetInt64(1)!=revision||Hash((byte[])r[3])!=r.GetString(2)||!heads.Add(r.GetString(0)))throw new InvalidDataException("Recovered staging head damaged");}
        var members=new List<Member>();using(var q=Cmd(tx,"SELECT actor,account,sector,grid FROM sc13_context_actor ORDER BY actor"))using(var r=q.ExecuteReader())while(r.Read()){
            var m=new Member(r.GetInt32(0),r.GetString(1),r.GetString(2),r.GetInt32(3));if(!heads.Contains(m.Sector)||!Grid(m.Grid))throw new InvalidDataException("Recovered actor scope mismatch");members.Add(m);}
        var walks=new List<Walk>();using(var q=Cmd(tx,"SELECT payload FROM sc13_context_command WHERE result='applied' ORDER BY sector,revision,account,request_id"))using(var r=q.ExecuteReader())while(r.Read()){
            var w=JsonSerializer.Deserialize<Walk>(r.GetString(0))??throw new InvalidDataException("Recovered walk invalid");if(w.Epoch!=epoch||w.GlobalRevision!=revision||!members.Any(m=>m.Actor==w.Actor&&m.Account==w.Account&&m.Sector==w.Sector))throw new InvalidDataException("Recovered walk ownership mismatch");walks.Add(w);}
        Exec(tx,"UPDATE sc13_context_global SET admission=0 WHERE singleton=1");Exec(tx,"UPDATE sc13_context_head SET lease=lease+1");Exec(tx,"UPDATE sc13_context_command SET result='abandoned' WHERE result='pending'");
        tx.Commit();return new(fp,members.ToArray(),walks.ToArray());
    }
    AuthorityHead ReadAuthorityWithin(SqliteTransaction tx)
    {
        using var q=Cmd(tx,"SELECT epoch,global_revision,hash,checkpoint FROM sc13_context_authority WHERE singleton=1");using var r=q.ExecuteReader();
        if(!r.Read()||Hash((byte[])r[3])!=r.GetString(2))throw new InvalidDataException("Recovered authority damaged");return new(r.GetInt64(0),r.GetInt64(1),r.GetString(2));
    }
    internal Walk[] AcceptedWalks()
    {
        using var tx=db.BeginTransaction(deferred:false);
        if((long)Scalar(tx,"SELECT admission FROM sc13_context_global WHERE singleton=1")! !=0||
           (long)Scalar(tx,"SELECT count(*) FROM sc13_context_command WHERE result IN('pending','global-required')")! !=0)throw new InvalidOperationException("Closed drained walk journal required");
        var list=new List<Walk>();using(var q=Cmd(tx,"SELECT payload FROM sc13_context_command WHERE result='applied' ORDER BY sector,revision,account,request_id"))using(var r=q.ExecuteReader())while(r.Read())
            list.Add(JsonSerializer.Deserialize<Walk>(r.GetString(0))??throw new InvalidDataException("Invalid accepted walk"));
        tx.Commit();return list.ToArray();
    }
    public byte[] ReadCheckpoint(string sector,long lease)
    {
        using var q=Cmd(null,"SELECT checkpoint,hash FROM sc13_context_head WHERE sector=$s AND lease=$l",("$s",sector),("$l",lease));
        using var r=q.ExecuteReader();
        if(!r.Read())throw new InvalidDataException("Stale checkpoint lease");
        var data=(byte[])r[0];
        if(Hash(data)!=r.GetString(1))throw new InvalidDataException("Corrupt checkpoint");
        return data;
    }
    // A trusted adapter detected an effect outside local authority. Retain
    // the original intent for the global coordinator, NOT its candidate save.
    // Close admission atomically, fence the mutated worker, retain both
    // committed snapshots and let already accepted peer actions drain.
    public Reply RequireGlobal(Walk w,string reason)
    {
        if(reason is not ("quest-fact" or "strategic-event" or "profile-scope"))throw new ArgumentException("Unknown global effect");
        using var tx=db.BeginTransaction(deferred:false);
        string payload,result;long revision;string? priorReason;
        using(var q=Cmd(tx,"SELECT payload,result,revision,barrier_reason FROM sc13_context_command WHERE account=$a AND request_id=$i",("$a",w.Account),("$i",w.Id)))
        using(var r=q.ExecuteReader())
        {
            if(!r.Read())throw new InvalidDataException("Unknown command");
            payload=r.GetString(0);result=r.GetString(1);revision=r.GetInt64(2);priorReason=r.IsDBNull(3)?null:r.GetString(3);
        }
        if(payload!=JsonSerializer.Serialize(w))throw new InvalidDataException("Global intent scope mismatch");
        if(result!="pending")
        {
            if(result=="global-required"&&priorReason!=reason)throw new InvalidDataException("Conflicting global intent");
            return new(result,revision);
        }
        if((long)Scalar(tx,"SELECT count(*) FROM sc13_context_global WHERE singleton=1 AND epoch=$e AND global_revision=$g",("$e",w.Epoch),("$g",w.GlobalRevision))! !=1||
           Exec(tx,"UPDATE sc13_context_head SET lease=lease+1 WHERE sector=$s AND lease=$l AND revision=$r AND global_revision=$g",("$s",w.Sector),("$l",w.Lease),("$r",w.Revision),("$g",w.GlobalRevision))!=1||
           Exec(tx,"UPDATE sc13_context_command SET result='global-required',barrier_reason=$b WHERE account=$a AND request_id=$i AND result='pending'",("$b",reason),("$a",w.Account),("$i",w.Id))!=1)
            throw new InvalidDataException("Stale global intent");
        Exec(tx,"UPDATE sc13_context_global SET admission=0 WHERE singleton=1");
        tx.Commit();return new("global-required",revision);
    }
    // Recover a failed worker from the last local committed checkpoint.
    // In-flight intents are abandoned, never automatically repeated.
    public void Fence(string sector)
    {
        using var tx=db.BeginTransaction(deferred:false);
        if(Exec(tx,"UPDATE sc13_context_head SET lease=lease+1 WHERE sector=$s",("$s",sector))!=1)throw new InvalidOperationException("Unknown sector");
        Exec(tx,"UPDATE sc13_context_command SET result='abandoned' WHERE sector=$s AND result='pending'",("$s",sector));
        tx.Commit();
    }
    public Manifest Freeze()
    {
        using var tx=db.BeginTransaction(deferred:false);
        if((long)Scalar(tx,"SELECT admission FROM sc13_context_global WHERE singleton=1")! !=0||
           (long)Scalar(tx,"SELECT count(*) FROM sc13_context_command WHERE result='pending'")! !=0)throw new InvalidOperationException("Not a quiescent barrier");
        long epoch,global;uint world;string fp;
        using(var q=Cmd(tx,"SELECT epoch,global_revision,world,fingerprint FROM sc13_context_global WHERE singleton=1"))
        using(var r=q.ExecuteReader()){if(!r.Read())throw new InvalidDataException();epoch=r.GetInt64(0);global=r.GetInt64(1);world=checked((uint)r.GetInt64(2));fp=r.GetString(3);}
        var heads=new List<Head>();
        using(var q=Cmd(tx,"SELECT sector,lease,revision,hash,global_revision,checkpoint FROM sc13_context_head ORDER BY sector"))
        using(var r=q.ExecuteReader())while(r.Read())
        {
            var h=new Head(r.GetString(0),r.GetInt64(1),r.GetInt64(2),r.GetString(3),r.GetInt64(4));
            if(h.GlobalRevision!=global||Hash((byte[])r[5])!=h.Hash)throw new InvalidDataException("Broken sector checkpoint");
            heads.Add(h);
        }
        var members=new List<Member>();
        using(var q=Cmd(tx,"SELECT actor,account,sector,grid FROM sc13_context_actor ORDER BY actor"))
        using(var r=q.ExecuteReader())while(r.Read())
        {
            var m=new Member(r.GetInt32(0),r.GetString(1),r.GetString(2),r.GetInt32(3));
            if(!Grid(m.Grid)||!heads.Any(h=>h.Sector==m.Sector))throw new InvalidDataException("Broken actor membership");
            members.Add(m);
        }
        var profiles=new List<ProfileHead>();
        using(var q=Cmd(tx,"SELECT profile,sector,hash,revision,snapshot FROM sc13_context_profile WHERE active=1 ORDER BY profile"))
        using(var r=q.ExecuteReader())while(r.Read())
        {
            var h=new ProfileHead(r.GetInt32(0),r.GetString(1),r.GetString(2),r.GetInt64(3));
            if(!heads.Any(s=>s.Sector==h.Sector)||Hash((byte[])r[4])!=h.Hash)throw new InvalidDataException("Broken profile capsule");
            profiles.Add(h);
        }
        var intents=new List<GlobalIntent>();
        using(var q=Cmd(tx,"SELECT account,request_id,sector,barrier_reason FROM sc13_context_command WHERE result='global-required' ORDER BY sector,account,request_id"))
        using(var r=q.ExecuteReader())while(r.Read())intents.Add(new(r.GetString(0),r.GetString(1),r.GetString(2),r.GetString(3)));
        tx.Commit();return new(epoch,global,world,fp,heads.ToArray(),members.ToArray(),profiles.ToArray(),intents.ToArray());
    }
}
