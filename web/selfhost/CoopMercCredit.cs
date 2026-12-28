using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;

// M.E.R.C. uses original credit terms, not AIM upfront salaries. The
// native checkpoint owns accrued days and site/account status. A settlement
// is a specific player's original outstanding bill, not the campaign's
// aggregated Speck invoice.
sealed partial class CoopLobby
{
    bool creditEnabled;
    sealed record CreditOffer(int Profile,string Name,bool Available,int Rate);
    sealed record CreditCatalogue(long Revision,bool Site,int Status,CreditOffer[] Offers);
    sealed record CreditDebt(int Profile,int Slot,int Days,int Rate,bool Controlled=true);
    sealed record CreditSnapshot(int Status,bool Site,CreditDebt[] Debts);
    sealed record CreditOwner(int Profile,int Slot,string Account,int Days,int Rate,bool Controlled);
    sealed record CreditState(int Status,bool Site,string Hash,CreditOwner[] Owners);
    sealed record CreditRequest(long Epoch,string? RequestId,long Generation,long CatalogueRev,string? Action,int Profile,int Total);
    sealed record CreditReply(string? RequestId,string Result,long Generation);
    sealed record PendingCredit(string Account,CreditRequest Request,int Slot,int Budget,int Rate,CreditState Prior,long Seq,long Started,bool Sent);
    static bool ValidCredit(CreditRequest r)=>ValidId(r.RequestId)&&r.RequestId==r.RequestId!.ToLowerInvariant()&&r.Epoch>0&&r.Generation>=0&&r.CatalogueRev>0&&
        (r.Action switch {"open"=>r.Profile==-1&&r.Total==0,"hire"=>r.Profile is >=0 and <200&&r.Total==0,
            "pay"=>r.Profile is >=0 and <200&&r.Total>0,_=>false});
    static int DebtAmount(int days,int rate)
    {
        long amount=(long)days*rate;
        if(days<0||rate<=0||amount>int.MaxValue)throw new InvalidDataException("MERC debt overflow.");
        return (int)amount;
    }
    static CreditCatalogue ParseCreditCatalogue(string text)
    {
        if(text.Length is <=0 or >32768||!text.EndsWith('\n'))throw new InvalidDataException();
        var rows=text.Split('\n');var head=rows[0].Split(' ');
        if(head.Length!=2||head[0]!="merc-1"||!long.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out var rev)||rev<=0||rows.Length is <3 or >203)
            throw new InvalidDataException();
        var metadata=rows[1].Split(' ');
        if(metadata.Length!=2||metadata[0] is not ("0" or "1")||!int.TryParse(metadata[1],NumberStyles.None,CultureInfo.InvariantCulture,out var status)||status is <0 or >4)
            throw new InvalidDataException();
        bool site=metadata[0]=="1";
        if(!site&&rows.Length!=3)throw new InvalidDataException();
        List<CreditOffer> offers=[];var ids=new HashSet<int>();
        for(int i=2;i<rows.Length-1;i++){
            var f=rows[i].Split(' ');
            if(f.Length!=4||f[1] is not ("0" or "1")||f[3].Length is <2 or >128||f[3].Length%2!=0)throw new InvalidDataException();
            int pid=int.Parse(f[0],NumberStyles.None,CultureInfo.InvariantCulture),rate=int.Parse(f[2],NumberStyles.None,CultureInfo.InvariantCulture);
            if(pid is <0 or >=200||!ids.Add(pid)||rate<0||(f[1]=="1"&&(rate<=0||status is not (3 or 4))))throw new InvalidDataException();
            string name=new UTF8Encoding(false,true).GetString(Convert.FromHexString(f[3]));
            if(string.IsNullOrWhiteSpace(name)||name.Any(char.IsControl))throw new InvalidDataException();
            offers.Add(new(pid,name,f[1]=="1",rate));
        }
        return new(rev,site,status,offers.ToArray());
    }
    static CreditSnapshot ParseCreditSnapshot(string text)
    {
        if(text.Length is <=0 or >8192||!text.EndsWith('\n'))throw new InvalidDataException();
        var rows=text.Split('\n');var head=rows[0].Split(' ');
        if(head.Length!=4||head[0] is not ("merc-credit-1" or "merc-credit-2")||head[2] is not ("0" or "1")||
           !int.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out var status)||status is <0 or >4||
           !int.TryParse(head[3],NumberStyles.None,CultureInfo.InvariantCulture,out var count)||count is <0 or >18||rows.Length!=count+2)
            throw new InvalidDataException();
        List<CreditDebt> debts=[];var ids=new HashSet<int>();
        for(int i=1;i<=count;i++){
            var f=rows[i].Split(' ');if(f.Length!=(head[0]=="merc-credit-2"?5:4))throw new InvalidDataException();
            var n=f.Select(x=>int.Parse(x,NumberStyles.None,CultureInfo.InvariantCulture)).ToArray();
            if(n[0] is <0 or >=200||!ids.Add(n[0])||n[1] is <1 or >10)throw new InvalidDataException();
            _=DebtAmount(n[2],n[3]);
            if(n.Length==5&&n[4] is not (0 or 1))throw new InvalidDataException();
            debts.Add(new(n[0],n[1],n[2],n[3],n.Length==4||n[4]==1));
        }
        if(status==0&&debts.Count>0)throw new InvalidDataException();
        return new(status,head[2]=="1",debts.OrderBy(x=>x.Profile).ToArray());
    }
    void CreateCreditLedger(SqliteConnection c)
    {
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS coop_credit_account(
              campaign_id TEXT PRIMARY KEY REFERENCES coop_wallet(campaign_id),
              hash TEXT NOT NULL,status INTEGER NOT NULL CHECK(status BETWEEN 0 AND 4),site INTEGER NOT NULL CHECK(site IN (0,1)));
            CREATE TABLE IF NOT EXISTS coop_credit_owner(
              campaign_id TEXT NOT NULL REFERENCES coop_credit_account(campaign_id),profile INTEGER NOT NULL,slot INTEGER NOT NULL,
              account TEXT NOT NULL,days INTEGER NOT NULL CHECK(days>=0),rate INTEGER NOT NULL CHECK(rate>0),controlled INTEGER NOT NULL DEFAULT 1 CHECK(controlled IN (0,1)),
              PRIMARY KEY(campaign_id,profile), FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_credit_intent(
              campaign_id TEXT NOT NULL,account TEXT NOT NULL,request_id TEXT NOT NULL,payload TEXT NOT NULL,
              result TEXT NOT NULL,generation INTEGER NOT NULL,PRIMARY KEY(campaign_id,account,request_id),
              FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            """).ExecuteNonQuery();
        if(Convert.ToInt32(Cmd(c,null,"SELECT count(*) FROM pragma_table_info('coop_credit_owner') WHERE name='controlled'").ExecuteScalar())==0)
            Cmd(c,null,"ALTER TABLE coop_credit_owner ADD COLUMN controlled INTEGER NOT NULL DEFAULT 1 CHECK(controlled IN (0,1))").ExecuteNonQuery();
    }
    void SeedCreditAccount(SqliteConnection c,SqliteTransaction tx,string id,string ipc,string hash)
    {
        if(!creditEnabled)return;
        var f=new FileInfo(Path.Combine(ipc,"credit-start"));
        if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >32)throw new InvalidDataException();
        var t=File.ReadAllText(f.FullName).Trim().Split(' ');
        if(t.Length!=2||t[0]!="0"||t[1] is not ("0" or "1"))throw new InvalidDataException("Invalid new MERC account.");
        Cmd(c,tx,"INSERT INTO coop_credit_account VALUES($id,$h,0,$site)",("$id",id),("$h",hash),("$site",t[1]=="1"?1:0)).ExecuteNonQuery();
    }
    static CreditOwner[] ReadCreditOwners(SqliteConnection c,SqliteTransaction tx,string id)
    {
        using var q=Cmd(c,tx,"SELECT profile,slot,account,days,rate,controlled FROM coop_credit_owner WHERE campaign_id=$id ORDER BY profile",("$id",id));
        using var r=q.ExecuteReader();List<CreditOwner> owners=[];
        while(r.Read()){
            var x=new CreditOwner(r.GetInt32(0),r.GetInt32(1),r.GetString(2),r.GetInt32(3),r.GetInt32(4),r.GetInt32(5)==1);
            if(x.Profile is <0 or >=200||x.Slot is <1 or >10)throw new InvalidDataException();
            _=DebtAmount(x.Days,x.Rate);owners.Add(x);
        }
        if(owners.Count>18)throw new InvalidDataException();
        return owners.ToArray();
    }
    static CreditState ReadCreditState(SqliteConnection c,SqliteTransaction tx,string id)
    {
        string hash;int status;bool site;
        using(var q=Cmd(c,tx,"SELECT hash,status,site FROM coop_credit_account WHERE campaign_id=$id",("$id",id)))
        using(var r=q.ExecuteReader()){
            if(!r.Read())throw new InvalidDataException("MERC state absent.");
            hash=r.GetString(0);status=r.GetInt32(1);site=r.GetInt32(2)==1;
        }
        return new(status,site,hash,ReadCreditOwners(c,tx,id));
    }
    CreditState? CreditStart(SqliteConnection c,SqliteTransaction tx,string id,string hash,ProfileAssignment[] profiles,OwnedRecruit[] aim)
    {
        if(!creditEnabled)return null;
        var state=ReadCreditState(c,tx,id);
        if(state.Hash!=hash||state.Owners.Any(x=>profiles.Any(p=>p.Profile==x.Profile)||aim.Any(p=>p.Profile==x.Profile)||
            !profiles.Any(p=>p.Slot==x.Slot&&p.Account==x.Account)))throw new InvalidDataException("MERC ownership/checkpoint mismatch.");
        return state;
    }
    // Called inside every native checkpoint commit. Debt may accrue without
    // changing money; it is still original engine state, never client input.
    void CommitCredit(SqliteConnection c,SqliteTransaction tx,string id,long generation,string nextHash,CreditSnapshot? snapshot)
    {
        if(!creditEnabled){if(snapshot!=null)throw new InvalidDataException();return;}
        if(snapshot==null)throw new InvalidDataException("Missing native MERC debt snapshot.");
        var state=ReadCreditState(c,tx,id);
        var previousHash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND generation=$g",("$id",id),("$g",generation)).ExecuteScalar() as string;
        if(previousHash==null||state.Hash!=previousHash||
           !state.Owners.Select(x=>(x.Profile,x.Slot,x.Controlled)).SequenceEqual(snapshot.Debts.Select(x=>(x.Profile,x.Slot,x.Controlled))))
            throw new InvalidDataException("MERC debt/owner checkpoint mismatch.");
        foreach(var x in snapshot.Debts)
            if(Cmd(c,tx,"UPDATE coop_credit_owner SET days=$d,rate=$r WHERE campaign_id=$id AND profile=$p AND slot=$s",
                ("$d",x.Days),("$r",x.Rate),("$id",id),("$p",x.Profile),("$s",x.Slot)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        if(Cmd(c,tx,"UPDATE coop_credit_account SET hash=$h,status=$status,site=$site WHERE campaign_id=$id AND hash=$old",
            ("$h",nextHash),("$status",snapshot.Status),("$site",snapshot.Site?1:0),("$id",id),("$old",state.Hash)).ExecuteNonQuery()!=1)throw new InvalidDataException();
    }
    IResult CreditAccountRead(HttpContext http,string id)
    {
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        using var c=Open();using var tx=c.BeginTransaction();
        var v=View(c,tx,id,a.Id);if(v==null)return Results.NotFound();
        if(!v.Locked)return Results.Conflict();
        try{
            var state=ReadCreditState(c,tx,id);
            var hash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id",("$id",id)).ExecuteScalar() as string??
                Cmd(c,tx,"SELECT hash FROM bootstrap WHERE campaign_id=$id AND status='checkpoint'",("$id",id)).ExecuteScalar() as string;
            if(hash==null||state.Hash!=hash)throw new InvalidDataException();
            return Results.Json(new {state.Status,state.Site,debts=state.Owners.Where(x=>x.Account==a.Id).Select(x=>new{x.Profile,x.Days,x.Rate,amount=DebtAmount(x.Days,x.Rate)}).ToArray()});
        }catch(InvalidDataException){return Results.Conflict();}
    }
    CreditReply? FindCredit(string id,string account,CreditRequest r)
    {
        using var c=Open();using var q=Cmd(c,null,"SELECT payload,result,generation FROM coop_credit_intent WHERE campaign_id=$id AND account=$a AND request_id=$r",
            ("$id",id),("$a",account),("$r",r.RequestId!));
        using var x=q.ExecuteReader();if(!x.Read())return null;
        return new(r.RequestId,x.GetString(0)==JsonSerializer.Serialize(r,Json)?x.GetString(1):"conflict",x.GetInt64(2));
    }
    (string Result,int Slot,int Budget,int Rate,CreditState? Prior) BeginCredit(string id,string account,CreditRequest r,CreditCatalogue catalogue)
    {
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        var hash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",
            ("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteScalar() as string;
        (string,int,int,int,CreditState?) Reject(string status)=>(status,0,0,0,null);
        if(hash==null)return Reject("busy");
        var w=ReadWallet(c,tx,id);CheckWalletCheckpoint(w,r.Generation,hash);
        var buyer=ReadWalletAccounts(c,tx,id,w).SingleOrDefault(x=>x.Account==account);if(buyer==null||!buyer.Active)return Reject("forbidden");
        var state=ReadCreditState(c,tx,id);
        if(state.Hash!=hash||catalogue.Status!=state.Status||catalogue.Site!=state.Site||!state.Site)return Reject("unavailable");
        int rate=0;
        if(r.Action=="open"){
            if(state.Status!=0)return Reject("unavailable");
        }else if(r.Action=="hire"){
            if(state.Status is not (3 or 4))return Reject("unavailable");
            var offer=catalogue.Offers.SingleOrDefault(x=>x.Profile==r.Profile);
            if(offer==null||!offer.Available||state.Owners.Any(x=>x.Profile==r.Profile&&(x.Controlled||x.Days>0))||ReadRecruits(c,tx,id).Any(x=>x.Profile==r.Profile))
                return Reject("unavailable");
            rate=offer.Rate;
        }else{
            var debt=state.Owners.SingleOrDefault(x=>x.Profile==r.Profile&&x.Account==account);
            if(debt==null)return Reject("forbidden");
            if(DebtAmount(debt.Days,debt.Rate)!=r.Total)return Reject("stale-catalogue");
            if(buyer.Balance<r.Total)return Reject("insufficient");
            rate=debt.Rate;
        }
        if((long)Cmd(c,tx,"SELECT count(*) FROM coop_credit_intent WHERE campaign_id=$id",("$id",id)).ExecuteScalar()!>=4096)return Reject("limit");
        if(Cmd(c,tx,"UPDATE session_runtime SET dirty=1 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",
            ("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteNonQuery()!=1)return Reject("busy");
        Cmd(c,tx,"INSERT INTO coop_credit_intent VALUES($id,$a,$r,$p,'pending',$g)",
            ("$id",id),("$a",account),("$r",r.RequestId!),("$p",JsonSerializer.Serialize(r,Json)),("$g",r.Generation)).ExecuteNonQuery();
        tx.Commit();return ("pending",buyer.Slot,checked((int)buyer.Balance),rate,state);
    }
    long FinishCredit(string id,PendingCredit p,long generation,string result,uint world,byte[]? checkpoint,CoopFinanceReceipt? receipt,CreditSnapshot? snapshot,LifeCheckpoint? life)
    {
        var r=p.Request;using var c=Open();using var tx=c.BeginTransaction(deferred:false);long next=generation;
        if(result=="applied"){
            if(checkpoint==null||receipt==null||snapshot==null||checkpoint.Length is <=0 or >16777216||generation!=r.Generation)throw new InvalidDataException();
            var previousHash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",
                ("$id",id),("$e",r.Epoch),("$g",generation)).ExecuteScalar() as string;
            if(previousHash==null)throw new InvalidDataException();
            var w=ReadWallet(c,tx,id);CheckWalletCheckpoint(w,generation,previousHash);
            var buyer=ReadWalletAccounts(c,tx,id,w).Single(x=>x.Account==p.Account);var before=ReadCreditState(c,tx,id);
            if(before.Hash!=previousHash||before.Hash!=p.Prior.Hash||before.Status!=p.Prior.Status||before.Site!=p.Prior.Site||
               !before.Owners.SequenceEqual(p.Prior.Owners)||!buyer.Active||buyer.Balance!=p.Budget||buyer.Balance<r.Total||
               receipt.Before!=w.Aggregate||receipt.After!=w.Aggregate-r.Total||!snapshot.Site)
                throw new InvalidDataException("Unreconciled MERC credit.");
            var expected=before.Owners.Select(x=>new CreditDebt(x.Profile,x.Slot,x.Days,x.Rate,x.Controlled)).ToList();
            if(r.Action=="open"){
                if(before.Status!=0||snapshot.Status!=4||receipt.Entries.Length!=0)throw new InvalidDataException();
            }else if(r.Action=="hire"){
                if(receipt.Entries.Length!=0||snapshot.Status!=before.Status)throw new InvalidDataException();
                var retired=before.Owners.SingleOrDefault(x=>x.Profile==r.Profile);
                if(retired!=null){
                    if(retired.Controlled||retired.Days!=0)throw new InvalidDataException("MERC debt not settled.");
                    expected.RemoveAll(x=>x.Profile==r.Profile);
                    if(Cmd(c,tx,"UPDATE coop_credit_owner SET slot=$s,account=$a,days=1,rate=$r,controlled=1 WHERE campaign_id=$id AND profile=$p AND controlled=0 AND days=0",
                        ("$id",id),("$p",r.Profile),("$s",p.Slot),("$a",p.Account),("$r",p.Rate)).ExecuteNonQuery()!=1)throw new InvalidDataException();
                }else Cmd(c,tx,"INSERT INTO coop_credit_owner VALUES($id,$p,$s,$a,1,$r,1)",
                    ("$id",id),("$p",r.Profile),("$s",p.Slot),("$a",p.Account),("$r",p.Rate)).ExecuteNonQuery();
                expected.Add(new(r.Profile,p.Slot,1,p.Rate));
            }else{
                var old=before.Owners.Single(x=>x.Profile==r.Profile&&x.Account==p.Account);
                if(receipt.Entries.Length!=1||receipt.Entries[0].Code!=5||receipt.Entries[0].Second!=r.Profile||
                   receipt.Entries[0].Amount!=-r.Total||DebtAmount(old.Days,old.Rate)!=r.Total)throw new InvalidDataException();
                expected=expected.Select(x=>x.Profile==r.Profile?x with{Days=0}:x).ToList();
                if((expected.All(x=>x.Days==0)&&snapshot.Status!=4)||(expected.Any(x=>x.Days>0)&&snapshot.Status!=before.Status))
                    throw new InvalidDataException();
            }
            if(!snapshot.Debts.SequenceEqual(expected.OrderBy(x=>x.Profile)))throw new InvalidDataException("MERC changed unrelated debt.");
            next=checked(generation+1);var digest=Convert.ToHexStringLower(SHA256.HashData(checkpoint));
            if(r.Action=="pay"){
                var e=receipt.Entries[0];
                if(Cmd(c,tx,"UPDATE coop_wallet_account SET balance=balance-$total WHERE campaign_id=$id AND account=$a AND balance>=$total AND active=1",
                    ("$total",r.Total),("$id",id),("$a",p.Account)).ExecuteNonQuery()!=1)throw new InvalidDataException();
                Cmd(c,tx,"INSERT INTO coop_wallet_event VALUES($id,$g,0,$code,$p,$minute,$amount,$after,0)",
                    ("$id",id),("$g",next),("$code",e.Code),("$p",e.Second),("$minute",(long)e.Minute),("$amount",e.Amount),("$after",e.After)).ExecuteNonQuery();
                Cmd(c,tx,"INSERT INTO coop_wallet_share VALUES($id,$g,0,$a,$amount)",("$id",id),("$g",next),("$a",p.Account),("$amount",e.Amount)).ExecuteNonQuery();
            }
            if(Cmd(c,tx,"UPDATE coop_wallet SET generation=$g,hash=$h,aggregate=$sum WHERE campaign_id=$id AND generation=$old AND hash=$prev",
                ("$g",next),("$h",digest),("$sum",receipt.After),("$id",id),("$old",generation),("$prev",previousHash)).ExecuteNonQuery()!=1)throw new InvalidDataException();
            ReadWalletAccounts(c,tx,id,ReadWallet(c,tx,id));
            CommitCredit(c,tx,id,generation,digest,snapshot);
            CommitLifecycle(c,tx,id,generation,digest,receipt,life);
            if(Cmd(c,tx,"UPDATE session_runtime SET generation=$g,world=$w,hash=$h,checkpoint=$bytes,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$old AND dirty=1",
                ("$g",next),("$w",(long)world),("$h",digest),("$bytes",checkpoint),("$id",id),("$e",r.Epoch),("$old",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }else{
            if(checkpoint!=null||receipt!=null||snapshot!=null||life!=null)throw new InvalidDataException();
            if(Cmd(c,tx,"UPDATE session_runtime SET dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",
                ("$id",id),("$e",r.Epoch),("$g",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }
        if(Cmd(c,tx,"UPDATE coop_credit_intent SET result=$result,generation=$g WHERE campaign_id=$id AND account=$a AND request_id=$r AND result='pending'",
            ("$result",result),("$g",next),("$id",id),("$a",p.Account),("$r",r.RequestId!)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        tx.Commit();return next;
    }

    sealed partial class SessionWorker
    {
        bool creditTracking;CreditCatalogue? creditCatalogue;PendingCredit? pendingCredit;long nativeCreditSeq;
        CreditSnapshot? ReadCreditSnapshot(string ipc,long save)
        {
            if(!creditTracking)return null;
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.credit"));
            if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >8192)throw new InvalidDataException("Missing MERC debt snapshot.");
            var text=File.ReadAllText(f.FullName);
            if(lifecycleTracking&&!text.StartsWith("merc-credit-2 ",StringComparison.Ordinal))throw new InvalidDataException("MERC control snapshot missing.");
            return ParseCreditSnapshot(text);
        }
        void ReadCreditCatalogue(string ipc)
        {
            if(!creditTracking)return;
            var f=new FileInfo(Path.Combine(ipc,"merc-catalogue"));if(!f.Exists)return;
            if(f.LinkTarget!=null||f.Length is <=0 or >32768)throw new InvalidDataException();
            var value=ParseCreditCatalogue(File.ReadAllText(f.FullName));
            if(creditCatalogue!=null&&value.Revision<creditCatalogue.Revision)throw new InvalidDataException();
            if(creditCatalogue==null||value.Revision>creditCatalogue.Revision)creditCatalogue=value;
        }
        public CreditReply? CreditStatus(string account,CreditRequest r){lock(gate)return owner.FindCredit(id,account,r);}
        public CreditReply SubmitCredit(string account,CreditRequest r)
        {
            lock(gate){
                if(!ValidCredit(r)||!creditTracking)return new(r.RequestId,"invalid",generation);
                var existing=owner.FindCredit(id,account,r);if(existing!=null)return existing;
                Prune();string? rejected=r.Epoch!=epoch?"stale-epoch":r.Generation!=generation?"stale-view":!IsActive(account)?"forbidden":!AllActivePresent?"absent":
                    pendingCommand!=null||pendingHire!=null||pendingContract!=null||pendingCommon!=null||pendingCredit!=null||pendingMove!=null||pendingTrade!=null||pendingSquad!=null||pendingSector!=null||dirty||granted||failed||finished||!state.Paused||state.Phase!="paused"?"busy":
                    creditCatalogue?.Revision!=r.CatalogueRev?"stale-catalogue":null;
                if(rejected!=null)return new(r.RequestId,rejected,generation);
                var begin=owner.BeginCredit(id,account,r,creditCatalogue!);
                if(begin.Result!="pending")return new(r.RequestId,begin.Result,generation);
                dirty=true;pendingCredit=new(account,r,begin.Slot,begin.Budget,begin.Rate,begin.Prior!,++nativeCreditSeq,clock.ElapsedMilliseconds,false);
                return new(r.RequestId,"pending",generation);
            }
        }
        void DispatchCredit(string ipc)
        {
            if(pendingCredit is not { } p)return;
            if(clock.ElapsedMilliseconds-p.Started>10000)throw new IOException("MERC credit timed out.");
            if(p.Sent)return;
            var r=p.Request;var temp=Path.Combine(ipc,"credit.new");
            File.WriteAllText(temp,FormattableString.Invariant($"{p.Seq} {p.Slot} {r.Profile} {r.CatalogueRev} {r.Action} {r.Total} {p.Budget}\n"));
            File.Move(temp,Path.Combine(ipc,"credit"),true);pendingCredit=p with{Sent=true};
        }
        bool ReadCreditResult(string ipc,long save)
        {
            var p=pendingCredit!;var f=new FileInfo(Path.Combine(ipc,"credit-result"));if(!f.Exists)return false;
            if(f.LinkTarget!=null||f.Length is <=0 or >128)throw new InvalidDataException();
            var t=File.ReadAllText(f.FullName).Trim().Split(' ');
            if(t.Length!=3||!long.TryParse(t[0],NumberStyles.None,CultureInfo.InvariantCulture,out var seq)||
               !long.TryParse(t[2],NumberStyles.None,CultureInfo.InvariantCulture,out var n))throw new InvalidDataException();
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
            generation=owner.FinishCredit(id,p,generation,t[1],world,bytes,bytes is null?null:ReadFinanceReceipt(ipc,n),bytes is null?null:ReadCreditSnapshot(ipc,n),bytes is null?null:ReadLifecycle(ipc,n));
            RefreshActiveAccounts();dirty=false;lastSave=n;pendingCredit=null;return true;
        }
    }
}
