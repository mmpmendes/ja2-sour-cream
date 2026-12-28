using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

sealed partial class CoopLobby
{
    bool squadEnabled;
    sealed record SquadRequest(long Epoch,string? RequestId,long Generation,long RosterRev,int Actor,int Group,string? Action,int Target);
    sealed record SquadReply(string? RequestId,string Result,long Generation,int Assignment=-1,int Group=0);
    sealed record PendingSquad(string Account,SquadRequest Request,int Slot,RosterFrame Roster,InventoryFrame Inventory,long Seq,long Started,bool Sent);
    static bool TrainingRequest(string? action)=>action is "train-self" or "train-teach" or "train-learn";
    static bool ValidSquad(SquadRequest r)=>ValidId(r.RequestId)&&r.RequestId==r.RequestId!.ToLowerInvariant()&&r.Epoch>0&&r.Generation>=0&&r.RosterRev>0&&
        r.Actor is >=0 and <200&&r.Group is >0 and <256&&((r.Action is "split" or "doctor" or "patient" or "repair")&&r.Target==-1||TrainingRequest(r.Action)&&r.Target is >=0 and <=8||r.Action=="join"&&r.Target is >=0 and <200&&r.Target!=r.Actor);
    static bool StationarySquad(RosterMember? m)=>m is {State:"active",Life:>=15,Between:false,Z:0,Assignment:>=0 and <20,Group:>0,DestX:0,DestY:0};
    static bool StationaryService(RosterMember? m)=>m is {State:"active",Life:>=15,Between:false,Z:0,Assignment:21 or 22 or 25 or 26 or 28 or 29,Group:>0,DestX:0,DestY:0};
    static bool ServiceCandidate(RosterMember? m,bool patient)=>m is {State:"active",Life:>0,Between:false,Z:0,Assignment:>=0 and <20,Group:>0,DestX:0,DestY:0}&&(patient||m.Life>=15);
    static bool SameSquadInventory(PendingSquad p,InventoryFrame inventory)
    {
        if(p.Request.Action is not ("doctor" or "repair"))return p.Inventory.Entries.SequenceEqual(inventory.Entries);
        // Original doctor/repair assignment can move a medical/tool kit into the hand.
        // Match every complete object and amount, ignoring only own actor slots.
        var actor=p.Request.Actor;
        if(!p.Inventory.Entries.Where(x=>x.Profile!=actor).SequenceEqual(inventory.Entries.Where(x=>x.Profile!=actor)))return false;
        static IEnumerable<InventoryEntry> Objects(IEnumerable<InventoryEntry> data,int actor)=>data.Where(x=>x.Profile==actor)
            .Select(x=>x with{Slot=0}).OrderBy(x=>x.Item).ThenBy(x=>x.Count).ThenBy(x=>x.Condition).ThenBy(x=>x.Fingerprint,StringComparer.Ordinal).ThenBy(x=>x.Money);
        return Objects(p.Inventory.Entries,actor).SequenceEqual(Objects(inventory.Entries,actor));
    }

    void CreateSquadLedger(SqliteConnection c)=>Cmd(c,null,"""
        CREATE TABLE IF NOT EXISTS coop_squad_intent(
          campaign_id TEXT NOT NULL REFERENCES coop_wallet(campaign_id),account TEXT NOT NULL,request_id TEXT NOT NULL,
          payload TEXT NOT NULL,result TEXT NOT NULL,generation INTEGER NOT NULL,assignment INTEGER NOT NULL DEFAULT -1,
          target_group INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(campaign_id,account,request_id),
          FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
        """).ExecuteNonQuery();
    SquadReply? FindSquad(string id,string account,SquadRequest r)
    {
        using var c=Open();using var q=Cmd(c,null,"SELECT payload,result,generation,assignment,target_group FROM coop_squad_intent WHERE campaign_id=$id AND account=$a AND request_id=$r",("$id",id),("$a",account),("$r",r.RequestId!));
        using var x=q.ExecuteReader();if(!x.Read())return null;
        return x.GetString(0)!=JsonSerializer.Serialize(r,Json)?new(r.RequestId,"conflict",x.GetInt64(2)):new(r.RequestId,x.GetString(1),x.GetInt64(2),x.GetInt32(3),x.GetInt32(4));
    }
    string BeginSquad(string id,string account,SquadRequest r)
    {
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        var hash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteScalar() as string;
        if(hash==null)return "busy";
        var w=ReadWallet(c,tx,id);CheckWalletCheckpoint(w,r.Generation,hash);
        var player=ReadWalletAccounts(c,tx,id,w).SingleOrDefault(x=>x.Account==account);if(player==null||!player.Active)return "forbidden";
        if((long)Cmd(c,tx,"SELECT count(*) FROM coop_squad_intent WHERE campaign_id=$id",("$id",id)).ExecuteScalar()!>=4096)return "limit";
        if(Cmd(c,tx,"UPDATE session_runtime SET dirty=1 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        Cmd(c,tx,"INSERT INTO coop_squad_intent(campaign_id,account,request_id,payload,result,generation) VALUES($id,$a,$r,$p,'pending',$g)",("$id",id),("$a",account),("$r",r.RequestId!),("$p",JsonSerializer.Serialize(r,Json)),("$g",r.Generation)).ExecuteNonQuery();
        tx.Commit();return "pending";
    }
    long FinishSquad(string id,PendingSquad p,long generation,string result,uint world,int assignment,int group,byte[]? checkpoint,CoopFinanceReceipt? receipt,CreditSnapshot? credit,LifeCheckpoint? life,InventoryFrame? inventory)
    {
        var r=p.Request;using var c=Open();using var tx=c.BeginTransaction(deferred:false);long next=generation;
        if(generation!=r.Generation)throw new InvalidDataException();
        if(result=="applied"){
            if(checkpoint==null||receipt==null||life==null||inventory==null||checkpoint.Length is <=0 or >16777216||receipt.Entries.Length!=0||life.Departures.Length!=0||life.Arrivals.Length!=0||
               (r.Action=="doctor"?assignment!=21:r.Action=="patient"?assignment!=22:r.Action=="repair"?assignment!=25:r.Action=="train-self"?assignment!=26:r.Action=="train-teach"?assignment!=28:r.Action=="train-learn"?assignment!=29:assignment is <0 or >=20)||group is <=0 or >=256||group==r.Group||!SameSquadInventory(p,inventory))throw new InvalidDataException("Squad checkpoint divergence.");
            var actor=p.Roster.Members.Single(x=>x.Profile==r.Actor);
            var actual=life.Frame.Members.Single(x=>x.Profile==r.Actor);
            var expected=p.Roster.Members.Select(x=>x.Profile==r.Actor?x with{Assignment=assignment,Group=group,TrainingStat=TrainingRequest(r.Action)?r.Target:null,TrainingGain=TrainingRequest(r.Action)?actual.TrainingGain:null}:x).ToArray();
            if(!expected.SequenceEqual(life.Frame.Members)||actor.Slot!=p.Slot||actor.Group!=r.Group||
               (r.Action=="split"?p.Roster.Members.Any(x=>x.State=="active"&&(x.Group==group||x.Assignment==assignment)):
                  r.Action is "doctor" or "patient" or "repair" or "train-self" or "train-teach" or "train-learn"?p.Roster.Members.Any(x=>x.State=="active"&&x.Group==group):
                  !p.Roster.Members.Any(x=>x.Profile==r.Target&&x.Slot==p.Slot&&x.Group==group&&x.Assignment==assignment)))
                throw new InvalidDataException("Squad ownership divergence.");
            var digest=Convert.ToHexStringLower(SHA256.HashData(checkpoint));
            CommitEconomy(c,tx,id,generation,digest,receipt,life);CommitCredit(c,tx,id,generation,digest,credit);CommitLifecycle(c,tx,id,generation,digest,receipt,life);next=checked(generation+1);
            if(Cmd(c,tx,"UPDATE session_runtime SET generation=$g,world=$w,hash=$h,checkpoint=$bytes,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$old AND dirty=1",("$g",next),("$w",(long)world),("$h",digest),("$bytes",checkpoint),("$id",id),("$e",r.Epoch),("$old",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }else{
            if(checkpoint!=null||receipt!=null||credit!=null||life!=null||inventory!=null||assignment!=-1||group!=0)throw new InvalidDataException();
            if(Cmd(c,tx,"UPDATE session_runtime SET dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",("$id",id),("$e",r.Epoch),("$g",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }
        if(Cmd(c,tx,"UPDATE coop_squad_intent SET result=$v,generation=$g,assignment=$s,target_group=$t WHERE campaign_id=$id AND account=$a AND request_id=$r AND result='pending'",("$v",result),("$g",next),("$s",assignment),("$t",group),("$id",id),("$a",p.Account),("$r",r.RequestId!)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        tx.Commit();return next;
    }
    sealed partial class SessionWorker
    {
        bool squadTracking;long nativeSquadSeq;PendingSquad? pendingSquad;
        public SquadReply? SquadStatus(string account,SquadRequest r){lock(gate)return owner.FindSquad(id,account,r);}
        public SquadReply SubmitSquad(string account,SquadRequest r)
        {
            lock(gate){
                if(!ValidSquad(r)||!squadTracking)return new(r.RequestId,"invalid",generation);
                var existing=owner.FindSquad(id,account,r);if(existing!=null)return existing;
                Prune();int slot=profiles.Single(p=>p.Account==account).Slot;
                string? rejected=r.Epoch!=epoch?"stale-epoch":r.Generation!=generation?"stale-view":!IsActive(account)?"forbidden":!AllActivePresent?"absent":
                    pendingCommand!=null||pendingHire!=null||pendingContract!=null||pendingCommon!=null||pendingCredit!=null||pendingMove!=null||pendingTrade!=null||pendingSquad!=null||pendingSector!=null||
                    dirty||granted||failed||finished||!state.Paused||state.Phase!="paused"?"busy":
                    currentRoster==null||currentRoster.Save!=lastSave||currentRoster.Revision!=r.RosterRev||currentInventory==null||currentInventory.Save!=lastSave||currentInventory.RosterRev!=r.RosterRev?"stale-view":null;
                if(rejected!=null)return new(r.RequestId,rejected,generation);
                var a=currentRoster!.Members.SingleOrDefault(x=>x.Profile==r.Actor);
                var b=currentRoster.Members.SingleOrDefault(x=>x.Profile==r.Target);
                if(a==null||a.Slot!=slot||a.Group!=r.Group||(r.Action=="join"&&(b==null||b.Slot!=slot)))return new(r.RequestId,"forbidden",generation);
                if(r.Action is "doctor" or "patient" or "repair" or "train-self" or "train-teach" or "train-learn"){
                    if(!ServiceCandidate(a,r.Action=="patient"))return new(r.RequestId,"unavailable",generation);
                }else if((!StationarySquad(a)&&!StationaryService(a))||(r.Action=="split"?!StationaryService(a)&&currentRoster.Members.Count(x=>x.State=="active"&&x.Group==a.Group)<2:!StationarySquad(b)||b!.Group==a.Group||b.X!=a.X||b.Y!=a.Y))return new(r.RequestId,"unavailable",generation);
                var begin=owner.BeginSquad(id,account,r);if(begin!="pending")return new(r.RequestId,begin,generation);
                dirty=true;pendingSquad=new(account,r,slot,currentRoster,currentInventory!,++nativeSquadSeq,clock.ElapsedMilliseconds,false);return new(r.RequestId,"pending",generation);
            }
        }
        void DispatchSquad(string ipc)
        {
            if(pendingSquad is not { } p)return;
            if(clock.ElapsedMilliseconds-p.Started>10000)throw new IOException("Squad assignment timed out.");
            if(p.Sent)return;
            var r=p.Request;var temp=Path.Combine(ipc,"squad.new");
            File.WriteAllText(temp,FormattableString.Invariant($"{p.Seq} {p.Slot} {r.Actor} {r.Group} {r.RosterRev} {r.Action} {r.Target}\n"));
            File.Move(temp,Path.Combine(ipc,"squad"),true);pendingSquad=p with{Sent=true};
        }
        bool ReadSquadResult(string ipc,long save)
        {
            var p=pendingSquad!;var file=new FileInfo(Path.Combine(ipc,"squad-result"));if(!file.Exists)return false;
            if(file.LinkTarget!=null||file.Length is <=0 or >128)throw new InvalidDataException();
            var parts=File.ReadAllText(file.FullName).Trim().Split(' ');
            if(parts.Length!=5||!long.TryParse(parts[0],NumberStyles.None,CultureInfo.InvariantCulture,out var seq)||!long.TryParse(parts[2],NumberStyles.None,CultureInfo.InvariantCulture,out var n)||
               !int.TryParse(parts[3],NumberStyles.AllowLeadingSign,CultureInfo.InvariantCulture,out var assignment)||!int.TryParse(parts[4],NumberStyles.None,CultureInfo.InvariantCulture,out var group))throw new InvalidDataException();
            if(seq<p.Seq)return false;
            if(seq!=p.Seq||parts[1] is not ("applied" or "unavailable" or "rejected" or "forbidden" or "stale-view")||n!=lastSave+(parts[1]=="applied"?1:0))throw new InvalidDataException();
            if(save<n)return false;if(save!=n)throw new InvalidDataException();
            byte[]? bytes=null;uint world=0;InventoryFrame? inv=null;LifeCheckpoint? life=null;
            if(parts[1]=="applied"){
                var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.sav"));if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >16777216)throw new InvalidDataException();
                bytes=File.ReadAllBytes(f.FullName);var meta=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.world"));
                if(!meta.Exists||meta.LinkTarget!=null||meta.Length>32||!uint.TryParse(File.ReadAllText(meta.FullName).Trim(),out world))throw new InvalidDataException();
                life=ReadLifecycle(ipc,n);inv=ReadInventoryCheckpoint(ipc,n,life!.Frame);
            }
            generation=owner.FinishSquad(id,p,generation,parts[1],world,assignment,group,bytes,bytes is null?null:ReadFinanceReceipt(ipc,n),bytes is null?null:ReadCreditSnapshot(ipc,n),life,inv);
            RefreshActiveAccounts();dirty=false;lastSave=n;pendingSquad=null;return true;
        }
    }
}
