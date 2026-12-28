using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

static class CampaignContextPublicationQa
{
    static string Hash(byte[] b)=>Convert.ToHexStringLower(SHA256.HashData(b));
    static void Check(bool ok){if(!ok)throw new InvalidDataException("Campaign publication invariant failed");}
    public static void Run(byte[] original,byte[] candidate,string path)
    {
        string cs="Data Source="+path+";Foreign Keys=True";string prior=Hash(original),after=Hash(candidate);
        var staged=new CoopCampaignContextPublication.Staged("context-batch",prior);
        void Exec(SqliteConnection c,string sql,SqliteTransaction? tx=null){using var q=c.CreateCommand();q.Transaction=tx;q.CommandText=sql;q.ExecuteNonQuery();}
        object? Value(SqliteConnection c,string sql){using var q=c.CreateCommand();q.CommandText=sql;return q.ExecuteScalar();}
        void Refuse(Action a){try{a();}catch(InvalidDataException){return;}throw new InvalidDataException("Expected refusal");}
        using(var c=new SqliteConnection(cs))
        {
            c.Open();Exec(c,"CREATE TABLE session_runtime(campaign_id TEXT PRIMARY KEY,epoch INTEGER,generation INTEGER,world INTEGER,hash TEXT,checkpoint BLOB,dirty INTEGER);CREATE TABLE original_effects(campaign_id TEXT PRIMARY KEY,generation INTEGER,hash TEXT);");CoopCampaignContextPublication.Create(c);
            using(var q=c.CreateCommand()){q.CommandText="INSERT INTO session_runtime VALUES('A',1,12,111900,$h,$b,1),('B',1,12,111900,$h,$b,1);INSERT INTO original_effects VALUES('A',12,$h),('B',12,$h)";q.Parameters.AddWithValue("$h",prior);q.Parameters.AddWithValue("$b",original);q.ExecuteNonQuery();}
            Exec(c,"CREATE TABLE coop_initial_economy(campaign_id TEXT PRIMARY KEY);CREATE TABLE coop_initial_account(campaign_id TEXT,account TEXT,PRIMARY KEY(campaign_id,account));INSERT INTO coop_initial_economy VALUES('A'),('B');INSERT INTO coop_initial_account VALUES('A','p1'),('A','p2'),('B','p1'),('B','p2');");
            CoopLobby.CreateCheckpointEconomy(c);
            using(var q=c.CreateCommand()){q.CommandText="INSERT INTO coop_wallet VALUES('A',12,$h,39000,25,9750),('B',12,$h,39000,25,9750);INSERT INTO coop_wallet_account VALUES('A','p1',1,14625,1),('A','p2',2,14625,1),('B','p1',1,14625,1),('B','p2',2,14625,1)";q.Parameters.AddWithValue("$h",prior);q.ExecuteNonQuery();}
            void Effects(SqliteTransaction tx,string hash){CoopLobby.ApplyEconomyReceipt(c,tx,"A",12,hash,CoopFinanceReceipt.Parse("sc13-finance-1 39000 39000 0\n"));using var q=c.CreateCommand();q.Transaction=tx;q.CommandText="UPDATE original_effects SET generation=13,hash=$h WHERE campaign_id='A' AND generation=12";q.Parameters.AddWithValue("$h",hash);Check(q.ExecuteNonQuery()==1);}
            Refuse(()=>CoopCampaignContextPublication.Publish(c,"A",2,12,111900,candidate,staged,Effects));Refuse(()=>CoopCampaignContextPublication.Publish(c,"A",1,12,111901,candidate,staged,Effects));
            Exec(c,"CREATE TRIGGER campaign_context_abort BEFORE INSERT ON session_context_publication BEGIN SELECT RAISE(ABORT,'rollback'); END");
            try{CoopCampaignContextPublication.Publish(c,"A",1,12,111900,candidate,staged,Effects);throw new InvalidDataException("Expected rollback");}catch(SqliteException ex) when(ex.SqliteErrorCode==19){}
            Check((long)Value(c,"SELECT generation FROM session_runtime WHERE campaign_id='A'")! ==12&&(long)Value(c,"SELECT generation FROM original_effects WHERE campaign_id='A'")! ==12&&((byte[])Value(c,"SELECT checkpoint FROM session_runtime WHERE campaign_id='A'")!).SequenceEqual(original));
            Check((long)Value(c,"SELECT generation FROM coop_wallet WHERE campaign_id='A'")! ==12&&(string)Value(c,"SELECT hash FROM coop_wallet WHERE campaign_id='A'")! ==prior);
            Exec(c,"DROP TRIGGER campaign_context_abort");
            Check(CoopCampaignContextPublication.Publish(c,"A",1,12,111900,candidate,staged,Effects)==13);
            Check((long)Value(c,"SELECT generation FROM original_effects WHERE campaign_id='A'")! ==13&&(string)Value(c,"SELECT hash FROM original_effects WHERE campaign_id='A'")! ==after);
            Check((long)Value(c,"SELECT generation FROM session_runtime WHERE campaign_id='B'")! ==12&&(long)Value(c,"SELECT generation FROM original_effects WHERE campaign_id='B'")! ==12);
            Check((long)Value(c,"SELECT generation FROM coop_wallet WHERE campaign_id='A'")! ==13&&(string)Value(c,"SELECT hash FROM coop_wallet WHERE campaign_id='A'")! ==after);
            Check((long)Value(c,"SELECT aggregate FROM coop_wallet WHERE campaign_id='A'")! ==39000&&(long)Value(c,"SELECT treasury FROM coop_wallet WHERE campaign_id='A'")! ==9750&&(long)Value(c,"SELECT sum(balance) FROM coop_wallet_account WHERE campaign_id='A'")! ==29250&&(long)Value(c,"SELECT count(*) FROM coop_wallet_event")! ==0);
            Check((long)Value(c,"SELECT generation FROM coop_wallet WHERE campaign_id='B'")! ==12);
            Exec(c,"UPDATE session_runtime SET dirty=0 WHERE campaign_id='B'");var stage=new CoopCampaignContextPublication.Stage(new string('a',32),"B",1,12,111900,prior,1,51,"13:2:0",2,52,"13:3:0");
            CoopCampaignContextPublication.RegisterStage(c,stage);Check(CoopCampaignContextPublication.ReadStage(c,null,"B")==stage);
            Refuse(()=>CoopCampaignContextPublication.Publish(c,"B",1,12,111900,candidate,staged,(_,_)=>{}));
            Exec(c,"CREATE TRIGGER stage_abort BEFORE INSERT ON session_context_publication BEGIN SELECT RAISE(ABORT,'rollback'); END");
            try{CoopCampaignContextPublication.Publish(c,"B",1,12,111900,candidate,staged with{StageId=stage.Id},(_,_)=>{});throw new InvalidDataException("Expected rollback");}catch(SqliteException ex) when(ex.SqliteErrorCode==19){}
            Check(CoopCampaignContextPublication.ReadStage(c,null,"B")==stage&&(long)Value(c,"SELECT dirty FROM session_runtime WHERE campaign_id='B'")! ==1);
            Exec(c,"DROP TRIGGER stage_abort");Check(CoopCampaignContextPublication.Publish(c,"B",1,12,111900,candidate,staged with{StageId=stage.Id},(tx,h)=>CoopLobby.ApplyEconomyReceipt(c,tx,"B",12,h,CoopFinanceReceipt.Parse("sc13-finance-1 39000 39000 0\n")))==13);
            Check(CoopCampaignContextPublication.ReadStage(c,null,"B")==null&&(long)Value(c,"SELECT dirty FROM session_runtime WHERE campaign_id='B'")! ==0);
        }
        using(var c=new SqliteConnection(cs))
        {
            c.Open();Check(((byte[])Value(c,"SELECT checkpoint FROM session_runtime WHERE campaign_id='A'")!).SequenceEqual(candidate));
            Check(CoopCampaignContextPublication.Publish(c,"A",1,12,111900,candidate,staged,(_,_)=>throw new InvalidDataException("Replay applied effects"))==13);
            Refuse(()=>CoopCampaignContextPublication.Publish(c,"A",1,12,111900,[1,2,3],staged,(_,_)=>{}));
            Refuse(()=>CoopCampaignContextPublication.Publish(c,"A",1,12,111900,candidate,staged with{Batch="different"},(_,_)=>{}));
        }
    }
}
