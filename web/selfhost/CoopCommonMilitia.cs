using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

// M2 common expenditure proof: only a real eligible militia assignment is
// proposed. Votes are metadata, not money. All active wallet owners must
// explicitly consent; the final vote revalidates the original action and
// treasury, then invokes one native assignment/payment/checkpoint.
sealed partial class CoopLobby
{
    bool commonEnabled;
    sealed record MilitiaOffer(int Actor,int Slot,int X,int Y,int Cost);
    sealed record MilitiaCatalogue(long Revision,MilitiaOffer[] Offers);
    sealed record CommonRequest(long Epoch,string? RequestId,long Generation,string? Action,string? ProposalId,
        long CatalogueRev,int Actor,int X,int Y,int Cost,bool? Approve);
    sealed record CommonReply(string? RequestId,string Result,long Generation,string? ProposalId);
    sealed record CommonProposal(string Id,string Author,int Slot,int Actor,int X,int Y,int Cost,string Status,long Generation);
    sealed record CommonVoter(string Account,int Slot,int? Vote);
    sealed record PendingCommon(string Voter,CommonRequest Request,CommonProposal Proposal,long CatalogueRev,int Budget,long Seq,long Started,bool Sent);
    const int MilitiaCost=750,MilitiaCode=25;

    static bool ValidCommon(CommonRequest r)
    {
        if(!ValidId(r.RequestId)||r.RequestId!=r.RequestId!.ToLowerInvariant()||r.Epoch<=0||r.Generation<0)return false;
        return r.Action switch{
            "propose"=>r.ProposalId==null&&r.CatalogueRev>0&&r.Actor is >=0 and <200&&r.X is >=1 and <=16&&r.Y is >=1 and <=16&&r.Cost==MilitiaCost&&r.Approve==null,
            "vote"=>ValidId(r.ProposalId)&&r.ProposalId==r.ProposalId!.ToLowerInvariant()&&r.CatalogueRev==0&&r.Actor==0&&r.X==0&&r.Y==0&&r.Cost==0&&r.Approve!=null,
            _=>false};
    }

    static MilitiaCatalogue ParseMilitia(string text)
    {
        if(text.Length is <=0 or >8192||!text.EndsWith('\n'))throw new InvalidDataException();
        var rows=text.Split('\n');var head=rows[0].Split(' ');
        if(head.Length!=2||head[0]!="militia-1"||!long.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out var revision)||revision<=0||rows.Length>22)
            throw new InvalidDataException();
        List<MilitiaOffer> offers=[];var ids=new HashSet<int>();
        for(int i=1;i<rows.Length-1;i++)
        {
            var f=rows[i].Split(' ');
            if(f.Length!=5)throw new InvalidDataException();
            var n=f.Select(x=>int.Parse(x,NumberStyles.None,CultureInfo.InvariantCulture)).ToArray();
            if(n[0] is <0 or >=200||!ids.Add(n[0])||n[1] is <1 or >10||n[2] is <1 or >16||n[3] is <1 or >16||n[4]!=MilitiaCost)
                throw new InvalidDataException();
            offers.Add(new(n[0],n[1],n[2],n[3],n[4]));
        }
        return new(revision,offers.ToArray());
    }
    void CreateCommonLedger(SqliteConnection c)
    {
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS coop_common_proposal(
              campaign_id TEXT NOT NULL, proposal_id TEXT NOT NULL, author TEXT NOT NULL, slot INTEGER NOT NULL,
              actor INTEGER NOT NULL,x INTEGER NOT NULL,y INTEGER NOT NULL,cost INTEGER NOT NULL CHECK(cost=750),
              status TEXT NOT NULL,generation INTEGER NOT NULL,PRIMARY KEY(campaign_id,proposal_id),
              FOREIGN KEY(campaign_id,author) REFERENCES coop_wallet_account(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_common_voter(
              campaign_id TEXT NOT NULL,proposal_id TEXT NOT NULL,account TEXT NOT NULL,slot INTEGER NOT NULL,
              vote INTEGER CHECK(vote IS NULL OR vote IN (0,1)), PRIMARY KEY(campaign_id,proposal_id,account),
              FOREIGN KEY(campaign_id,proposal_id) REFERENCES coop_common_proposal(campaign_id,proposal_id),
              FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_common_intent(
              campaign_id TEXT NOT NULL,account TEXT NOT NULL,request_id TEXT NOT NULL,payload TEXT NOT NULL,
              proposal_id TEXT NOT NULL,result TEXT NOT NULL,generation INTEGER NOT NULL,
              PRIMARY KEY(campaign_id,account,request_id),
              FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            """).ExecuteNonQuery();
    }
    static CommonProposal? ReadCommonProposal(SqliteConnection c,SqliteTransaction tx,string id,string proposal)
    {
        using var q=Cmd(c,tx,"SELECT author,slot,actor,x,y,cost,status,generation FROM coop_common_proposal WHERE campaign_id=$id AND proposal_id=$p",
            ("$id",id),("$p",proposal));
        using var r=q.ExecuteReader();if(!r.Read())return null;
        return new(proposal,r.GetString(0),r.GetInt32(1),r.GetInt32(2),r.GetInt32(3),r.GetInt32(4),r.GetInt32(5),r.GetString(6),r.GetInt64(7));
    }
    static CommonVoter[] ReadCommonVoters(SqliteConnection c,SqliteTransaction tx,string id,string proposal)
    {
        using var q=Cmd(c,tx,"SELECT account,slot,vote FROM coop_common_voter WHERE campaign_id=$id AND proposal_id=$p ORDER BY slot",
            ("$id",id),("$p",proposal));
        using var r=q.ExecuteReader();List<CommonVoter> result=[];
        while(r.Read())result.Add(new(r.GetString(0),r.GetInt32(1),r.IsDBNull(2)?null:r.GetInt32(2)));
        if(result.Count is <1 or >10||result.Select(x=>x.Slot).Distinct().Count()!=result.Count)throw new InvalidDataException();
        return result.ToArray();
    }
    static bool SameVoters(CommonVoter[] voters,WalletAccount[] wallets)=>
        voters.Select(x=>(x.Slot,x.Account)).SequenceEqual(wallets.Where(x=>x.Active).Select(x=>(x.Slot,x.Account)));
    static bool OwnCommonActor(SqliteConnection c,SqliteTransaction tx,string id,CommonProposal p)
    {
        var initial=Cmd(c,tx,"SELECT 1 FROM coop_initial_account WHERE campaign_id=$id AND account=$a AND slot=$s AND imp_profile=$actor",
            ("$id",id),("$a",p.Author),("$s",p.Slot),("$actor",p.Actor)).ExecuteScalar()!=null;
        var recruited=Cmd(c,tx,"SELECT 1 FROM coop_recruit WHERE campaign_id=$id AND account=$a AND slot=$s AND profile=$actor",
            ("$id",id),("$a",p.Author),("$s",p.Slot),("$actor",p.Actor)).ExecuteScalar()!=null;
        var merc=Cmd(c,tx,"SELECT 1 FROM coop_credit_owner WHERE campaign_id=$id AND account=$a AND slot=$s AND profile=$actor AND controlled=1",
            ("$id",id),("$a",p.Author),("$s",p.Slot),("$actor",p.Actor)).ExecuteScalar()!=null;
        return initial||recruited||merc;
    }
    IResult CommonProposalsRead(HttpContext http,string id)
    {
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        using var c=Open();using var tx=c.BeginTransaction();
        var v=View(c,tx,id,a.Id);if(v is null)return Results.NotFound();
        if(!v.Locked)return Results.Conflict();
        List<string> ids=[];
        using(var q=Cmd(c,tx,"SELECT proposal_id FROM coop_common_proposal WHERE campaign_id=$id ORDER BY CASE WHEN status IN ('pending','executing') THEN 0 ELSE 1 END,generation DESC LIMIT 40",("$id",id)))
        using(var r=q.ExecuteReader())while(r.Read())ids.Add(r.GetString(0));
        List<object> result=[];
        foreach(var pid in ids){
            var p=ReadCommonProposal(c,tx,id,pid)!;var voters=ReadCommonVoters(c,tx,id,pid);
            result.Add(new {id=p.Id,p.Slot,p.Actor,p.X,p.Y,p.Cost,p.Status,p.Generation,
                votes=voters.Select(x=>new{x.Slot,isYou=x.Account==a.Id,approve=x.Vote is int n?(bool?)(n==1):null}).ToArray()});
        }
        return Results.Json(new {proposals=result.ToArray()});
    }
    static CommonReply? FindCommon(SqliteConnection c,SqliteTransaction? tx,string id,string account,CommonRequest r)
    {
        using var q=Cmd(c,tx,"SELECT payload,proposal_id,result,generation FROM coop_common_intent WHERE campaign_id=$id AND account=$a AND request_id=$r",
            ("$id",id),("$a",account),("$r",r.RequestId!));
        using var x=q.ExecuteReader();if(!x.Read())return null;
        return new(r.RequestId,x.GetString(0)==JsonSerializer.Serialize(r,Json)?x.GetString(2):"conflict",x.GetInt64(3),x.GetString(1));
    }
    CommonReply? ReadCommon(string id,string account,CommonRequest r)
    {
        using var c=Open();return FindCommon(c,null,id,account,r);
    }
    static void RecordCommon(SqliteConnection c,SqliteTransaction tx,string id,string account,CommonRequest r,string proposal,string result,long generation)
    {
        Cmd(c,tx,"INSERT INTO coop_common_intent VALUES($id,$a,$r,$p,$proposal,$result,$g)",
            ("$id",id),("$a",account),("$r",r.RequestId!),("$p",JsonSerializer.Serialize(r,Json)),("$proposal",proposal),("$result",result),("$g",generation)).ExecuteNonQuery();
    }
    static void AdvanceCommonMetadata(SqliteConnection c,SqliteTransaction tx,string id,CommonRequest r,string hash,long next,bool fromDirty)
    {
        if(Cmd(c,tx,"UPDATE coop_wallet SET generation=$g WHERE campaign_id=$id AND generation=$old AND hash=$h",
            ("$g",next),("$id",id),("$old",r.Generation),("$h",hash)).ExecuteNonQuery()!=1||
           Cmd(c,tx,"UPDATE session_runtime SET generation=$g,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$old AND hash=$h AND dirty=$dirty",
            ("$g",next),("$id",id),("$e",r.Epoch),("$old",r.Generation),("$h",hash),("$dirty",fromDirty?1:0)).ExecuteNonQuery()!=1)
            throw new InvalidDataException();
    }
    (CommonReply Reply,CommonProposal? Proposal,long Rev,int Budget) BeginCommon(string id,string account,CommonRequest r,MilitiaCatalogue? catalogue)
    {
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        if(FindCommon(c,tx,id,account,r) is { } existing)return (existing,null,0,0);
        string proposalId=r.Action=="propose"?r.RequestId!:r.ProposalId!;
        (CommonReply,CommonProposal?,long,int) Reject(string status)=>(new(r.RequestId,status,r.Generation,proposalId),null,0,0);
        var hash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",
            ("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteScalar() as string;
        if(hash==null)return Reject("busy");
        var w=ReadWallet(c,tx,id);CheckWalletCheckpoint(w,r.Generation,hash);
        var wallets=ReadWalletAccounts(c,tx,id,w);
        var voter=wallets.SingleOrDefault(x=>x.Account==account);if(voter==null||!voter.Active)return Reject("forbidden");
        if((long)Cmd(c,tx,"SELECT count(*) FROM coop_common_intent WHERE campaign_id=$id",("$id",id)).ExecuteScalar()!>=4096)return Reject("limit");
        CommonProposal p;
        if(r.Action=="propose"){
            if(catalogue?.Revision!=r.CatalogueRev||!catalogue.Offers.Any(x=>x.Actor==r.Actor&&x.Slot==voter.Slot&&x.X==r.X&&x.Y==r.Y&&x.Cost==r.Cost))
                return Reject("stale-catalogue");
            if(ReadCommonProposal(c,tx,id,proposalId)!=null)return Reject("conflict");
            p=new(proposalId,account,voter.Slot,r.Actor,r.X,r.Y,r.Cost,"pending",r.Generation);
            if(!OwnCommonActor(c,tx,id,p))return Reject("forbidden");
            if(Cmd(c,tx,"SELECT proposal_id FROM coop_common_proposal WHERE campaign_id=$id AND x=$x AND y=$y AND status IN ('pending','executing')",
                ("$id",id),("$x",p.X),("$y",p.Y)).ExecuteScalar()!=null)return Reject("busy");
            Cmd(c,tx,"INSERT INTO coop_common_proposal VALUES($id,$p,$a,$s,$actor,$x,$y,$cost,'pending',$g)",
                ("$id",id),("$p",p.Id),("$a",p.Author),("$s",p.Slot),("$actor",p.Actor),("$x",p.X),("$y",p.Y),("$cost",p.Cost),("$g",r.Generation)).ExecuteNonQuery();
            foreach(var active in wallets.Where(x=>x.Active))
                Cmd(c,tx,"INSERT INTO coop_common_voter VALUES($id,$p,$a,$s,$vote)",
                    ("$id",id),("$p",p.Id),("$a",active.Account),("$s",active.Slot),("$vote",active.Account==account?(object)1:DBNull.Value)).ExecuteNonQuery();
        }else{
            var prior=ReadCommonProposal(c,tx,id,proposalId);
            if(prior==null||prior.Status!="pending")return Reject("unavailable");
            p=prior;var voters=ReadCommonVoters(c,tx,id,p.Id);
            if(!voters.Any(x=>x.Account==account))return Reject("forbidden");
            if(!SameVoters(voters,wallets))return FinishMetadata("stale","stale-voters");
            var me=voters.Single(x=>x.Account==account);
            if(me.Vote==1&&r.Approve==true)return Reject("already-voted");
            Cmd(c,tx,"UPDATE coop_common_voter SET vote=$v WHERE campaign_id=$id AND proposal_id=$p AND account=$a",
                ("$v",r.Approve==true?1:0),("$id",id),("$p",p.Id),("$a",account)).ExecuteNonQuery();
            if(r.Approve==false)return FinishMetadata("rejected","rejected");
        }
        var votes=ReadCommonVoters(c,tx,id,p.Id);
        if(!SameVoters(votes,wallets))return FinishMetadata("stale","stale-voters");
        if(votes.Any(v=>v.Vote!=1))return FinishMetadata("pending",r.Action=="propose"?"proposed":"voted");
        // Only all active owners' yes votes permit a native action. Recheck
        // the same proposer/actor/sector/cost and current treasury; do not
        // let a changed catalogue or a different actor consume approval.
        var offer=catalogue?.Offers.SingleOrDefault(x=>x.Actor==p.Actor&&x.Slot==p.Slot&&x.X==p.X&&x.Y==p.Y&&x.Cost==p.Cost);
        if(offer==null||!OwnCommonActor(c,tx,id,p))return FinishMetadata("unavailable","unavailable");
        if(w.Treasury<p.Cost)return FinishMetadata("insufficient","insufficient");
        if(Cmd(c,tx,"UPDATE session_runtime SET dirty=1 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",
            ("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        if(Cmd(c,tx,"UPDATE coop_common_proposal SET status='executing' WHERE campaign_id=$id AND proposal_id=$p AND status='pending'",
            ("$id",id),("$p",p.Id)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        RecordCommon(c,tx,id,account,r,p.Id,"pending",r.Generation);tx.Commit();
        return (new(r.RequestId,"pending",r.Generation,p.Id),p,catalogue!.Revision,checked((int)w.Treasury));

        (CommonReply,CommonProposal?,long,int) FinishMetadata(string status,string result)
        {
            long next=checked(r.Generation+1);
            if(Cmd(c,tx,"UPDATE coop_common_proposal SET status=$status,generation=$g WHERE campaign_id=$id AND proposal_id=$p AND status='pending'",
                ("$status",status),("$g",next),("$id",id),("$p",p.Id)).ExecuteNonQuery()!=1)throw new InvalidDataException();
            AdvanceCommonMetadata(c,tx,id,r,hash,next,false);RecordCommon(c,tx,id,account,r,p.Id,result,next);tx.Commit();
            return (new(r.RequestId,result,next,p.Id),null,0,0);
        }
    }

    long FinishCommon(string id,PendingCommon p,long generation,string result,uint world,byte[]? checkpoint,CoopFinanceReceipt? receipt,CreditSnapshot? credit,LifeCheckpoint? life)
    {
        var r=p.Request;var original=p.Proposal;
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        var hash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",
            ("$id",id),("$e",r.Epoch),("$g",generation)).ExecuteScalar() as string;
        if(hash==null||generation!=r.Generation)throw new InvalidDataException();
        var proposal=ReadCommonProposal(c,tx,id,original.Id);
        if(proposal==null||proposal.Status!="executing"||proposal.Actor!=original.Actor||proposal.Cost!=original.Cost||proposal.X!=original.X||proposal.Y!=original.Y||proposal.Author!=original.Author||proposal.Slot!=original.Slot)
            throw new InvalidDataException();
        var w=ReadWallet(c,tx,id);CheckWalletCheckpoint(w,generation,hash);
        var wallets=ReadWalletAccounts(c,tx,id,w);var votes=ReadCommonVoters(c,tx,id,proposal.Id);
        if(!SameVoters(votes,wallets)||votes.Any(v=>v.Vote!=1)||!OwnCommonActor(c,tx,id,proposal))throw new InvalidDataException();
        long next=checked(generation+1);
        if(result=="applied"){
            if(checkpoint==null||receipt==null||checkpoint.Length is <=0 or >16777216||
               w.Treasury!=p.Budget||w.Treasury<proposal.Cost||receipt.Before!=w.Aggregate||
               receipt.After!=w.Aggregate-proposal.Cost||receipt.Entries.Length!=1)
                throw new InvalidDataException("Unreconciled militia payment.");
            var e=receipt.Entries[0];int sector=(proposal.Y-1)*16+proposal.X-1;
            if(e.Code!=MilitiaCode||e.Second!=sector||e.Amount!=-proposal.Cost)throw new InvalidDataException("Wrong approved native expense.");
            string digest=Convert.ToHexStringLower(SHA256.HashData(checkpoint));
            Cmd(c,tx,"INSERT INTO coop_wallet_event VALUES($id,$g,0,$code,$sector,$minute,$amount,$after,$delta)",
                ("$id",id),("$g",next),("$code",e.Code),("$sector",e.Second),("$minute",(long)e.Minute),("$amount",e.Amount),("$after",e.After),("$delta",e.Amount)).ExecuteNonQuery();
            if(Cmd(c,tx,"UPDATE coop_wallet SET generation=$g,hash=$h,aggregate=$sum,treasury=treasury-$cost WHERE campaign_id=$id AND generation=$old AND hash=$prev AND treasury>=$cost",
                ("$g",next),("$h",digest),("$sum",receipt.After),("$cost",proposal.Cost),("$id",id),("$old",generation),("$prev",hash)).ExecuteNonQuery()!=1)throw new InvalidDataException();
            ReadWalletAccounts(c,tx,id,ReadWallet(c,tx,id));
            CommitCredit(c,tx,id,generation,digest,credit);CommitLifecycle(c,tx,id,generation,digest,receipt,life);
            if(Cmd(c,tx,"UPDATE session_runtime SET generation=$g,world=$w,hash=$h,checkpoint=$bytes,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$old AND dirty=1",
                ("$g",next),("$w",(long)world),("$h",digest),("$bytes",checkpoint),("$id",id),("$e",r.Epoch),("$old",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }else{
            if(checkpoint!=null||receipt!=null||credit!=null||life!=null)throw new InvalidDataException();
            AdvanceCommonMetadata(c,tx,id,r,hash,next,true);
        }
        if(Cmd(c,tx,"UPDATE coop_common_proposal SET status=$status,generation=$g WHERE campaign_id=$id AND proposal_id=$p AND status='executing'",
            ("$status",result),("$g",next),("$id",id),("$p",proposal.Id)).ExecuteNonQuery()!=1||
           Cmd(c,tx,"UPDATE coop_common_intent SET result=$status,generation=$g WHERE campaign_id=$id AND account=$a AND request_id=$r AND result='pending'",
            ("$status",result),("$g",next),("$id",id),("$a",p.Voter),("$r",r.RequestId!)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        tx.Commit();return next;
    }

    sealed partial class SessionWorker
    {
        bool commonTracking;
        MilitiaCatalogue? militiaCatalogue;
        PendingCommon? pendingCommon;
        long nativeCommonSeq;
        public CommonReply? CommonStatus(string account,CommonRequest r){lock(gate)return owner.ReadCommon(id,account,r);}
        public CommonReply SubmitCommon(string account,CommonRequest r)
        {
            lock(gate){
                if(!ValidCommon(r)||!commonTracking)return new(r.RequestId,"invalid",generation,r.ProposalId);
                var existing=owner.ReadCommon(id,account,r);if(existing!=null)return existing;
                Prune();string? rejected=r.Epoch!=epoch?"stale-epoch":r.Generation!=generation?"stale-view":
                    !IsActive(account)?"forbidden":!AllActivePresent?"absent":pendingCommand!=null||pendingHire!=null||pendingContract!=null||pendingCommon!=null||pendingCredit!=null||pendingMove!=null||pendingTrade!=null||pendingSquad!=null||pendingSector!=null||dirty||granted||failed||finished||!state.Paused||state.Phase!="paused"?"busy":null;
                if(rejected!=null)return new(r.RequestId,rejected,generation,r.ProposalId);
                var begin=owner.BeginCommon(id,account,r,militiaCatalogue);
                if(begin.Reply.Result!="pending"){generation=begin.Reply.Generation;return begin.Reply;}
                dirty=true;pendingCommon=new(account,r,begin.Proposal!,begin.Rev,begin.Budget,++nativeCommonSeq,clock.ElapsedMilliseconds,false);
                return begin.Reply;
            }
        }
        void DispatchCommon(string ipc)
        {
            if(pendingCommon is not { } p)return;
            if(clock.ElapsedMilliseconds-p.Started>10000)throw new IOException("Militia approval timed out.");
            if(p.Sent)return;
            var q=p.Proposal;var temp=Path.Combine(ipc,"militia.new");
            File.WriteAllText(temp,FormattableString.Invariant($"{p.Seq} {q.Slot} {q.Actor} {p.CatalogueRev} {q.X} {q.Y} {q.Cost} {p.Budget}\n"));
            File.Move(temp,Path.Combine(ipc,"militia"),true);pendingCommon=p with{Sent=true};
        }
        void ReadMilitia(string ipc)
        {
            if(!commonTracking)return;
            var f=new FileInfo(Path.Combine(ipc,"militia-catalogue"));if(!f.Exists)return;
            if(f.LinkTarget!=null||f.Length is <=0 or >8192)throw new InvalidDataException();
            var c=ParseMilitia(File.ReadAllText(f.FullName));
            if(militiaCatalogue!=null&&c.Revision<militiaCatalogue.Revision)throw new InvalidDataException();
            if(militiaCatalogue==null||c.Revision>militiaCatalogue.Revision){
                using var db=owner.Open();using var tx=db.BeginTransaction();
                var recruits=ReadRecruits(db,tx,id);
                var mercs=ReadCreditOwners(db,tx,id).Where(x=>x.Controlled).ToArray();
                if(c.Offers.Any(x=>!profiles.Any(p=>p.Profile==x.Actor&&p.Slot==x.Slot)&&!recruits.Any(p=>p.Profile==x.Actor&&p.Slot==x.Slot)&&!mercs.Any(p=>p.Profile==x.Actor&&p.Slot==x.Slot)))
                    throw new InvalidDataException("Unauthorized militia catalogue.");
                militiaCatalogue=c;
            }
        }
        bool ReadCommonResult(string ipc,long save)
        {
            var p=pendingCommon!;var f=new FileInfo(Path.Combine(ipc,"militia-result"));if(!f.Exists)return false;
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
            generation=owner.FinishCommon(id,p,generation,t[1],world,bytes,bytes is null?null:ReadFinanceReceipt(ipc,n),bytes is null?null:ReadCreditSnapshot(ipc,n),bytes is null?null:ReadLifecycle(ipc,n));
            RefreshActiveAccounts();dirty=false;lastSave=n;pendingCommon=null;return true;
        }
    }
}
