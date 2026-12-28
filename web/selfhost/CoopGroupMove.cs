using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

sealed partial class CoopLobby
{
    bool moveEnabled;
    sealed record MoveRequest(long Epoch,string? RequestId,long Generation,long RosterRev,int Actor,int Group,int X,int Y);
    sealed record MoveReply(string? RequestId,string Result,long Generation,int NextX=0,int NextY=0,uint Eta=0);
    sealed record PendingMove(string Account,MoveRequest Request,int Slot,long Seq,long Started,bool Sent);
    static bool ValidMove(MoveRequest r)=>ValidId(r.RequestId)&&r.RequestId==r.RequestId!.ToLowerInvariant()&&
        r.Epoch>0&&r.Generation>=0&&r.RosterRev>0&&r.Actor is >=0 and <200&&r.Group is >0 and <256&&r.X is >=1 and <=16&&r.Y is >=1 and <=16;
    void CreateMoveLedger(SqliteConnection c)
    {
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS coop_group_move(
              campaign_id TEXT NOT NULL REFERENCES coop_wallet(campaign_id),account TEXT NOT NULL,request_id TEXT NOT NULL,
              payload TEXT NOT NULL,result TEXT NOT NULL,generation INTEGER NOT NULL,next_x INTEGER NOT NULL DEFAULT 0,
              next_y INTEGER NOT NULL DEFAULT 0,eta INTEGER NOT NULL DEFAULT 0,
              PRIMARY KEY(campaign_id,account,request_id),FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            """).ExecuteNonQuery();
    }
    MoveReply? FindMove(string id,string account,MoveRequest r)
    {
        using var c=Open();using var q=Cmd(c,null,"SELECT payload,result,generation,next_x,next_y,eta FROM coop_group_move WHERE campaign_id=$id AND account=$a AND request_id=$r",
            ("$id",id),("$a",account),("$r",r.RequestId!));
        using var x=q.ExecuteReader();if(!x.Read())return null;
        return x.GetString(0)!=JsonSerializer.Serialize(r,Json)?new(r.RequestId,"conflict",x.GetInt64(2)):
            new(r.RequestId,x.GetString(1),x.GetInt64(2),x.GetInt32(3),x.GetInt32(4),checked((uint)x.GetInt64(5)));
    }
    string BeginMove(string id,string account,MoveRequest r)
    {
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        var hash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",
            ("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteScalar() as string;
        if(hash==null)return "busy";
        var w=ReadWallet(c,tx,id);CheckWalletCheckpoint(w,r.Generation,hash);
        var player=ReadWalletAccounts(c,tx,id,w).SingleOrDefault(x=>x.Account==account);if(player==null||!player.Active)return "forbidden";
        if((long)Cmd(c,tx,"SELECT count(*) FROM coop_group_move WHERE campaign_id=$id",("$id",id)).ExecuteScalar()!>=4096)return "limit";
        if(Cmd(c,tx,"UPDATE session_runtime SET dirty=1 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",
            ("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        Cmd(c,tx,"INSERT INTO coop_group_move(campaign_id,account,request_id,payload,result,generation) VALUES($id,$a,$r,$p,'pending',$g)",
            ("$id",id),("$a",account),("$r",r.RequestId!),("$p",JsonSerializer.Serialize(r,Json)),("$g",r.Generation)).ExecuteNonQuery();
        tx.Commit();return "pending";
    }
    long FinishMove(string id,PendingMove p,long generation,string result,uint world,int nx,int ny,uint eta,byte[]? checkpoint,CoopFinanceReceipt? receipt,CreditSnapshot? credit,LifeCheckpoint? life)
    {
        var r=p.Request;using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        long next=generation;
        if(generation!=r.Generation)throw new InvalidDataException();
        if(result=="applied"){
            if(checkpoint==null||receipt==null||life==null||checkpoint.Length is <=0 or >16777216||receipt.Entries.Length!=0||
               nx is <1 or >16||ny is <1 or >16||eta<=world/60)throw new InvalidDataException("Invalid group route checkpoint.");
            var actor=life.Frame.Members.SingleOrDefault(x=>x.Profile==r.Actor);
            if(actor==null||actor.Slot!=p.Slot||actor.Group!=r.Group||actor.State!="active"||!actor.Between||actor.DestX!=r.X||actor.DestY!=r.Y||actor.NextX!=nx||actor.NextY!=ny||actor.Eta!=eta||
               life.Frame.Members.Where(x=>x.Group==r.Group&&x.State=="active").Any(x=>x.Slot!=p.Slot||!x.Between||x.DestX!=r.X||x.DestY!=r.Y||x.NextX!=nx||x.NextY!=ny||x.Eta!=eta))
                throw new InvalidDataException("Group route diverged from ownership.");
            var digest=Convert.ToHexStringLower(SHA256.HashData(checkpoint));
            CommitEconomy(c,tx,id,generation,digest,receipt,life);
            CommitCredit(c,tx,id,generation,digest,credit);
            CommitLifecycle(c,tx,id,generation,digest,receipt,life);
            next=checked(generation+1);
            if(Cmd(c,tx,"UPDATE session_runtime SET generation=$g,world=$w,hash=$h,checkpoint=$bytes,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$old AND dirty=1",
                ("$g",next),("$w",(long)world),("$h",digest),("$bytes",checkpoint),("$id",id),("$e",r.Epoch),("$old",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }else{
            if(checkpoint!=null||receipt!=null||credit!=null||life!=null||nx!=0||ny!=0||eta!=0)throw new InvalidDataException();
            if(Cmd(c,tx,"UPDATE session_runtime SET dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",
                ("$id",id),("$e",r.Epoch),("$g",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }
        if(Cmd(c,tx,"UPDATE coop_group_move SET result=$v,generation=$g,next_x=$x,next_y=$y,eta=$eta WHERE campaign_id=$id AND account=$a AND request_id=$r AND result='pending'",
            ("$v",result),("$g",next),("$x",nx),("$y",ny),("$eta",(long)eta),("$id",id),("$a",p.Account),("$r",r.RequestId!)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        tx.Commit();return next;
    }
    sealed partial class SessionWorker
    {
        bool moveTracking;long nativeMoveSeq;PendingMove? pendingMove;
        public MoveReply? MoveStatus(string account,MoveRequest r){lock(gate)return owner.FindMove(id,account,r);}
        public MoveReply SubmitMove(string account,MoveRequest r)
        {
            lock(gate){
                if(!ValidMove(r)||!moveTracking)return new(r.RequestId,"invalid",generation);
                var existing=owner.FindMove(id,account,r);if(existing!=null)return existing;
                Prune();int slot=profiles.Single(p=>p.Account==account).Slot;
                string? rejected=r.Epoch!=epoch?"stale-epoch":r.Generation!=generation?"stale-view":!IsActive(account)?"forbidden":!AllActivePresent?"absent":
                    pendingCommand!=null||pendingHire!=null||pendingContract!=null||pendingCommon!=null||pendingCredit!=null||pendingMove!=null||pendingTrade!=null||pendingSquad!=null||pendingSector!=null||
                    dirty||granted||failed||finished||!state.Paused||state.Phase!="paused"?"busy":
                    currentRoster==null||currentRoster.Save!=lastSave||currentRoster.Revision!=r.RosterRev?"stale-view":null;
                if(rejected!=null)return new(r.RequestId,rejected,generation);
                var a=currentRoster!.Members.SingleOrDefault(x=>x.Profile==r.Actor);
                if(a==null||a.Slot!=slot||a.Group!=r.Group)return new(r.RequestId,"forbidden",generation);
                if(a.State!="active"||a.Between||a.Assignment is <0 or >=20||a.Z!=0||(a.X==r.X&&a.Y==r.Y)||
                   currentRoster.Members.Any(x=>x.Group==r.Group&&x.State=="active"&&(x.Slot!=slot||x.Between||x.Assignment!=a.Assignment)))
                    return new(r.RequestId,"unavailable",generation);
                var begin=owner.BeginMove(id,account,r);
                if(begin!="pending")return new(r.RequestId,begin,generation);
                dirty=true;pendingMove=new(account,r,slot,++nativeMoveSeq,clock.ElapsedMilliseconds,false);
                return new(r.RequestId,"pending",generation);
            }
        }
        void DispatchMove(string ipc)
        {
            if(pendingMove is not { } p)return;
            if(clock.ElapsedMilliseconds-p.Started>10000)throw new IOException("Group move timed out.");
            if(p.Sent)return;
            var r=p.Request;var temp=Path.Combine(ipc,"move.new");
            File.WriteAllText(temp,FormattableString.Invariant($"{p.Seq} {p.Slot} {r.Actor} {r.RosterRev} {r.Group} {r.X} {r.Y}\n"));
            File.Move(temp,Path.Combine(ipc,"move"),true);pendingMove=p with{Sent=true};
        }
        bool ReadMoveResult(string ipc,long save)
        {
            var p=pendingMove!;var file=new FileInfo(Path.Combine(ipc,"move-result"));if(!file.Exists)return false;
            if(file.LinkTarget!=null||file.Length is <=0 or >128)throw new InvalidDataException();
            var parts=File.ReadAllText(file.FullName).Trim().Split(' ');
            if(parts.Length!=6||!long.TryParse(parts[0],NumberStyles.None,CultureInfo.InvariantCulture,out var seq)||
               !long.TryParse(parts[2],NumberStyles.None,CultureInfo.InvariantCulture,out var n)||
               !int.TryParse(parts[3],NumberStyles.None,CultureInfo.InvariantCulture,out var nx)||
               !int.TryParse(parts[4],NumberStyles.None,CultureInfo.InvariantCulture,out var ny)||
               !uint.TryParse(parts[5],NumberStyles.None,CultureInfo.InvariantCulture,out var eta))throw new InvalidDataException();
            if(seq<p.Seq)return false;
            if(seq!=p.Seq||parts[1] is not ("applied" or "unavailable" or "rejected" or "forbidden" or "stale-view")||
               n!=lastSave+(parts[1]=="applied"?1:0))throw new InvalidDataException();
            if(save<n)return false;
            if(save!=n)throw new InvalidDataException();
            byte[]? bytes=null;uint world=0;
            if(parts[1]=="applied"){
                var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.sav"));
                if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >16777216)throw new InvalidDataException();
                bytes=File.ReadAllBytes(f.FullName);
                var meta=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.world"));
                if(!meta.Exists||meta.LinkTarget!=null||meta.Length>32||!uint.TryParse(File.ReadAllText(meta.FullName).Trim(),out world))throw new InvalidDataException();
            }
            generation=owner.FinishMove(id,p,generation,parts[1],world,nx,ny,eta,bytes,bytes is null?null:ReadFinanceReceipt(ipc,n),bytes is null?null:ReadCreditSnapshot(ipc,n),bytes is null?null:ReadLifecycle(ipc,n));
            RefreshActiveAccounts();dirty=false;lastSave=n;pendingMove=null;return true;
        }
    }
}
