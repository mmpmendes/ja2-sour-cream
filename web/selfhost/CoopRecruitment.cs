using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Data.Sqlite;

// M2 AIM proof. The worker projects actual original prices/eligibility;
// price, available balance and ownership are revalidated before the action.
// A contract/deposit receipt, new owner, intent result and native save are
// committed atomically, never inferred from a client-supplied amount.
sealed partial class CoopLobby
{
    bool recruitEnabled;
    sealed record AimProfileStats(int Health,int Agility,int Dexterity,int Strength,int Wisdom,int Leadership,int Marksmanship,int Medical,int Mechanical,int Explosives,int Level,int TraitA,int TraitB);
    sealed record AimOffer(int Profile,string Name,bool Available,int OneDay,int OneWeek,int TwoWeeks,bool MedicalRequired,int Deposit,int Gear,AimProfileStats? Stats);
    sealed record AimCatalogue(long Revision,AimOffer[] Offers);
    sealed record HireRequest(long Epoch,string? RequestId,long Generation,long CatalogueRev,int Profile,int Days,bool Gear,int Total);
    sealed record HireReply(string? RequestId,string Result,long Generation);
    sealed record PendingHire(string Account,HireRequest Request,int Budget,int Deposit,bool MedicalRequired,long Seq,long Started,bool Sent);
    sealed record OwnedRecruit(int Profile,int Slot,string Account,int Days,bool Gear,int Amount,int Deposit,uint End);
    static bool ValidHire(HireRequest r)=>ValidId(r.RequestId)&&r.RequestId==r.RequestId!.ToLowerInvariant()&&
        r.Epoch>0&&r.Generation>=0&&r.CatalogueRev>0&&r.Profile is >=0 and <200&&r.Days is 1 or 7 or 14&&r.Total>0;

    static AimCatalogue ParseAim(string text)
    {
        if(text.Length is <=0 or >32768||!text.EndsWith('\n'))throw new InvalidDataException();
        var rows=text.Split('\n');var head=rows[0].Split(' ');
        if(head.Length!=2||head[0]!="aim-2"||!long.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out var revision)||revision<=0||rows.Length is <3 or >202)
            throw new InvalidDataException();
        List<AimOffer> offers=[];var ids=new HashSet<int>();
        for(int i=1;i<rows.Length-1;i++)
        {
            var f=rows[i].Split(' ');
            if(f.Length!=22||f[8].Length is <2 or >128||f[8].Length%2!=0)throw new InvalidDataException();
            var n=f.Take(8).Select(x=>int.Parse(x,NumberStyles.None,CultureInfo.InvariantCulture)).ToArray();
            if(n[0] is <0 or >=200||!ids.Add(n[0])||n[1] is not (0 or 1)||n[5] is not (0 or 1)||
               n.Any(x=>x<0)||(n[5]==0&&n[6]!=0)||(n[1]==1&&(n[2]<=0||n[3]<=0||n[4]<=0||n[6]>Math.Min(n[2],Math.Min(n[3],n[4])))))
                throw new InvalidDataException();
            var name=new UTF8Encoding(false,true).GetString(Convert.FromHexString(f[8]));
            if(string.IsNullOrWhiteSpace(name)||name.Any(char.IsControl))throw new InvalidDataException();
            var v=f.Skip(9).Select(x=>int.Parse(x,NumberStyles.AllowLeadingSign,CultureInfo.InvariantCulture)).ToArray();
            AimProfileStats? stats=null;
            if(n[1]==1){
                if(v.Take(10).Any(x=>x is <0 or >100)||v[0]==0||v[10] is <1 or >10||v[11] is <0 or >15||v[12] is <0 or >15)throw new InvalidDataException("AIM public attributes.");
                stats=new(v[0],v[1],v[2],v[3],v[4],v[5],v[6],v[7],v[8],v[9],v[10],v[11],v[12]);
            }else if(v.Any(x=>x!=-1))throw new InvalidDataException("Unavailable AIM profile disclosed.");
            offers.Add(new(n[0],name,n[1]==1,n[2],n[3],n[4],n[5]==1,n[6],n[7],stats));
        }
        return new(revision,offers.ToArray());
    }
    static int Quote(AimOffer offer,int days,bool gear)
    {
        var basis=days switch {1=>offer.OneDay,7=>offer.OneWeek,14=>offer.TwoWeeks,_=>0};
        long total=(long)basis+(gear?offer.Gear:0);
        return basis<=0||gear&&offer.Gear<=0||total>int.MaxValue?-1:(int)total;
    }
    void CreateRecruitLedger(SqliteConnection c)
    {
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS coop_recruit(
              campaign_id TEXT NOT NULL, profile INTEGER NOT NULL, slot INTEGER NOT NULL,
              account TEXT NOT NULL, days INTEGER NOT NULL, gear INTEGER NOT NULL,
              amount INTEGER NOT NULL, deposit INTEGER NOT NULL, contract_end INTEGER NOT NULL,
              generation INTEGER NOT NULL, PRIMARY KEY(campaign_id,profile),
              FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_contract_offer(
              campaign_id TEXT NOT NULL, offer_id TEXT NOT NULL, owner TEXT NOT NULL, recipient TEXT NOT NULL,
              profile INTEGER NOT NULL, days INTEGER NOT NULL, old_days INTEGER NOT NULL, old_end INTEGER NOT NULL,
              status TEXT NOT NULL, generation INTEGER NOT NULL,
              PRIMARY KEY(campaign_id,offer_id),
              FOREIGN KEY(campaign_id,owner) REFERENCES coop_wallet_account(campaign_id,account),
              FOREIGN KEY(campaign_id,recipient) REFERENCES coop_wallet_account(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_contract_intent(
              campaign_id TEXT NOT NULL, account TEXT NOT NULL, request_id TEXT NOT NULL,
              payload TEXT NOT NULL,result TEXT NOT NULL,generation INTEGER NOT NULL,
              PRIMARY KEY(campaign_id,account,request_id),
              FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_hire_intent(
              campaign_id TEXT NOT NULL, account TEXT NOT NULL, request_id TEXT NOT NULL,
              epoch INTEGER NOT NULL, expected_generation INTEGER NOT NULL, catalogue_rev INTEGER NOT NULL,
              profile INTEGER NOT NULL, days INTEGER NOT NULL, gear INTEGER NOT NULL, total INTEGER NOT NULL,
              deposit INTEGER NOT NULL, medical_required INTEGER NOT NULL, budget INTEGER NOT NULL,
              result TEXT NOT NULL,generation INTEGER NOT NULL,
              PRIMARY KEY(campaign_id,account,request_id),
              FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            """).ExecuteNonQuery();
    }
    static OwnedRecruit[] ReadRecruits(SqliteConnection c,SqliteTransaction tx,string id)
    {
        List<OwnedRecruit> result=[];
        using var q=Cmd(c,tx,"SELECT profile,slot,account,days,gear,amount,deposit,contract_end FROM coop_recruit WHERE campaign_id=$id ORDER BY profile",("$id",id));
        using var r=q.ExecuteReader();
        while(r.Read())result.Add(new(r.GetInt32(0),r.GetInt32(1),r.GetString(2),r.GetInt32(3),r.GetInt32(4)==1,r.GetInt32(5),r.GetInt32(6),checked((uint)r.GetInt64(7))));
        if(result.Count>200||result.Any(x=>x.Profile is <0 or >=200||x.Slot is <1 or >10||x.Days<=0||x.Amount<=0||x.Deposit<0||x.End==0))
            throw new InvalidDataException();
        return result.ToArray();
    }
    IResult RecruitsRead(HttpContext http,string id)
    {
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        using var c=Open();using var tx=c.BeginTransaction();
        var v=View(c,tx,id,a.Id);if(v is null)return Results.NotFound();
        if(!v.Locked)return Results.Conflict();
        var recruits=ReadRecruits(c,tx,id).Where(x=>x.Account==a.Id&&!IsConfirmedDead(c,tx,id,x.Profile)).Select(x=>new{x.Profile,x.Days,x.Gear,x.Amount,x.Deposit,x.End});
        return Results.Json(new {recruits=recruits.ToArray()});
    }
    HireReply? FindHire(string id,string account,HireRequest r)
    {
        using var c=Open();
        using var q=Cmd(c,null,"SELECT epoch,expected_generation,catalogue_rev,profile,days,gear,total,result,generation FROM coop_hire_intent WHERE campaign_id=$id AND account=$a AND request_id=$r",
            ("$id",id),("$a",account),("$r",r.RequestId!));
        using var x=q.ExecuteReader();if(!x.Read())return null;
        return new(r.RequestId,x.GetInt64(0)==r.Epoch&&x.GetInt64(1)==r.Generation&&x.GetInt64(2)==r.CatalogueRev&&x.GetInt32(3)==r.Profile&&
            x.GetInt32(4)==r.Days&&(x.GetInt32(5)==1)==r.Gear&&x.GetInt32(6)==r.Total?x.GetString(7):"conflict",x.GetInt64(8));
    }
    (string Result,int Budget) BeginHire(string id,string account,HireRequest r,AimOffer offer)
    {
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        var hash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",
            ("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteScalar() as string;
        if(hash is null)return ("busy",0);
        var w=ReadWallet(c,tx,id);CheckWalletCheckpoint(w,r.Generation,hash);
        var from=ReadWalletAccounts(c,tx,id,w).SingleOrDefault(x=>x.Account==account);
        if(from is null||!from.Active)return ("forbidden",0);
        if(Cmd(c,tx,"SELECT account FROM coop_recruit WHERE campaign_id=$id AND profile=$p",("$id",id),("$p",r.Profile)).ExecuteScalar()!=null||
           Cmd(c,tx,"SELECT account FROM coop_credit_owner WHERE campaign_id=$id AND profile=$p",("$id",id),("$p",r.Profile)).ExecuteScalar()!=null)
            return ("unavailable",0);
        if(!offer.Available||r.Total!=Quote(offer,r.Days,r.Gear))return ("stale-catalogue",0);
        if(from.Balance<r.Total)return ("insufficient",0);
        if((long)Cmd(c,tx,"SELECT count(*) FROM coop_hire_intent WHERE campaign_id=$id",("$id",id)).ExecuteScalar()!>=4096)return ("limit",0);
        if(Cmd(c,tx,"UPDATE session_runtime SET dirty=1 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",
            ("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteNonQuery()!=1)return ("busy",0);
        int budget=checked((int)from.Balance);
        Cmd(c,tx,"INSERT INTO coop_hire_intent VALUES($id,$a,$r,$e,$g,$rev,$p,$days,$gear,$total,$deposit,$med,$budget,'pending',$g)",
            ("$id",id),("$a",account),("$r",r.RequestId!),("$e",r.Epoch),("$g",r.Generation),("$rev",r.CatalogueRev),
            ("$p",r.Profile),("$days",r.Days),("$gear",r.Gear?1:0),("$total",r.Total),("$deposit",offer.Deposit),("$med",offer.MedicalRequired?1:0),("$budget",budget)).ExecuteNonQuery();
        tx.Commit();return ("pending",budget);
    }
    long FinishHire(string id,PendingHire p,long generation,string result,uint world,uint contractEnd,byte[]? checkpoint,CoopFinanceReceipt? receipt,CreditSnapshot? credit,LifeCheckpoint? life)
    {
        var r=p.Request;
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        long next=generation;
        if(result=="applied")
        {
            if(checkpoint is null||receipt is null||contractEnd==0||generation!=r.Generation||checkpoint.Length is <=0 or >16777216)throw new InvalidDataException();
            var previousHash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",
                ("$id",id),("$e",r.Epoch),("$g",generation)).ExecuteScalar() as string;
            if(previousHash is null)throw new InvalidDataException();
            var w=ReadWallet(c,tx,id);CheckWalletCheckpoint(w,generation,previousHash);
            var from=ReadWalletAccounts(c,tx,id,w).Single(x=>x.Account==p.Account);
            if(!from.Active||from.Balance!=p.Budget||from.Balance<r.Total||receipt.Before!=w.Aggregate||
               receipt.After!=w.Aggregate-r.Total||receipt.Entries.Length!=(p.MedicalRequired?2:1)||
               receipt.Entries[0].Code!=3||receipt.Entries[0].Second!=r.Profile||receipt.Entries[0].Amount!=-(r.Total-p.Deposit)||
               (p.MedicalRequired&&(receipt.Entries[1].Code!=6||receipt.Entries[1].Second!=r.Profile||receipt.Entries[1].Amount!=-p.Deposit)))
                throw new InvalidDataException("Unreconciled original hiring receipt.");
            next=checked(generation+1);
            string hash=Convert.ToHexStringLower(SHA256.HashData(checkpoint));
            if(Cmd(c,tx,"UPDATE coop_wallet_account SET balance=balance-$total WHERE campaign_id=$id AND account=$a AND balance>=$total AND active=1",
                ("$total",r.Total),("$id",id),("$a",p.Account)).ExecuteNonQuery()!=1)throw new InvalidDataException();
            for(int i=0;i<receipt.Entries.Length;i++)
            {
                var e=receipt.Entries[i];
                Cmd(c,tx,"INSERT INTO coop_wallet_event VALUES($id,$g,$i,$code,$profile,$minute,$amount,$after,0)",
                    ("$id",id),("$g",next),("$i",i),("$code",e.Code),("$profile",e.Second),("$minute",(long)e.Minute),("$amount",e.Amount),("$after",e.After)).ExecuteNonQuery();
                Cmd(c,tx,"INSERT INTO coop_wallet_share VALUES($id,$g,$i,$a,$amount)",
                    ("$id",id),("$g",next),("$i",i),("$a",p.Account),("$amount",e.Amount)).ExecuteNonQuery();
            }
            Cmd(c,tx,"INSERT INTO coop_recruit VALUES($id,$p,$slot,$a,$days,$gear,$total,$deposit,$end,$g)",
                ("$id",id),("$p",r.Profile),("$slot",from.Slot),("$a",p.Account),("$days",r.Days),("$gear",r.Gear?1:0),
                ("$total",r.Total),("$deposit",p.Deposit),("$end",(long)contractEnd),("$g",next)).ExecuteNonQuery();
            if(Cmd(c,tx,"UPDATE coop_wallet SET generation=$g,hash=$h,aggregate=$sum WHERE campaign_id=$id AND generation=$old AND hash=$prev",
                ("$g",next),("$h",hash),("$sum",receipt.After),("$id",id),("$old",generation),("$prev",previousHash)).ExecuteNonQuery()!=1)throw new InvalidDataException();
            ReadWalletAccounts(c,tx,id,ReadWallet(c,tx,id));
            CommitCredit(c,tx,id,generation,hash,credit);CommitLifecycle(c,tx,id,generation,hash,receipt,life);
            if(Cmd(c,tx,"UPDATE session_runtime SET generation=$g,world=$w,hash=$h,checkpoint=$b,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$old AND dirty=1",
                ("$g",next),("$w",(long)world),("$h",hash),("$b",checkpoint),("$id",id),("$e",r.Epoch),("$old",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }
        else{
            if(checkpoint!=null||receipt!=null||credit!=null||life!=null||contractEnd!=0)throw new InvalidDataException();
            if(Cmd(c,tx,"UPDATE session_runtime SET dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",
                ("$id",id),("$e",r.Epoch),("$g",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }
        if(Cmd(c,tx,"UPDATE coop_hire_intent SET result=$result,generation=$g WHERE campaign_id=$id AND account=$a AND request_id=$r AND epoch=$e AND result='pending'",
            ("$result",result),("$g",next),("$id",id),("$a",p.Account),("$r",r.RequestId!),("$e",r.Epoch)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        tx.Commit();return next;
    }

    sealed partial class SessionWorker
    {
        bool recruitTracking;
        AimCatalogue? aimCatalogue;
        PendingHire? pendingHire;
        long nativeHireSeq;
        public HireReply? HireStatus(string account,HireRequest r){lock(gate)return owner.FindHire(id,account,r);}
        public HireReply SubmitHire(string account,HireRequest r)
        {
            lock(gate){
                if(!ValidHire(r)||!recruitTracking)return new(r.RequestId,"invalid",generation);
                var existing=owner.FindHire(id,account,r);if(existing!=null)return existing;
                Prune();
                var offer=aimCatalogue?.Offers.SingleOrDefault(x=>x.Profile==r.Profile);
                string? rejected=r.Epoch!=epoch?"stale-epoch":r.Generation!=generation?"stale-view":
                    !IsActive(account)?"forbidden":!AllActivePresent?"absent":pendingCommand!=null||pendingHire!=null||pendingContract!=null||pendingCommon!=null||pendingCredit!=null||pendingMove!=null||pendingTrade!=null||pendingSquad!=null||pendingSector!=null||dirty||granted||failed||finished||!state.Paused||state.Phase!="paused"?"busy":
                    aimCatalogue?.Revision!=r.CatalogueRev||offer is null||Quote(offer,r.Days,r.Gear)!=r.Total?"stale-catalogue":
                    !offer.Available?"unavailable":null;
                if(rejected!=null)return new(r.RequestId,rejected,generation);
                var begin=owner.BeginHire(id,account,r,offer!);
                if(begin.Result!="pending")return new(r.RequestId,begin.Result,generation);
                dirty=true;pendingHire=new(account,r,begin.Budget,offer!.Deposit,offer.MedicalRequired,++nativeHireSeq,clock.ElapsedMilliseconds,false);
                return new(r.RequestId,"pending",generation);
            }
        }
        void DispatchHire(string ipc)
        {
            if(pendingHire is not { } p)return;
            if(clock.ElapsedMilliseconds-p.Started>10000)throw new IOException("Hire timed out.");
            if(p.Sent)return;
            int slot=profiles.Single(x=>x.Account==p.Account).Slot;var r=p.Request;
            var temp=Path.Combine(ipc,"hire.new");
            File.WriteAllText(temp,FormattableString.Invariant($"{p.Seq} {slot} {r.Profile} {r.CatalogueRev} {r.Days} {(r.Gear?1:0)} {r.Total} {p.Budget}\n"));
            File.Move(temp,Path.Combine(ipc,"hire"),true);pendingHire=p with{Sent=true};
        }
        void ReadAim(string ipc)
        {
            if(!recruitTracking)return;
            var f=new FileInfo(Path.Combine(ipc,"aim-catalogue"));
            if(!f.Exists)return;
            if(f.LinkTarget!=null||f.Length is <=0 or >32768)throw new InvalidDataException();
            var catalogue=ParseAim(File.ReadAllText(f.FullName));
            if(aimCatalogue!=null&&catalogue.Revision<aimCatalogue.Revision)throw new InvalidDataException();
            if(aimCatalogue==null||catalogue.Revision>aimCatalogue.Revision)aimCatalogue=catalogue;
        }
        bool ReadHireResult(string ipc,long save)
        {
            var p=pendingHire!;var f=new FileInfo(Path.Combine(ipc,"hire-result"));
            if(!f.Exists)return false;
            if(f.LinkTarget!=null||f.Length is <=0 or >128)throw new InvalidDataException();
            var t=File.ReadAllText(f.FullName).Trim().Split(' ');
            if(t.Length!=4||!long.TryParse(t[0],NumberStyles.None,CultureInfo.InvariantCulture,out var seq)||
               !long.TryParse(t[2],NumberStyles.None,CultureInfo.InvariantCulture,out var n)||
               !uint.TryParse(t[3],NumberStyles.None,CultureInfo.InvariantCulture,out var end))throw new InvalidDataException();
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
            generation=owner.FinishHire(id,p,generation,t[1],world,end,bytes,bytes is null?null:ReadFinanceReceipt(ipc,n),bytes is null?null:ReadCreditSnapshot(ipc,n),bytes is null?null:ReadLifecycle(ipc,n));
            RefreshActiveAccounts();dirty=false;lastSave=n;pendingHire=null;return true;
        }
    }
}
