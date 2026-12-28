using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

// The campaign database remains the single source of truth. A private context
// ledger can stage a candidate, but it is never an authoritative campaign
// checkpoint until this transaction commits with the original economic and
// lifecycle receipts. No route accepts these fields from a browser.
internal static class CoopCampaignContextPublication
{
    internal sealed record Staged(string Batch,string PriorHash);
    static string Hash(byte[] bytes)=>Convert.ToHexStringLower(SHA256.HashData(bytes));
    static bool Digest(string s)=>s.Length==64&&s.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f');
    static SqliteCommand Cmd(SqliteConnection c,SqliteTransaction? tx,string sql,params (string,object)[] values)
    {var q=c.CreateCommand();q.Transaction=tx;q.CommandText=sql;foreach(var (name,value) in values)q.Parameters.AddWithValue(name,value);return q;}
    internal static void Create(SqliteConnection c)
    {
        using var q=Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS session_context_publication(
              campaign_id TEXT NOT NULL REFERENCES session_runtime(campaign_id),batch_id TEXT NOT NULL,
              epoch INTEGER NOT NULL,prior_generation INTEGER NOT NULL,next_generation INTEGER NOT NULL,
              world INTEGER NOT NULL,prior_hash TEXT NOT NULL,next_hash TEXT NOT NULL,
              PRIMARY KEY(campaign_id,batch_id),UNIQUE(campaign_id,next_generation));
            """);q.ExecuteNonQuery();
    }
    internal static long Publish(SqliteConnection c,string campaign,long epoch,long generation,uint world,byte[] candidate,Staged staged,
        Action<SqliteTransaction,string> originalCheckpointEffects)
    {
        if(epoch<1||generation<0||candidate.Length is <=0 or >16777216||staged.Batch.Length is <1 or >64||
           !staged.Batch.All(c=>char.IsAsciiLetterOrDigit(c)||c=='-')||!Digest(staged.PriorHash))throw new InvalidDataException("Invalid staged campaign candidate");
        string nextHash=Hash(candidate);if(nextHash==staged.PriorHash)throw new InvalidDataException("Unchanged staged candidate");
        long next=checked(generation+1);
        using var tx=c.BeginTransaction(deferred:false);
        using(var q=Cmd(c,tx,"SELECT epoch,prior_generation,next_generation,world,prior_hash,next_hash FROM session_context_publication WHERE campaign_id=$id AND batch_id=$b",("$id",campaign),("$b",staged.Batch)))
        using(var r=q.ExecuteReader())if(r.Read())
        {
            if(r.GetInt64(0)!=epoch||r.GetInt64(1)!=generation||r.GetInt64(2)!=next||r.GetInt64(3)!=world||r.GetString(4)!=staged.PriorHash||r.GetString(5)!=nextHash)
                throw new InvalidDataException("Conflicting staged campaign replay");
            // Return a historical commit receipt, never reopen admission or
            // restore a superseded checkpoint as a side effect of retry.
            return next;
        }
        using(var q=Cmd(c,tx,"SELECT world,hash,checkpoint,dirty FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g",("$id",campaign),("$e",epoch),("$g",generation)))
        using(var r=q.ExecuteReader())
        {
            if(!r.Read()||r.IsDBNull(0)||r.GetInt64(0)!=world||r.GetString(1)!=staged.PriorHash||Hash((byte[])r[2])!=staged.PriorHash||r.GetInt64(3)!=1)
                throw new InvalidDataException("Staged campaign anchor stale or not marked dirty");
        }
        // The existing finance/credit/lifecycle/narrative writes run inside
        // this transaction, never in the private context staging database.
        originalCheckpointEffects(tx,nextHash);
        using(var q=Cmd(c,tx,"UPDATE session_runtime SET generation=$n,hash=$h,checkpoint=$bytes,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND hash=$prior AND world=$w AND dirty=1",("$n",next),("$h",nextHash),("$bytes",candidate),("$id",campaign),("$e",epoch),("$g",generation),("$prior",staged.PriorHash),("$w",(long)world)))
            if(q.ExecuteNonQuery()!=1)throw new InvalidDataException("Campaign checkpoint changed during publication");
        using(var q=Cmd(c,tx,"INSERT INTO session_context_publication VALUES($id,$b,$e,$g,$n,$w,$prior,$h)",("$id",campaign),("$b",staged.Batch),("$e",epoch),("$g",generation),("$n",next),("$w",(long)world),("$prior",staged.PriorHash),("$h",nextHash)))q.ExecuteNonQuery();
        tx.Commit();return next;
    }
}
