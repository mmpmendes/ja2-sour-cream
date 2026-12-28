using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

sealed partial class CoopLobby
{
    bool sectorEntryEnabled;
    sealed record SectorRequest(long Epoch,string? RequestId,long Generation,long RosterRev,int Actor,string? Action);
    sealed record SectorReply(string? RequestId,string Result,long Generation);
    sealed record PendingSector(string Account,SectorRequest Request,int Slot,RosterFrame Roster,InventoryFrame Inventory,long Seq,long Started,bool Sent);
    static bool ValidSector(SectorRequest r)=>ValidId(r.RequestId)&&r.RequestId==r.RequestId!.ToLowerInvariant()&&r.Epoch>0&&r.Generation>=0&&r.RosterRev>0&&r.Actor is >=0 and <200&&r.Action is "enter" or "leave";
    void CreateSectorLedger(SqliteConnection c)=>Cmd(c,null,"""
        CREATE TABLE IF NOT EXISTS coop_sector_visit(
          campaign_id TEXT NOT NULL REFERENCES coop_wallet(campaign_id),account TEXT NOT NULL,request_id TEXT NOT NULL,
          payload TEXT NOT NULL,result TEXT NOT NULL,generation INTEGER NOT NULL,PRIMARY KEY(campaign_id,account,request_id),
          FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
        """).ExecuteNonQuery();
    SectorReply? FindSector(string id,string account,SectorRequest r)
    {
        using var c=Open();using var q=Cmd(c,null,"SELECT payload,result,generation FROM coop_sector_visit WHERE campaign_id=$id AND account=$a AND request_id=$r",("$id",id),("$a",account),("$r",r.RequestId!));
        using var x=q.ExecuteReader();if(!x.Read())return null;
        return new(r.RequestId,x.GetString(0)==JsonSerializer.Serialize(r,Json)?x.GetString(1):"conflict",x.GetInt64(2));
    }
    string BeginSector(string id,string account,SectorRequest r)
    {
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        var hash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteScalar() as string;
        if(hash==null)return "busy";
        var w=ReadWallet(c,tx,id);CheckWalletCheckpoint(w,r.Generation,hash);
        var player=ReadWalletAccounts(c,tx,id,w).SingleOrDefault(x=>x.Account==account);if(player==null||!player.Active)return "forbidden";
        if((long)Cmd(c,tx,"SELECT count(*) FROM coop_sector_visit WHERE campaign_id=$id",("$id",id)).ExecuteScalar()!>=4096)return "limit";
        if(Cmd(c,tx,"UPDATE session_runtime SET dirty=1 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        Cmd(c,tx,"INSERT INTO coop_sector_visit VALUES($id,$a,$r,$p,'pending',$g)",("$id",id),("$a",account),("$r",r.RequestId!),("$p",JsonSerializer.Serialize(r,Json)),("$g",r.Generation)).ExecuteNonQuery();
        tx.Commit();return "pending";
    }
    long FinishSector(string id,PendingSector p,long generation,string result,uint world,byte[]? checkpoint,CoopFinanceReceipt? receipt,CreditSnapshot? credit,LifeCheckpoint? life,InventoryFrame? inventory)
    {
        var r=p.Request;using var c=Open();using var tx=c.BeginTransaction(deferred:false);long next=generation;
        if(generation!=r.Generation)throw new InvalidDataException();
        if(result=="applied"){
            if(checkpoint==null||receipt==null||life==null||inventory==null||checkpoint.Length is <=0 or >16777216||receipt.Entries.Length!=0||life.Departures.Length!=0||life.Arrivals.Length!=0||
               !p.Roster.Members.SequenceEqual(life.Frame.Members)||!p.Inventory.Entries.SequenceEqual(inventory.Entries))throw new InvalidDataException("Sector transition changed roster or private state.");
            var digest=Convert.ToHexStringLower(SHA256.HashData(checkpoint));CommitEconomy(c,tx,id,generation,digest,receipt,life);CommitCredit(c,tx,id,generation,digest,credit);CommitLifecycle(c,tx,id,generation,digest,receipt,life);next=checked(generation+1);
            if(Cmd(c,tx,"UPDATE session_runtime SET generation=$g,world=$w,hash=$h,checkpoint=$bytes,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$old AND dirty=1",("$g",next),("$w",(long)world),("$h",digest),("$bytes",checkpoint),("$id",id),("$e",r.Epoch),("$old",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }else{
            if(checkpoint!=null||receipt!=null||credit!=null||life!=null||inventory!=null)throw new InvalidDataException();
            if(Cmd(c,tx,"UPDATE session_runtime SET dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",("$id",id),("$e",r.Epoch),("$g",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }
        if(Cmd(c,tx,"UPDATE coop_sector_visit SET result=$v,generation=$g WHERE campaign_id=$id AND account=$a AND request_id=$r AND result='pending'",("$v",result),("$g",next),("$id",id),("$a",p.Account),("$r",r.RequestId!)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        tx.Commit();return next;
    }
    sealed partial class SessionWorker
    {
        bool sectorEntryTracking;long nativeSectorSeq;PendingSector? pendingSector;
        public SectorReply? SectorStatus(string account,SectorRequest r){lock(gate)return owner.FindSector(id,account,r);}
        public SectorReply SubmitSector(string account,SectorRequest r)
        {
            lock(gate){
                if(!ValidSector(r)||!sectorEntryTracking)return new(r.RequestId,"invalid",generation);
                var existing=owner.FindSector(id,account,r);if(existing!=null)return existing;
                Prune();int slot=profiles.Single(p=>p.Account==account).Slot;
                string? rejected=r.Epoch!=epoch?"stale-epoch":r.Generation!=generation?"stale-view":!IsActive(account)?"forbidden":!AllActivePresent?"absent":
                    pendingCommand!=null||pendingHire!=null||pendingContract!=null||pendingCommon!=null||pendingCredit!=null||pendingMove!=null||pendingTrade!=null||pendingSquad!=null||pendingSector!=null||
                    dirty||granted||failed||finished||!state.Paused||state.Phase!="paused"?"busy":
                    currentRoster==null||currentRoster.Save!=lastSave||currentRoster.Revision!=r.RosterRev||currentInventory==null||currentInventory.Save!=lastSave||currentInventory.RosterRev!=r.RosterRev?"stale-view":null;
                if(rejected!=null)return new(r.RequestId,rejected,generation);
                var a=currentRoster!.Members.SingleOrDefault(x=>x.Profile==r.Actor);
                if(a==null||a.Slot!=slot)return new(r.RequestId,"forbidden",generation);
                if(!(StationarySquad(a)||undergroundTracking&&a is {State:"active",Life:>=15,Between:false,Z:>=1 and <=3,Assignment:>=0 and <20,Group:>0,DestX:0,DestY:0})||(r.Action=="enter"?state.Scene!=1:state.Scene!=2||!tacticalViews.TryGetValue(account,out var view)||view.Save!=lastSave||view.Sector==null||view.Privates==null||!view.Privates.Any(p=>p.Profile==r.Actor)))return new(r.RequestId,"unavailable",generation);
                var begin=owner.BeginSector(id,account,r);if(begin!="pending")return new(r.RequestId,begin,generation);
                dirty=true;pendingSector=new(account,r,slot,currentRoster,currentInventory!,++nativeSectorSeq,clock.ElapsedMilliseconds,false);return new(r.RequestId,"pending",generation);
            }
        }
        void DispatchSector(string ipc)
        {
            if(pendingSector is not { } p)return;
            if(clock.ElapsedMilliseconds-p.Started>30000)throw new IOException("Sector transition timed out.");
            if(p.Sent)return;
            var r=p.Request;var temp=Path.Combine(ipc,"sector.new");
            File.WriteAllText(temp,FormattableString.Invariant($"{p.Seq} {p.Slot} {r.Actor} {r.RosterRev} {r.Action}\n"));
            File.Move(temp,Path.Combine(ipc,"sector"),true);pendingSector=p with{Sent=true};
        }
        bool ReadSectorResult(string ipc,long save,int scene)
        {
            var p=pendingSector!;var file=new FileInfo(Path.Combine(ipc,"sector-result"));if(!file.Exists)return false;
            if(file.LinkTarget!=null||file.Length is <=0 or >128)throw new InvalidDataException();
            var parts=File.ReadAllText(file.FullName).Trim().Split(' ');
            if(parts.Length!=3||!long.TryParse(parts[0],NumberStyles.None,CultureInfo.InvariantCulture,out var seq)||!long.TryParse(parts[2],NumberStyles.None,CultureInfo.InvariantCulture,out var n))throw new InvalidDataException();
            if(seq<p.Seq)return false;
            if(seq!=p.Seq||parts[1] is not ("applied" or "rejected")||n!=lastSave+(parts[1]=="applied"?1:0))throw new InvalidDataException();
            if(save<n)return false;if(save!=n)throw new InvalidDataException();
            byte[]? bytes=null;uint world=0;InventoryFrame? inv=null;LifeCheckpoint? life=null;
            if(parts[1]=="applied"){
                if(scene!=(p.Request.Action=="enter"?2:1))throw new InvalidDataException("Unexpected original scene.");
                var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.sav"));if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >16777216)throw new InvalidDataException();
                bytes=File.ReadAllBytes(f.FullName);var meta=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.world"));
                if(!meta.Exists||meta.LinkTarget!=null||meta.Length>32||!uint.TryParse(File.ReadAllText(meta.FullName).Trim(),out world))throw new InvalidDataException();
                life=ReadLifecycle(ipc,n);inv=ReadInventoryCheckpoint(ipc,n,life!.Frame);
            }
            generation=owner.FinishSector(id,p,generation,parts[1],world,bytes,bytes is null?null:ReadFinanceReceipt(ipc,n),bytes is null?null:ReadCreditSnapshot(ipc,n),life,inv);
            RefreshActiveAccounts();dirty=false;lastSave=n;pendingSector=null;return true;
        }
    }
}
