using Microsoft.Data.Sqlite;

sealed partial class CoopLobby
{
    bool rpcEnabled,rpcSalaryEnabled;
    // Explicit original human RPC profiles, not free rebels, the robot,
    // generic NPCs, vehicles or placeholder profiles. A candidate still
    // needs live native recruitment and a positive original salary.
    internal static bool IsPaidRpcCandidate(int p)=>p is 61 or 63 or 64 or 66 or 67 or 68 or 69 or 70 or 72;
    static bool IsFreeRebel(int p)=>p is >=57 and <=60;
    internal sealed record RpcPayrollEmployer(string Account,int DailySalary);
    sealed record RpcOwner(int Profile,int Slot,string Account,int Salary);
    sealed record RpcReceipt(int Profile,int Slot,int Group,int Assignment,int X,int Y,int Z,int Salary);
    void CreateRpcLedger(SqliteConnection c){
        Cmd(c,null,"""
        CREATE TABLE IF NOT EXISTS coop_rpc_owner(
          campaign_id TEXT NOT NULL REFERENCES campaign(id),profile INTEGER NOT NULL,
          slot INTEGER NOT NULL,account TEXT NOT NULL,generation INTEGER NOT NULL,hash TEXT NOT NULL,
          salary INTEGER NOT NULL DEFAULT 0 CHECK(salary BETWEEN 0 AND 32767),
          PRIMARY KEY(campaign_id,profile));
        """).ExecuteNonQuery();
        if(Convert.ToInt32(Cmd(c,null,"SELECT count(*) FROM pragma_table_info('coop_rpc_owner') WHERE name='salary'").ExecuteScalar())==0)
            Cmd(c,null,"ALTER TABLE coop_rpc_owner ADD COLUMN salary INTEGER NOT NULL DEFAULT 0 CHECK(salary BETWEEN 0 AND 32767)").ExecuteNonQuery();
    }
    static RpcOwner[] ReadRpcOwners(SqliteConnection c,SqliteTransaction tx,string id)
    {
        using var q=Cmd(c,tx,"SELECT profile,slot,account,salary FROM coop_rpc_owner WHERE campaign_id=$id ORDER BY profile",("$id",id));
        using var r=q.ExecuteReader();List<RpcOwner> rows=[];
        while(r.Read()){
            var p=r.GetInt32(0);var s=r.GetInt32(1);var salary=r.GetInt32(3);
            if(!IsFreeRebel(p)&&!IsPaidRpcCandidate(p)||s is <1 or >2||salary is <0 or >32767||salary>0&&!IsPaidRpcCandidate(p))throw new InvalidDataException("RPC owner.");
            rows.Add(new(p,s,r.GetString(2),salary));
        }
        return rows.ToArray();
    }
    void CommitRpc(SqliteConnection c,SqliteTransaction tx,string id,long generation,string digest,PendingCommand p,NpcReceipt? npc)
    {
        if(npc?.Rpc is not {Length:>0} additions)return;
        if(!rpcEnabled||p.Npc==null)throw new InvalidDataException("Unexpected original RPC recruitment.");
        var known=ReadRpcOwners(c,tx,id);
        foreach(var r in additions){
            if(r.Slot!=p.Npc.Actor.Owner||known.Any(x=>x.Profile==r.Profile)||!IsFreeRebel(r.Profile)&&(!rpcSalaryEnabled||!IsPaidRpcCandidate(r.Profile))||r.Salary>0&&(!rpcSalaryEnabled||!IsPaidRpcCandidate(r.Profile)))throw new InvalidDataException("RPC ownership conflict.");
            Cmd(c,tx,"INSERT INTO coop_rpc_owner(campaign_id,profile,slot,account,generation,hash,salary) VALUES($id,$p,$s,$a,$g,$h,$salary)",("$id",id),("$p",r.Profile),("$s",r.Slot),("$a",p.Account),("$g",checked(generation+1)),("$h",digest),("$salary",r.Salary)).ExecuteNonQuery();
        }
    }
    sealed partial class SessionWorker
    {
        bool rpcTracking,rpcSalaryTracking;
        bool CanRecruitRpc(int p)=>rpcTracking&&(IsFreeRebel(p)||rpcSalaryTracking&&IsPaidRpcCandidate(p));
        RpcReceipt[] ReadRpcReceipt(string ipc,long save,PendingCommand p,uint world,LifeCheckpoint life)
        {
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.rpc"));if(!f.Exists)return [];
            if(!rpcTracking||p.Npc is not {} plan||p.Request.Action!="npc-talk"||f.LinkTarget!=null||f.Length is <=0 or >1024)
                throw new InvalidDataException("Unexpected original RPC receipt.");
            var lines=File.ReadAllText(f.FullName).Trim().Split('\n');var h=lines[0].Split(' ');
            if(h.Length!=4||h[0]!="rpc-2"||!long.TryParse(h[1],out var seq)||seq!=p.NativeSeq||!uint.TryParse(h[2],out var stamp)||stamp!=world||world!=plan.World||IntField(h[3],1,4)!=lines.Length-1)
                throw new InvalidDataException("RPC receipt binding.");
            var actor=plan.Before.Members.Single(x=>x.Profile==p.Request.Actor);
            var finalActor=life.Frame.Members.Single(x=>x.Profile==actor.Profile&&x.Slot==actor.Slot&&x.State=="active");
            List<RpcReceipt> additions=[];
            foreach(var row in lines.Skip(1)){
                var t=row.Split(' ');if(t.Length!=8)throw new InvalidDataException("RPC receipt row.");
                var r=new RpcReceipt(IntField(t[0],57,72),IntField(t[1],1,2),IntField(t[2],1,255),IntField(t[3],0,19),IntField(t[4],1,16),IntField(t[5],1,16),IntField(t[6],0,3),IntField(t[7],0,32767));
                if(!CanRecruitRpc(r.Profile)||r.Salary>0&&(!rpcSalaryTracking||!IsPaidRpcCandidate(r.Profile))||r.Slot!=actor.Slot||r.X!=finalActor.X||r.Y!=finalActor.Y||r.Z!=finalActor.Z||plan.Before.Members.Any(x=>x.Profile==r.Profile)||additions.Any(x=>x.Profile==r.Profile)||
                   !life.Frame.Members.Any(m=>m.Profile==r.Profile&&m.Slot==r.Slot&&m.Kind=="rpc"&&m.State=="active"&&m.Group==r.Group&&m.Assignment==r.Assignment&&m.X==r.X&&m.Y==r.Y&&m.Z==r.Z&&!m.Between)||
                   life.Frame.Members.Any(m=>m.State=="active"&&m.Group==r.Group&&m.Slot!=r.Slot))
                    throw new InvalidDataException("Original RPC owner/group divergence.");
                additions.Add(r);
            }
            return additions.ToArray();
        }
    }
}
