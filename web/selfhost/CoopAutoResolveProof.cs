using Microsoft.Data.Sqlite;

// Original autoresolve, approved by every original participating owner.
sealed partial class CoopLobby
{
    bool autoResolveEnabled;
    sealed record AutoPlan(uint World,EncounterSector Sector,int Mask);
    sealed record AutoReceipt(string Outcome,uint World,int Mask,int X,int Y,int Z,long Generation);
    void CreateAutoResolveLedger(SqliteConnection c)=>Cmd(c,null,"""
      CREATE TABLE IF NOT EXISTS coop_auto_result(campaign_id TEXT NOT NULL,account_id TEXT NOT NULL,request_id TEXT NOT NULL,
        generation INTEGER NOT NULL,checkpoint_hash TEXT NOT NULL,outcome TEXT NOT NULL,world INTEGER NOT NULL,mask INTEGER NOT NULL,
        x INTEGER NOT NULL,y INTEGER NOT NULL,z INTEGER NOT NULL,PRIMARY KEY(campaign_id,account_id,request_id),
        FOREIGN KEY(campaign_id,account_id,request_id) REFERENCES session_command(campaign_id,account_id,request_id));
      """).ExecuteNonQuery();
    void CommitAutoResolve(SqliteConnection c,SqliteTransaction tx,string id,long generation,string hash,PendingCommand p,AutoReceipt? receipt){
        if(p.Auto==null){if(receipt!=null)throw new InvalidDataException("Unexpected auto result.");return;}
        if(!autoResolveEnabled||receipt==null||receipt.Generation!=generation+1)throw new InvalidDataException("Missing original auto result.");
        Cmd(c,tx,"INSERT INTO coop_auto_result VALUES($id,$a,$r,$g,$h,$o,$w,$m,$x,$y,$z)",
            ("$id",id),("$a",p.Account),("$r",p.Request.RequestId!),("$g",receipt.Generation),("$h",hash),("$o",receipt.Outcome),
            ("$w",(long)receipt.World),("$m",receipt.Mask),("$x",receipt.X),("$y",receipt.Y),("$z",receipt.Z)).ExecuteNonQuery();
    }
    AutoReceipt? LatestAutoResult(string id){
        if(!autoResolveEnabled)return null;using var c=Open();using var q=Cmd(c,null,"SELECT outcome,world,mask,x,y,z,generation FROM coop_auto_result WHERE campaign_id=$id ORDER BY generation DESC LIMIT 1",("$id",id));using var r=q.ExecuteReader();
        return r.Read()?new(r.GetString(0),checked((uint)r.GetInt64(1)),r.GetInt32(2),r.GetInt32(3),r.GetInt32(4),r.GetInt32(5),r.GetInt64(6)):null;
    }
    sealed partial class SessionWorker
    {
        bool autoResolveTracking;
        int autoReadyMask;
        AutoReceipt? lastAutoResult;
        AutoReceipt? ReadAutoReceipt(string ipc,long save,PendingCommand p,uint world){
            if(p.Auto is not {} plan)return null;
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.auto"));
            if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >256)throw new InvalidDataException("Original autoresolve receipt missing.");
            var x=File.ReadAllText(f.FullName).Trim().Split(' ');
            if(x.Length!=8||x[0]!="auto-1"||!long.TryParse(x[1],out var seq)||seq!=p.NativeSeq||x[2] is not ("victory" or "defeat" or "retreat" or "surrendered" or "captured")||
               !uint.TryParse(x[3],out var stamp)||stamp!=world||world!=plan.World||IntField(x[4],1,1023)!=plan.Mask||
               IntField(x[5],1,16)!=plan.Sector.X||IntField(x[6],1,16)!=plan.Sector.Y||IntField(x[7],0,3)!=plan.Sector.Z)throw new InvalidDataException("Original autoresolve receipt mismatch.");
            return new(x[2],world,plan.Mask,plan.Sector.X,plan.Sector.Y,plan.Sector.Z,generation+1);
        }
    }
}
