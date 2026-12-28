using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

// M2: one complete original equipment object, consensual strategic exchange.
// The authoritative native worker alone changes pockets. Offer metadata does
// not change the original checkpoint, and acceptance is a durable intent.
sealed partial class CoopLobby
{
    bool tradeEnabled;
    sealed record TradeRequest(long Epoch,string? RequestId,long Generation,string? Action,long InventoryRev,
        int Actor,int Pocket,int TargetSlot,string? Fingerprint,string? OfferId);
    sealed record TradeReply(string? RequestId,string Result,long Generation);
    sealed record TradeOffer(string Id,string Owner,string Recipient,InventoryEntry Item,string Status,long Generation);
    sealed record PendingTrade(string Account,TradeRequest Request,TradeOffer Offer,InventoryFrame Before,RosterFrame Roster,int ToSlot,long Seq,long Started,bool Sent);
    static bool TradeId(string? value)=>ValidId(value)&&value==value!.ToLowerInvariant();
    static bool TradeToken(string? value)=>value?.Length==16&&value!="0000000000000000"&&value.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f');
    static bool ValidTrade(TradeRequest r)=>TradeId(r.RequestId)&&r.Epoch>0&&r.Generation>=0&&r.Action switch{
        "offer"=>r.InventoryRev>0&&r.Actor is >=0 and <200&&r.Pocket is >=7 and <=18&&r.TargetSlot is >=1 and <=2&&TradeToken(r.Fingerprint)&&r.OfferId==null,
        "accept"=>r.InventoryRev>0&&r.Actor is >=0 and <200&&r.Pocket is >=7 and <=18&&r.TargetSlot==0&&r.Fingerprint==null&&TradeId(r.OfferId),
        "cancel"=>r.InventoryRev==0&&r.Actor==0&&r.Pocket==0&&r.TargetSlot==0&&r.Fingerprint==null&&TradeId(r.OfferId),
        _=>false};
    static bool TradeMember(RosterMember? a)=>a is { State:"active", Life:>=15, Between:false, Z:0, Assignment:>=0 and <20, X:>=1 and <=16,Y:>=1 and <=16 };
    static bool SameTradeSector(RosterMember? a,RosterMember? b)=>TradeMember(a)&&TradeMember(b)&&a!.X==b!.X&&a.Y==b.Y;
    void CreateTradeLedger(SqliteConnection c)
    {
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS coop_item_offer(
              campaign_id TEXT NOT NULL REFERENCES coop_wallet(campaign_id),offer_id TEXT NOT NULL, owner TEXT NOT NULL,recipient TEXT NOT NULL,
              item TEXT NOT NULL,status TEXT NOT NULL,generation INTEGER NOT NULL,PRIMARY KEY(campaign_id,offer_id),
              FOREIGN KEY(campaign_id,owner) REFERENCES coop_wallet_account(campaign_id,account),
              FOREIGN KEY(campaign_id,recipient) REFERENCES coop_wallet_account(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_item_intent(
              campaign_id TEXT NOT NULL REFERENCES coop_wallet(campaign_id),account TEXT NOT NULL,request_id TEXT NOT NULL,
              payload TEXT NOT NULL,result TEXT NOT NULL,generation INTEGER NOT NULL,PRIMARY KEY(campaign_id,account,request_id),
              FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            """).ExecuteNonQuery();
    }
    static TradeOffer? ReadTradeOffer(SqliteConnection c,SqliteTransaction? tx,string id,string oid)
    {
        using var q=Cmd(c,tx,"SELECT owner,recipient,item,status,generation FROM coop_item_offer WHERE campaign_id=$id AND offer_id=$o",("$id",id),("$o",oid));
        using var r=q.ExecuteReader();if(!r.Read())return null;
        return new(oid,r.GetString(0),r.GetString(1),JsonSerializer.Deserialize<InventoryEntry>(r.GetString(2),Json)??throw new InvalidDataException(),r.GetString(3),r.GetInt64(4));
    }
    object[] TradeOffers(string id,string account)
    {
        using var c=Open();using var q=Cmd(c,null,"SELECT offer_id,owner,item FROM coop_item_offer WHERE campaign_id=$id AND status='pending' AND (owner=$a OR recipient=$a) ORDER BY generation,offer_id",("$id",id),("$a",account));
        using var r=q.ExecuteReader();List<object> results=[];
        while(r.Read()){
            var item=JsonSerializer.Deserialize<InventoryEntry>(r.GetString(2),Json)??throw new InvalidDataException();
            results.Add(new{id=r.GetString(0),outgoing=r.GetString(1)==account,sourceSlot=item.Owner,item.Item,item.Count,item.Condition});
        }
        return results.ToArray();
    }
    static TradeReply? FindTrade(SqliteConnection c,SqliteTransaction? tx,string id,string account,TradeRequest r)
    {
        using var q=Cmd(c,tx,"SELECT payload,result,generation FROM coop_item_intent WHERE campaign_id=$id AND account=$a AND request_id=$r",("$id",id),("$a",account),("$r",r.RequestId!));
        using var x=q.ExecuteReader();if(!x.Read())return null;
        return new(r.RequestId,x.GetString(0)==JsonSerializer.Serialize(r,Json)?x.GetString(1):"conflict",x.GetInt64(2));
    }
    TradeReply? ReadTrade(string id,string account,TradeRequest r){using var c=Open();return FindTrade(c,null,id,account,r);}
    static void RecordTrade(SqliteConnection c,SqliteTransaction tx,string id,string account,TradeRequest r,string result,long generation)
    {
        Cmd(c,tx,"INSERT INTO coop_item_intent VALUES($id,$a,$r,$p,$v,$g)",("$id",id),("$a",account),("$r",r.RequestId!),("$p",JsonSerializer.Serialize(r,Json)),("$v",result),("$g",generation)).ExecuteNonQuery();
    }
    static void TradeMetadata(SqliteConnection c,SqliteTransaction tx,string id,TradeRequest r,string hash,long next)
    {
        if(Cmd(c,tx,"UPDATE coop_wallet SET generation=$g WHERE campaign_id=$id AND generation=$old AND hash=$h",("$g",next),("$id",id),("$old",r.Generation),("$h",hash)).ExecuteNonQuery()!=1||
           Cmd(c,tx,"UPDATE session_runtime SET generation=$g WHERE campaign_id=$id AND epoch=$e AND generation=$old AND hash=$h AND dirty=0",("$g",next),("$id",id),("$e",r.Epoch),("$old",r.Generation),("$h",hash)).ExecuteNonQuery()!=1)throw new InvalidDataException();
    }
    (TradeReply Reply,TradeOffer? Offer,int ToSlot) BeginTrade(string id,string account,TradeRequest r,InventoryFrame? inventory,RosterFrame? roster)
    {
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        if(FindTrade(c,tx,id,account,r) is { } existing)return (existing,null,0);
        (TradeReply,TradeOffer?,int) Reject(string status)=>(new(r.RequestId,status,r.Generation),null,0);
        var hash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteScalar() as string;
        if(hash==null)return Reject("busy");
        var w=ReadWallet(c,tx,id);CheckWalletCheckpoint(w,r.Generation,hash);
        var wallets=ReadWalletAccounts(c,tx,id,w);
        var player=wallets.SingleOrDefault(x=>x.Account==account);if(player==null||!player.Active)return Reject("forbidden");
        if((long)Cmd(c,tx,"SELECT count(*) FROM coop_item_intent WHERE campaign_id=$id",("$id",id)).ExecuteScalar()!>=4096)return Reject("limit");
        TradeOffer? offer=r.OfferId==null?null:ReadTradeOffer(c,tx,id,r.OfferId);
        if(r.Action=="cancel"){
            if(offer==null||offer.Status!="pending"||(offer.Owner!=account&&offer.Recipient!=account))return Reject("forbidden");
            long next=checked(r.Generation+1);
            if(Cmd(c,tx,"UPDATE coop_item_offer SET status='cancelled' WHERE campaign_id=$id AND offer_id=$o AND status='pending'",("$id",id),("$o",offer.Id)).ExecuteNonQuery()!=1)throw new InvalidDataException();
            TradeMetadata(c,tx,id,r,hash,next);RecordTrade(c,tx,id,account,r,"cancelled",next);tx.Commit();
            return (new(r.RequestId,"cancelled",next),null,0);
        }
        if(inventory==null||roster==null||inventory.Revision!=r.InventoryRev||inventory.RosterRev!=roster.Revision||inventory.Save!=roster.Save)return Reject("stale-view");
        var item=inventory.Entries.SingleOrDefault(x=>x.Profile==r.Actor&&x.Slot==r.Pocket);
        var member=roster.Members.SingleOrDefault(x=>x.Profile==r.Actor);
        if(item==null||item.Owner!=player.Slot||member==null||member.Slot!=player.Slot)return Reject("forbidden");
        if(!TradeMember(member))return Reject("unavailable");
        if(r.Action=="offer"){
            var target=wallets.SingleOrDefault(x=>x.Slot==r.TargetSlot);
            if(target==null||!target.Active||target.Account==account)return Reject("forbidden");
            if(item.Item==0||item.Fingerprint!=r.Fingerprint)return Reject("stale-view");
            if(!roster.Members.Any(x=>x.Slot==target.Slot&&SameTradeSector(member,x)))return Reject("unavailable");
            // Only one pending proposal for an exact source pocket.
            using(var q=Cmd(c,tx,"SELECT item FROM coop_item_offer WHERE campaign_id=$id AND owner=$a AND status='pending'",("$id",id),("$a",account)))
            using(var rows=q.ExecuteReader())while(rows.Read()){
                var old=JsonSerializer.Deserialize<InventoryEntry>(rows.GetString(0),Json);
                if(old?.Profile==item.Profile&&old.Slot==item.Slot)return Reject("busy");
            }
            long next=checked(r.Generation+1);
            Cmd(c,tx,"INSERT INTO coop_item_offer VALUES($id,$o,$a,$b,$item,'pending',$g)",("$id",id),("$o",r.RequestId!),("$a",account),("$b",target.Account),("$item",JsonSerializer.Serialize(item,Json)),("$g",next)).ExecuteNonQuery();
            TradeMetadata(c,tx,id,r,hash,next);RecordTrade(c,tx,id,account,r,"offered",next);tx.Commit();
            return (new(r.RequestId,"offered",next),null,0);
        }
        if(offer==null||offer.Status!="pending"||offer.Recipient!=account||offer.Owner==account||!wallets.Any(x=>x.Account==offer.Owner&&x.Active&&x.Slot==offer.Item.Owner))return Reject("forbidden");
        if(item.Item!=0)return Reject("unavailable");
        var source=inventory.Entries.SingleOrDefault(x=>x.Profile==offer.Item.Profile&&x.Slot==offer.Item.Slot);
        if(source!=offer.Item)return Reject("stale-view");
        if(!SameTradeSector(member,roster.Members.SingleOrDefault(x=>x.Profile==source!.Profile)))return Reject("unavailable");
        if(Cmd(c,tx,"UPDATE session_runtime SET dirty=1 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteNonQuery()!=1)return Reject("busy");
        if(Cmd(c,tx,"UPDATE coop_item_offer SET status='executing' WHERE campaign_id=$id AND offer_id=$o AND status='pending'",("$id",id),("$o",offer.Id)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        RecordTrade(c,tx,id,account,r,"pending",r.Generation);tx.Commit();
        return (new(r.RequestId,"pending",r.Generation),offer,player.Slot);
    }
    long FinishTrade(string id,PendingTrade p,long generation,string result,uint world,byte[]? checkpoint,CoopFinanceReceipt? receipt,CreditSnapshot? credit,LifeCheckpoint? life,InventoryFrame? inventory)
    {
        var r=p.Request;using var c=Open();using var tx=c.BeginTransaction(deferred:false);long next=generation;
        if(generation!=r.Generation||ReadTradeOffer(c,tx,id,p.Offer.Id) is not { Status:"executing" } offer||offer.Owner!=p.Offer.Owner||offer.Recipient!=p.Account||offer.Item!=p.Offer.Item)throw new InvalidDataException();
        if(result=="applied"){
            if(checkpoint==null||receipt==null||life==null||inventory==null||checkpoint.Length is <=0 or >16777216||receipt.Entries.Length!=0||life.Departures.Length!=0||life.Arrivals.Length!=0||
               !p.Roster.Members.SequenceEqual(life.Frame.Members))throw new InvalidDataException("Trade lifecycle divergence.");
            CheckInventory(life.Frame,inventory);
            var expected=p.Before.Entries.Select(x=>x.Profile==offer.Item.Profile&&x.Slot==offer.Item.Slot?x with{Item=0,Count=0,Condition=0,Fingerprint="0000000000000000"}:
                x.Profile==r.Actor&&x.Slot==r.Pocket?offer.Item with{Profile=r.Actor,Owner=p.ToSlot,Slot=r.Pocket}:x).ToArray();
            if(!expected.SequenceEqual(inventory.Entries))throw new InvalidDataException("Trade conservation mismatch.");
            var digest=Convert.ToHexStringLower(SHA256.HashData(checkpoint));
            CommitEconomy(c,tx,id,generation,digest,receipt,life);CommitCredit(c,tx,id,generation,digest,credit);CommitLifecycle(c,tx,id,generation,digest,receipt,life);
            next=checked(generation+1);
            if(Cmd(c,tx,"UPDATE session_runtime SET generation=$g,world=$w,hash=$h,checkpoint=$bytes,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$old AND dirty=1",("$g",next),("$w",(long)world),("$h",digest),("$bytes",checkpoint),("$id",id),("$e",r.Epoch),("$old",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }else{
            if(checkpoint!=null||receipt!=null||credit!=null||life!=null||inventory!=null)throw new InvalidDataException();
            if(Cmd(c,tx,"UPDATE session_runtime SET dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",("$id",id),("$e",r.Epoch),("$g",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }
        if(Cmd(c,tx,"UPDATE coop_item_offer SET status=$v WHERE campaign_id=$id AND offer_id=$o AND status='executing'",("$v",result=="applied"?"accepted":"pending"),("$id",id),("$o",offer.Id)).ExecuteNonQuery()!=1||
           Cmd(c,tx,"UPDATE coop_item_intent SET result=$v,generation=$g WHERE campaign_id=$id AND account=$a AND request_id=$r AND result='pending'",("$v",result),("$g",next),("$id",id),("$a",p.Account),("$r",r.RequestId!)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        tx.Commit();return next;
    }
    sealed partial class SessionWorker
    {
        bool tradeTracking;long nativeTradeSeq;PendingTrade? pendingTrade;
        public TradeReply? TradeStatus(string account,TradeRequest r){lock(gate)return owner.ReadTrade(id,account,r);}
        public TradeReply SubmitTrade(string account,TradeRequest r)
        {
            lock(gate){
                if(!ValidTrade(r)||!tradeTracking)return new(r.RequestId,"invalid",generation);
                var existing=owner.ReadTrade(id,account,r);if(existing!=null)return existing;
                Prune();
                string? rejected=r.Epoch!=epoch?"stale-epoch":r.Generation!=generation?"stale-view":!IsActive(account)?"forbidden":!AllActivePresent?"absent":
                    pendingCommand!=null||pendingHire!=null||pendingContract!=null||pendingCommon!=null||pendingCredit!=null||pendingMove!=null||pendingTrade!=null||pendingSquad!=null||pendingSector!=null||
                    dirty||granted||failed||finished||!state.Paused||state.Phase!="paused"?"busy":
                    r.Action!="cancel"&&(currentInventory==null||currentRoster==null||currentInventory.Save!=lastSave||currentRoster.Save!=lastSave||currentInventory.RosterRev!=currentRoster.Revision)?"stale-view":null;
                if(rejected!=null)return new(r.RequestId,rejected,generation);
                var begin=owner.BeginTrade(id,account,r,currentInventory,currentRoster);
                if(begin.Reply.Result is "offered" or "cancelled"){generation=begin.Reply.Generation;return begin.Reply;}
                if(begin.Reply.Result!="pending")return begin.Reply;
                dirty=true;pendingTrade=new(account,r,begin.Offer!,currentInventory!,currentRoster!,begin.ToSlot,++nativeTradeSeq,clock.ElapsedMilliseconds,false);
                return begin.Reply;
            }
        }
        void DispatchTrade(string ipc)
        {
            if(pendingTrade is not { } p)return;
            if(clock.ElapsedMilliseconds-p.Started>10000)throw new IOException("Item transfer timed out.");
            if(p.Sent)return;
            var r=p.Request;var item=p.Offer.Item;var temp=Path.Combine(ipc,"item-trade.new");
            File.WriteAllText(temp,FormattableString.Invariant($"{p.Seq} {item.Owner} {p.ToSlot} {item.Profile} {item.Slot} {r.Actor} {r.Pocket} {r.InventoryRev} {item.Fingerprint}\n"));
            File.Move(temp,Path.Combine(ipc,"item-trade"),true);pendingTrade=p with{Sent=true};
        }
        bool ReadTradeResult(string ipc,long save)
        {
            var p=pendingTrade!;var file=new FileInfo(Path.Combine(ipc,"item-trade-result"));if(!file.Exists)return false;
            if(file.LinkTarget!=null||file.Length is <=0 or >128)throw new InvalidDataException();
            var parts=File.ReadAllText(file.FullName).Trim().Split(' ');
            if(parts.Length!=3||!long.TryParse(parts[0],NumberStyles.None,CultureInfo.InvariantCulture,out var seq)||!long.TryParse(parts[2],NumberStyles.None,CultureInfo.InvariantCulture,out var n))throw new InvalidDataException();
            if(seq<p.Seq)return false;
            if(seq!=p.Seq||parts[1] is not ("applied" or "rejected" or "forbidden" or "unavailable" or "stale-view")||n!=lastSave+(parts[1]=="applied"?1:0))throw new InvalidDataException();
            if(save<n)return false;if(save!=n)throw new InvalidDataException();
            byte[]? bytes=null;uint world=0;InventoryFrame? inv=null;LifeCheckpoint? life=null;
            if(parts[1]=="applied"){
                var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.sav"));
                if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >16777216)throw new InvalidDataException();
                bytes=File.ReadAllBytes(f.FullName);
                var meta=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.world"));
                if(!meta.Exists||meta.LinkTarget!=null||meta.Length>32||!uint.TryParse(File.ReadAllText(meta.FullName).Trim(),out world))throw new InvalidDataException();
                life=ReadLifecycle(ipc,n);inv=ReadInventoryCheckpoint(ipc,n,life!.Frame);
            }
            generation=owner.FinishTrade(id,p,generation,parts[1],world,bytes,bytes is null?null:ReadFinanceReceipt(ipc,n),bytes is null?null:ReadCreditSnapshot(ipc,n),life,inv);
            RefreshActiveAccounts();dirty=false;lastSave=n;pendingTrade=null;return true;
        }
    }
}
