using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

// The campaign database remains the single source of truth. A private context
// ledger can stage a candidate, but it is never an authoritative campaign
// checkpoint until this transaction commits with the original economic and
// lifecycle receipts. No route accepts these fields from a browser.
internal static class CoopCampaignContextPublication
{
    internal sealed record Staged(string Batch,string PriorHash,string? StageId=null);
    internal sealed record Stage(string Id,string Campaign,long Epoch,long Generation,uint World,string PriorHash,int FirstSlot,int FirstActor,string FirstSector,int SecondSlot,int SecondActor,string SecondSector);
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
              world INTEGER NOT NULL,prior_hash TEXT NOT NULL,next_hash TEXT NOT NULL,stage_id TEXT,
              PRIMARY KEY(campaign_id,batch_id),UNIQUE(campaign_id,next_generation));
            CREATE TABLE IF NOT EXISTS session_context_stage(
              campaign_id TEXT PRIMARY KEY REFERENCES session_runtime(campaign_id),stage_id TEXT NOT NULL UNIQUE,
              epoch INTEGER NOT NULL,generation INTEGER NOT NULL,world INTEGER NOT NULL,prior_hash TEXT NOT NULL,
              first_slot INTEGER NOT NULL,first_actor INTEGER NOT NULL,first_sector TEXT NOT NULL,
              second_slot INTEGER NOT NULL,second_actor INTEGER NOT NULL,second_sector TEXT NOT NULL);
            """);q.ExecuteNonQuery();
        bool hasStageId=false;using(var columns=Cmd(c,null,"PRAGMA table_info(session_context_publication)"))using(var r=columns.ExecuteReader())while(r.Read())hasStageId|=r.GetString(1)=="stage_id";
        if(!hasStageId)using(var migrate=Cmd(c,null,"ALTER TABLE session_context_publication ADD COLUMN stage_id TEXT"))migrate.ExecuteNonQuery();
    }
    internal static Stage? ReadStage(SqliteConnection c,SqliteTransaction? tx,string campaign)
    {
        using var q=Cmd(c,tx,"SELECT stage_id,campaign_id,epoch,generation,world,prior_hash,first_slot,first_actor,first_sector,second_slot,second_actor,second_sector FROM session_context_stage WHERE campaign_id=$id",("$id",campaign));
        using var r=q.ExecuteReader();if(!r.Read())return null;
        return new(r.GetString(0),r.GetString(1),r.GetInt64(2),r.GetInt64(3),checked((uint)r.GetInt64(4)),r.GetString(5),r.GetInt32(6),r.GetInt32(7),r.GetString(8),r.GetInt32(9),r.GetInt32(10),r.GetString(11));
    }
    internal static void RegisterStage(SqliteConnection c,Stage stage)
    {
        if(stage.Id.Length!=32||stage.Id.Any(x=>x is not (>= '0' and <= '9' or >= 'a' and <= 'f'))||!Digest(stage.PriorHash)||stage.FirstSlot==stage.SecondSlot||stage.FirstActor==stage.SecondActor||stage.FirstSector==stage.SecondSector)throw new InvalidDataException("Invalid stage identity");
        using var tx=c.BeginTransaction(deferred:false);
        using(var q=Cmd(c,tx,"UPDATE session_runtime SET dirty=1 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND world=$w AND hash=$h AND dirty=0",("$id",stage.Campaign),("$e",stage.Epoch),("$g",stage.Generation),("$w",(long)stage.World),("$h",stage.PriorHash)))
            if(q.ExecuteNonQuery()!=1)throw new InvalidDataException("Stage anchor changed");
        using(var q=Cmd(c,tx,"INSERT INTO session_context_stage VALUES($id,$s,$e,$g,$w,$h,$as,$aa,$ax,$bs,$ba,$bx)",("$id",stage.Campaign),("$s",stage.Id),("$e",stage.Epoch),("$g",stage.Generation),("$w",(long)stage.World),("$h",stage.PriorHash),("$as",stage.FirstSlot),("$aa",stage.FirstActor),("$ax",stage.FirstSector),("$bs",stage.SecondSlot),("$ba",stage.SecondActor),("$bx",stage.SecondSector)))q.ExecuteNonQuery();
        tx.Commit();
    }
    internal static long Publish(SqliteConnection c,string campaign,long epoch,long generation,uint world,byte[] candidate,Staged staged,
        Action<SqliteTransaction,string> originalCheckpointEffects)
    {
        if(epoch<1||generation<0||candidate.Length is <=0 or >16777216||staged.Batch.Length is <1 or >64||
           !staged.Batch.All(c=>char.IsAsciiLetterOrDigit(c)||c=='-')||!Digest(staged.PriorHash))throw new InvalidDataException("Invalid staged campaign candidate");
        string nextHash=Hash(candidate);if(nextHash==staged.PriorHash)throw new InvalidDataException("Unchanged staged candidate");
        long next=checked(generation+1);
        using var tx=c.BeginTransaction(deferred:false);
        using(var q=Cmd(c,tx,"SELECT epoch,prior_generation,next_generation,world,prior_hash,next_hash,stage_id FROM session_context_publication WHERE campaign_id=$id AND batch_id=$b",("$id",campaign),("$b",staged.Batch)))
        using(var r=q.ExecuteReader())if(r.Read())
        {
            if(r.GetInt64(0)!=epoch||r.GetInt64(1)!=generation||r.GetInt64(2)!=next||r.GetInt64(3)!=world||r.GetString(4)!=staged.PriorHash||r.GetString(5)!=nextHash||(r.IsDBNull(6)?null:r.GetString(6))!=staged.StageId)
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
        var activeStage=ReadStage(c,tx,campaign);
        if(staged.StageId!=null&&(activeStage==null||activeStage.Id!=staged.StageId||activeStage.Epoch!=epoch||activeStage.Generation!=generation||activeStage.World!=world||activeStage.PriorHash!=staged.PriorHash)||staged.StageId==null&&activeStage!=null)
            throw new InvalidDataException("Active private stage does not match publication");
        // The existing finance/credit/lifecycle/narrative writes run inside
        // this transaction, never in the private context staging database.
        originalCheckpointEffects(tx,nextHash);
        using(var q=Cmd(c,tx,"UPDATE session_runtime SET generation=$n,hash=$h,checkpoint=$bytes,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND hash=$prior AND world=$w AND dirty=1",("$n",next),("$h",nextHash),("$bytes",candidate),("$id",campaign),("$e",epoch),("$g",generation),("$prior",staged.PriorHash),("$w",(long)world)))
            if(q.ExecuteNonQuery()!=1)throw new InvalidDataException("Campaign checkpoint changed during publication");
        using(var q=Cmd(c,tx,"INSERT INTO session_context_publication(campaign_id,batch_id,epoch,prior_generation,next_generation,world,prior_hash,next_hash,stage_id) VALUES($id,$b,$e,$g,$n,$w,$prior,$h,$s)",("$id",campaign),("$b",staged.Batch),("$e",epoch),("$g",generation),("$n",next),("$w",(long)world),("$prior",staged.PriorHash),("$h",nextHash),("$s",(object?)staged.StageId??DBNull.Value)))q.ExecuteNonQuery();
        if(staged.StageId!=null)using(var q=Cmd(c,tx,"DELETE FROM session_context_stage WHERE campaign_id=$id AND stage_id=$s",("$id",campaign),("$s",staged.StageId)))if(q.ExecuteNonQuery()!=1)throw new InvalidDataException("Stage changed during publication");
        tx.Commit();return next;
    }
}
