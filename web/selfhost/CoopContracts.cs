using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

// M2 contract proof: an owner explicitly offers a transfer to a single
// recipient; acceptance pays a new original AIM contract, losing remaining
// days, on the same native soldier. No debit or ownership change on offer.
sealed partial class CoopLobby
{
    sealed record ContractRequest(long Epoch,string? RequestId,long Generation,string? Action,int Profile,int Days,
        int TargetSlot,string? OfferId,long CatalogueRev,int Total);
    sealed record ContractReply(string? RequestId,string Result,long Generation);
    sealed record ContractOffer(string Id,string Owner,string Recipient,int Profile,int Days,int OldDays,uint OldEnd,string Status,long Generation);
    sealed record PendingContract(string Payer,ContractRequest Request,OwnedRecruit Prior,int ToSlot,int Budget,long Seq,long Started,bool Sent);
    static bool ValidContract(ContractRequest r)
    {
        if(!ValidId(r.RequestId)||r.RequestId!=r.RequestId!.ToLowerInvariant()||r.Epoch<=0||r.Generation<0)return false;
        bool profile=r.Profile is >=0 and <200,days=r.Days is 1 or 7 or 14,offer=ValidId(r.OfferId)&&r.OfferId==r.OfferId?.ToLowerInvariant();
        return r.Action switch{
            "offer"=>profile&&days&&r.TargetSlot is >=1 and <=10&&r.OfferId==null&&r.Total==0&&r.CatalogueRev==0,
            "cancel"=>offer&&r.Profile==0&&r.Days==0&&r.TargetSlot==0&&r.Total==0&&r.CatalogueRev==0,
            "renew"=>profile&&days&&r.TargetSlot==0&&r.OfferId==null&&r.Total>0&&r.CatalogueRev>0,
            "accept"=>profile&&days&&r.TargetSlot==0&&offer&&r.Total>0&&r.CatalogueRev>0,
            _=>false};
    }
    static int RenewalQuote(AimOffer x,int days)
    {
        int basePrice=Quote(x,days,false);
        return basePrice>0&&basePrice>=x.Deposit?basePrice-x.Deposit:-1;
    }
    static ContractOffer? ReadContractOffer(SqliteConnection c,SqliteTransaction tx,string id,string offer)
    {
        using var q=Cmd(c,tx,"SELECT owner,recipient,profile,days,old_days,old_end,status,generation FROM coop_contract_offer WHERE campaign_id=$id AND offer_id=$offer",
            ("$id",id),("$offer",offer));
        using var r=q.ExecuteReader();if(!r.Read())return null;
        return new(offer,r.GetString(0),r.GetString(1),r.GetInt32(2),r.GetInt32(3),r.GetInt32(4),checked((uint)r.GetInt64(5)),r.GetString(6),r.GetInt64(7));
    }
    IResult ContractOffersRead(HttpContext http,string id)
    {
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        using var c=Open();using var tx=c.BeginTransaction();
        var view=View(c,tx,id,a.Id);if(view is null)return Results.NotFound();
        if(!view.Locked)return Results.Conflict();
        using var q=Cmd(c,tx,"""
            SELECT o.offer_id,o.profile,o.days,o.owner,w.slot FROM coop_contract_offer o
            JOIN coop_wallet_account w ON w.campaign_id=o.campaign_id AND w.account=CASE WHEN o.owner=$a THEN o.recipient ELSE o.owner END
            WHERE o.campaign_id=$id AND o.status='pending' AND (o.owner=$a OR o.recipient=$a) ORDER BY o.generation,o.offer_id
            """,("$id",id),("$a",a.Id));
        using var r=q.ExecuteReader();List<object> results=[];
        while(r.Read())results.Add(new {id=r.GetString(0),profile=r.GetInt32(1),days=r.GetInt32(2),outgoing=r.GetString(3)==a.Id,otherSlot=r.GetInt32(4)});
        return Results.Json(new {offers=results.ToArray()});
    }
    static ContractReply? FindContract(SqliteConnection c,SqliteTransaction? tx,string id,string account,ContractRequest r)
    {
        using var q=Cmd(c,tx,"SELECT payload,result,generation FROM coop_contract_intent WHERE campaign_id=$id AND account=$a AND request_id=$r",
            ("$id",id),("$a",account),("$r",r.RequestId!));
        using var x=q.ExecuteReader();if(!x.Read())return null;
        return new(r.RequestId,x.GetString(0)==JsonSerializer.Serialize(r,Json)?x.GetString(1):"conflict",x.GetInt64(2));
    }
    ContractReply? ReadContract(string id,string account,ContractRequest r)
    {
        using var c=Open();return FindContract(c,null,id,account,r);
    }
    static void RecordContract(SqliteConnection c,SqliteTransaction tx,string id,string account,ContractRequest r,string result,long generation)
    {
        Cmd(c,tx,"INSERT INTO coop_contract_intent VALUES($id,$a,$r,$p,$result,$g)",
            ("$id",id),("$a",account),("$r",r.RequestId!),("$p",JsonSerializer.Serialize(r,Json)),("$result",result),("$g",generation)).ExecuteNonQuery();
    }
    static void AdvanceContractMetadata(SqliteConnection c,SqliteTransaction tx,string id,ContractRequest r,string hash,long next)
    {
        if(Cmd(c,tx,"UPDATE coop_wallet SET generation=$g WHERE campaign_id=$id AND generation=$old AND hash=$h",
            ("$g",next),("$id",id),("$old",r.Generation),("$h",hash)).ExecuteNonQuery()!=1||
           Cmd(c,tx,"UPDATE session_runtime SET generation=$g WHERE campaign_id=$id AND epoch=$e AND generation=$old AND hash=$h AND dirty=0",
            ("$g",next),("$id",id),("$e",r.Epoch),("$old",r.Generation),("$h",hash)).ExecuteNonQuery()!=1)
            throw new InvalidDataException();
    }
    (ContractReply Reply,OwnedRecruit? Prior,int ToSlot,int Budget) BeginContract(string id,string account,ContractRequest r,AimOffer? quote)
    {
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        if(FindContract(c,tx,id,account,r) is { } existing)return (existing,null,0,0);
        (ContractReply,OwnedRecruit?,int,int) Reject(string status)=>(new(r.RequestId,status,r.Generation),null,0,0);
        var hash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",
            ("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteScalar() as string;
        if(hash==null)return Reject("busy");
        var w=ReadWallet(c,tx,id);CheckWalletCheckpoint(w,r.Generation,hash);
        var wallets=ReadWalletAccounts(c,tx,id,w);
        var buyer=wallets.SingleOrDefault(x=>x.Account==account);if(buyer==null||!buyer.Active)return Reject("forbidden");
        if((long)Cmd(c,tx,"SELECT count(*) FROM coop_contract_intent WHERE campaign_id=$id",("$id",id)).ExecuteScalar()!>=4096)return Reject("limit");
        if(r.Action=="cancel"){
            var o=ReadContractOffer(c,tx,id,r.OfferId!);
            if(o==null||o.Status!="pending"||(o.Owner!=account&&o.Recipient!=account))return Reject("forbidden");
            long next=checked(r.Generation+1);
            if(Cmd(c,tx,"UPDATE coop_contract_offer SET status='cancelled' WHERE campaign_id=$id AND offer_id=$o AND status='pending'",("$id",id),("$o",o.Id)).ExecuteNonQuery()!=1)
                throw new InvalidDataException();
            AdvanceContractMetadata(c,tx,id,r,hash,next);RecordContract(c,tx,id,account,r,"cancelled",next);tx.Commit();
            return (new(r.RequestId,"cancelled",next),null,0,0);
        }
        var prior=ReadRecruits(c,tx,id).SingleOrDefault(x=>x.Profile==r.Profile);
        if(prior==null||IsConfirmedDead(c,tx,id,r.Profile))return Reject("unavailable");
        if(r.Action=="offer"){
            var target=wallets.SingleOrDefault(x=>x.Slot==r.TargetSlot);
            if(prior.Account!=account||target==null||!target.Active||target.Account==account)return Reject("forbidden");
            if(Cmd(c,tx,"SELECT offer_id FROM coop_contract_offer WHERE campaign_id=$id AND profile=$p AND status='pending'",("$id",id),("$p",r.Profile)).ExecuteScalar()!=null)
                return Reject("busy");
            long next=checked(r.Generation+1);
            Cmd(c,tx,"INSERT INTO coop_contract_offer VALUES($id,$o,$owner,$recipient,$p,$days,$old,$end,'pending',$g)",
                ("$id",id),("$o",r.RequestId!),("$owner",account),("$recipient",target.Account),("$p",r.Profile),("$days",r.Days),
                ("$old",prior.Days),("$end",(long)prior.End),("$g",next)).ExecuteNonQuery();
            AdvanceContractMetadata(c,tx,id,r,hash,next);RecordContract(c,tx,id,account,r,"offered",next);tx.Commit();
            return (new(r.RequestId,"offered",next),null,0,0);
        }
        if(r.Action=="renew"&&prior.Account!=account)return Reject("forbidden");
        if(r.Action=="accept"){
            var o=ReadContractOffer(c,tx,id,r.OfferId!);
            if(o==null||o.Status!="pending"||o.Recipient!=account||o.Owner!=prior.Account||o.Profile!=r.Profile||
               o.Days!=r.Days||o.OldDays!=prior.Days||o.OldEnd!=prior.End||prior.Account==account||
               !wallets.Any(x=>x.Account==o.Owner&&x.Active))return Reject("forbidden");
        }
        if(quote==null||RenewalQuote(quote,r.Days)!=r.Total)return Reject("stale-catalogue");
        if(buyer.Balance<r.Total)return Reject("insufficient");
        if(Cmd(c,tx,"UPDATE session_runtime SET dirty=1 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",
            ("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteNonQuery()!=1)return Reject("busy");
        RecordContract(c,tx,id,account,r,"pending",r.Generation);tx.Commit();
        return (new(r.RequestId,"pending",r.Generation),prior,buyer.Slot,checked((int)buyer.Balance));
    }
    long FinishContract(string id,PendingContract p,long generation,string result,uint world,int days,uint end,byte[]? checkpoint,CoopFinanceReceipt? receipt,CreditSnapshot? credit,LifeCheckpoint? life)
    {
        var r=p.Request;var prior=p.Prior;
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);long next=generation;
        if(result=="applied"){
            bool transfer=r.Action=="accept";
            if(checkpoint==null||receipt==null||checkpoint.Length is <=0 or >16777216||generation!=r.Generation||end<=world/60||
               days!=(transfer?r.Days:checked(prior.Days+r.Days))||(!transfer&&end!=(long)prior.End+r.Days*1440L))
                throw new InvalidDataException("Contract result mismatch.");
            var hash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",
                ("$id",id),("$e",r.Epoch),("$g",generation)).ExecuteScalar() as string;
            if(hash==null)throw new InvalidDataException();
            var w=ReadWallet(c,tx,id);CheckWalletCheckpoint(w,generation,hash);
            var payer=ReadWalletAccounts(c,tx,id,w).Single(x=>x.Account==p.Payer);
            var actual=ReadRecruits(c,tx,id).Single(x=>x.Profile==r.Profile);
            int code=r.Days switch {1=>13,7=>14,14=>15,_=>throw new InvalidDataException()};
            if(actual!=prior||!payer.Active||payer.Balance!=p.Budget||payer.Balance<r.Total||receipt.Before!=w.Aggregate||
               receipt.After!=w.Aggregate-r.Total||receipt.Entries.Length!=1||receipt.Entries[0].Code!=code||
               receipt.Entries[0].Second!=r.Profile||receipt.Entries[0].Amount!=-r.Total)
                throw new InvalidDataException("Unreconciled renewal receipt.");
            if(transfer){
                var o=ReadContractOffer(c,tx,id,r.OfferId!);
                if(o==null||o.Status!="pending"||o.Recipient!=p.Payer||o.Owner!=prior.Account||o.Profile!=r.Profile||o.Days!=r.Days||
                   o.OldDays!=prior.Days||o.OldEnd!=prior.End)throw new InvalidDataException();
                if(Cmd(c,tx,"UPDATE coop_contract_offer SET status='accepted' WHERE campaign_id=$id AND offer_id=$o AND status='pending'",
                    ("$id",id),("$o",o.Id)).ExecuteNonQuery()!=1)throw new InvalidDataException();
            }
            Cmd(c,tx,"UPDATE coop_contract_offer SET status='stale' WHERE campaign_id=$id AND profile=$p AND status='pending'",("$id",id),("$p",r.Profile)).ExecuteNonQuery();
            next=checked(generation+1);var digest=Convert.ToHexStringLower(SHA256.HashData(checkpoint));var e=receipt.Entries[0];
            if(Cmd(c,tx,"UPDATE coop_wallet_account SET balance=balance-$total WHERE campaign_id=$id AND account=$a AND balance>=$total AND active=1",
                ("$total",r.Total),("$id",id),("$a",p.Payer)).ExecuteNonQuery()!=1)throw new InvalidDataException();
            Cmd(c,tx,"INSERT INTO coop_wallet_event VALUES($id,$g,0,$code,$p,$minute,$amount,$after,0)",
                ("$id",id),("$g",next),("$code",e.Code),("$p",e.Second),("$minute",(long)e.Minute),("$amount",e.Amount),("$after",e.After)).ExecuteNonQuery();
            Cmd(c,tx,"INSERT INTO coop_wallet_share VALUES($id,$g,0,$a,$amount)",("$id",id),("$g",next),("$a",p.Payer),("$amount",e.Amount)).ExecuteNonQuery();
            if(Cmd(c,tx,"UPDATE coop_recruit SET slot=$slot,account=$a,days=$days,amount=$amount,contract_end=$end,generation=$g WHERE campaign_id=$id AND profile=$p AND account=$old",
                ("$slot",p.ToSlot),("$a",p.Payer),("$days",days),("$amount",r.Total),("$end",(long)end),("$g",next),
                ("$id",id),("$p",r.Profile),("$old",prior.Account)).ExecuteNonQuery()!=1)throw new InvalidDataException();
            if(Cmd(c,tx,"UPDATE coop_wallet SET generation=$g,hash=$h,aggregate=$sum WHERE campaign_id=$id AND generation=$old AND hash=$prev",
                ("$g",next),("$h",digest),("$sum",receipt.After),("$id",id),("$old",generation),("$prev",hash)).ExecuteNonQuery()!=1)throw new InvalidDataException();
            ReadWalletAccounts(c,tx,id,ReadWallet(c,tx,id));
            CommitCredit(c,tx,id,generation,digest,credit);CommitLifecycle(c,tx,id,generation,digest,receipt,life);
            if(Cmd(c,tx,"UPDATE session_runtime SET generation=$g,world=$w,hash=$h,checkpoint=$b,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$old AND dirty=1",
                ("$g",next),("$w",(long)world),("$h",digest),("$b",checkpoint),("$id",id),("$e",r.Epoch),("$old",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }else{
            if(days!=0||end!=0||checkpoint!=null||receipt!=null||credit!=null||life!=null)throw new InvalidDataException();
            if(Cmd(c,tx,"UPDATE session_runtime SET dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",
                ("$id",id),("$e",r.Epoch),("$g",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }
        if(Cmd(c,tx,"UPDATE coop_contract_intent SET result=$result,generation=$g WHERE campaign_id=$id AND account=$a AND request_id=$r AND result='pending'",
            ("$result",result),("$g",next),("$id",id),("$a",p.Payer),("$r",r.RequestId!)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        tx.Commit();return next;
    }

    sealed partial class SessionWorker
    {
        PendingContract? pendingContract;
        long nativeContractSeq;
        public ContractReply? ContractStatus(string account,ContractRequest r){lock(gate)return owner.ReadContract(id,account,r);}
        public ContractReply SubmitContract(string account,ContractRequest r)
        {
            lock(gate){
                if(!ValidContract(r)||!recruitTracking)return new(r.RequestId,"invalid",generation);
                var existing=owner.ReadContract(id,account,r);if(existing!=null)return existing;
                Prune();var quote=aimCatalogue?.Offers.SingleOrDefault(x=>x.Profile==r.Profile);
                string? rejected=r.Epoch!=epoch?"stale-epoch":r.Generation!=generation?"stale-view":!IsActive(account)?"forbidden":!AllActivePresent?"absent":
                    pendingCommand!=null||pendingHire!=null||pendingContract!=null||pendingCommon!=null||pendingCredit!=null||pendingMove!=null||pendingTrade!=null||pendingSquad!=null||pendingSector!=null||dirty||granted||failed||finished||!state.Paused||state.Phase!="paused"?"busy":
                    (r.Action is "renew" or "accept")&&(aimCatalogue?.Revision!=r.CatalogueRev||quote==null||RenewalQuote(quote,r.Days)!=r.Total)?"stale-catalogue":null;
                if(rejected!=null)return new(r.RequestId,rejected,generation);
                var begin=owner.BeginContract(id,account,r,quote);
                if(begin.Reply.Result is "offered" or "cancelled"){generation=begin.Reply.Generation;return begin.Reply;}
                if(begin.Reply.Result!="pending")return begin.Reply;
                dirty=true;pendingContract=new(account,r,begin.Prior!,begin.ToSlot,begin.Budget,++nativeContractSeq,clock.ElapsedMilliseconds,false);
                return begin.Reply;
            }
        }
        void DispatchContract(string ipc)
        {
            if(pendingContract is not { } p)return;
            if(clock.ElapsedMilliseconds-p.Started>10000)throw new IOException("Contract timed out.");
            if(p.Sent)return;
            var r=p.Request;var temp=Path.Combine(ipc,"contract.new");
            File.WriteAllText(temp,FormattableString.Invariant($"{p.Seq} {p.Prior.Slot} {p.ToSlot} {r.Profile} {p.Prior.Days} {p.Prior.End} {r.Days} {r.Total} {p.Budget}\n"));
            File.Move(temp,Path.Combine(ipc,"contract"),true);pendingContract=p with{Sent=true};
        }
        bool ReadContractResult(string ipc,long save)
        {
            var p=pendingContract!;var f=new FileInfo(Path.Combine(ipc,"contract-result"));
            if(!f.Exists)return false;
            if(f.LinkTarget!=null||f.Length is <=0 or >128)throw new InvalidDataException();
            var t=File.ReadAllText(f.FullName).Trim().Split(' ');
            if(t.Length!=5||!long.TryParse(t[0],NumberStyles.None,CultureInfo.InvariantCulture,out var seq)||
               !long.TryParse(t[2],NumberStyles.None,CultureInfo.InvariantCulture,out var n)||
               !int.TryParse(t[3],NumberStyles.None,CultureInfo.InvariantCulture,out var days)||
               !uint.TryParse(t[4],NumberStyles.None,CultureInfo.InvariantCulture,out var end))throw new InvalidDataException();
            if(seq<p.Seq)return false;
            if(seq!=p.Seq||t[1] is not ("applied" or "unavailable" or "insufficient" or "stale-catalogue" or "rejected")||
               n!=lastSave+(t[1]=="applied"?1:0))throw new InvalidDataException();
            if(save<n)return false;
            if(save!=n)throw new InvalidDataException();
            byte[]? bytes=null;uint world=0;
            if(t[1]=="applied"){
                var checkpoint=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.sav"));
                if(!checkpoint.Exists||checkpoint.LinkTarget!=null||checkpoint.Length is <=0 or >16777216)throw new InvalidDataException();
                bytes=File.ReadAllBytes(checkpoint.FullName);
                var meta=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.world"));
                if(!meta.Exists||meta.LinkTarget!=null||meta.Length>32||!uint.TryParse(File.ReadAllText(meta.FullName).Trim(),NumberStyles.None,CultureInfo.InvariantCulture,out world))throw new InvalidDataException();
            }
            generation=owner.FinishContract(id,p,generation,t[1],world,days,end,bytes,bytes is null?null:ReadFinanceReceipt(ipc,n),bytes is null?null:ReadCreditSnapshot(ipc,n),bytes is null?null:ReadLifecycle(ipc,n));
            RefreshActiveAccounts();dirty=false;lastSave=n;pendingContract=null;return true;
        }
    }
}
