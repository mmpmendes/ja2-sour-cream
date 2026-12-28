using Microsoft.Data.Sqlite;
using System.Text.Json;
using System.Globalization;

sealed partial class CoopLobby
{
    bool lifecycleEnabled;
    sealed record NativeDeparture(int Profile,int Slot,string Kind,int Reason,int Status,int Life,int MaxLife,int Deposit,int RefundOrdinal,int Refund);
    sealed record LifeCheckpoint(RosterFrame Frame,NativeDeparture[] Departures,NativeArrival[] Arrivals,string? Turns=null,AidEffect[]? Aid=null);
    sealed record ReconciledDeparture(NativeDeparture Event,string Account,int Days,uint End,int Rate);
    static NativeDeparture[] ParseDepartures(string text)
    {
        if(text.Length>4096)throw new InvalidDataException("Departure data too large.");
        var rows=text.TrimEnd('\r','\n').Split('\n');var head=rows[0].TrimEnd('\r').Split(' ');
        if(head.Length!=2||head[0]!="departures-2"||!int.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out int count)||count<0||count>18||rows.Length!=count+1)
            throw new InvalidDataException("Departure header.");
        List<NativeDeparture> result=[];
        foreach(var row in rows.Skip(1)){
            var x=row.TrimEnd('\r').Split(' ');
            if(x.Length!=10||x[2] is not ("aim" or "merc" or "rpc"))throw new InvalidDataException("Departure row.");
            var d=new NativeDeparture(IntField(x[0],0,199),IntField(x[1],1,2),x[2],IntField(x[3],1,255),IntField(x[4],-8,-6),
                IntField(x[5],1,100),IntField(x[6],1,100),IntField(x[7],0,65535),IntField(x[8],-1,4095),IntField(x[9],0,65535));
            if(d.Status is not (-6 or -8)||d.Life>d.MaxLife||d.Refund>d.Deposit||d.RefundOrdinal<0&&d.Refund!=0)throw new InvalidDataException("Invalid departure.");
            result.Add(d);
        }
        if(result.Select(x=>x.Profile).Distinct().Count()!=result.Count||result.Where(x=>x.RefundOrdinal>=0).Select(x=>x.RefundOrdinal).Distinct().Count()!=result.Count(x=>x.RefundOrdinal>=0))
            throw new InvalidDataException("Duplicate departure/refund.");
        return result.ToArray();
    }

    void CreateLifecycleLedger(SqliteConnection c)
    {
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS coop_lifecycle_death(
              campaign_id TEXT NOT NULL REFERENCES coop_wallet(campaign_id),profile INTEGER NOT NULL,
              slot INTEGER NOT NULL,kind TEXT NOT NULL,generation INTEGER NOT NULL,hash TEXT NOT NULL,
              PRIMARY KEY(campaign_id,profile));
            CREATE TABLE IF NOT EXISTS coop_departure(
              campaign_id TEXT NOT NULL REFERENCES coop_wallet(campaign_id),profile INTEGER NOT NULL,
              slot INTEGER NOT NULL,account TEXT NOT NULL,kind TEXT NOT NULL,reason INTEGER NOT NULL,status INTEGER NOT NULL,
              days INTEGER NOT NULL,contract_end INTEGER NOT NULL,deposit INTEGER NOT NULL,refund INTEGER NOT NULL,rate INTEGER NOT NULL,
              generation INTEGER NOT NULL,hash TEXT NOT NULL,
              PRIMARY KEY(campaign_id,profile,generation),
              FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_observer(
              campaign_id TEXT NOT NULL REFERENCES coop_wallet(campaign_id),account TEXT NOT NULL,
              generation INTEGER NOT NULL,hash TEXT NOT NULL,swept INTEGER NOT NULL CHECK(swept>=0),
              PRIMARY KEY(campaign_id,account),
              FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            """).ExecuteNonQuery();
        if(Convert.ToInt32(Cmd(c,null,"SELECT count(*) FROM pragma_table_info('coop_departure') WHERE name='kind'").ExecuteScalar())==0)
            Cmd(c,null,"ALTER TABLE coop_departure ADD COLUMN kind TEXT NOT NULL DEFAULT 'aim'").ExecuteNonQuery();
        if(Convert.ToInt32(Cmd(c,null,"SELECT count(*) FROM pragma_table_info('coop_departure') WHERE name='rate'").ExecuteScalar())==0)
            Cmd(c,null,"ALTER TABLE coop_departure ADD COLUMN rate INTEGER NOT NULL DEFAULT 0").ExecuteNonQuery();
    }
    ReconciledDeparture[] PrepareDepartures(SqliteConnection c,SqliteTransaction tx,string id,LifeCheckpoint? life,CoopFinanceReceipt receipt)
    {
        if(life==null||life.Departures.Length==0)return [];
        if(!lifecycleEnabled)throw new InvalidDataException();
        var w=ReadWallet(c,tx,id);var accounts=ReadWalletAccounts(c,tx,id,w);
        var recruits=ReadRecruits(c,tx,id);
        var result=new List<ReconciledDeparture>();
        foreach(var d in life.Departures){
            if(life.Frame.Members.Any(m=>m.Profile==d.Profile))throw new InvalidDataException("Departed mercenary still commandable.");
            if(d.Kind=="aim"){
                var prior=recruits.SingleOrDefault(x=>x.Profile==d.Profile&&x.Slot==d.Slot);
                if(prior==null||prior.Deposit!=d.Deposit||!accounts.Any(a=>a.Account==prior.Account&&a.Active))
                    throw new InvalidDataException("Departure is not the former owner's native contract.");
                int expected=d.Status==-8?0:d.Life==d.MaxLife?d.Deposit:(2*d.Deposit*d.Life/d.MaxLife+1)/2;
                if(d.Refund!=expected||(d.Status==-8&&d.RefundOrdinal!=-1)||(d.RefundOrdinal<0&&expected>0))throw new InvalidDataException("Wrong original medical refund.");
                if(d.RefundOrdinal>=0){
                    if(d.RefundOrdinal>=receipt.Entries.Length)throw new InvalidDataException();
                    var e=receipt.Entries[d.RefundOrdinal];
                    if(e.Code!=(d.Life==d.MaxLife?19:20)||e.Second!=d.Profile||e.Amount!=expected)throw new InvalidDataException("Wrong refund receipt.");
                }
                result.Add(new(d,prior.Account,prior.Days,prior.End,0));
            }else if(d.Kind=="rpc"){
                var prior=ReadRpcOwners(c,tx,id).SingleOrDefault(x=>x.Profile==d.Profile&&x.Slot==d.Slot);
                if(!rpcEnabled||prior==null||d.Deposit!=0||d.Refund!=0||d.RefundOrdinal!=-1||!accounts.Any(a=>a.Account==prior.Account&&a.Active))
                    throw new InvalidDataException("Invalid original RPC departure.");
                result.Add(new(d,prior.Account,0,0,prior.Salary));
            }else{
                var prior=ReadCreditOwners(c,tx,id).SingleOrDefault(x=>x.Profile==d.Profile&&x.Slot==d.Slot&&x.Controlled);
                if(prior==null||d.Deposit!=0||d.Refund!=0||d.RefundOrdinal!=-1||!accounts.Any(a=>a.Account==prior.Account&&a.Active))
                    throw new InvalidDataException("Invalid original MERC departure.");
                result.Add(new(d,prior.Account,prior.Days,0,prior.Rate));
            }
        }
        return result.ToArray();
    }
    void CommitDepartures(SqliteConnection c,SqliteTransaction tx,string id,long generation,string nextHash,ReconciledDeparture[] departures)
    {
        foreach(var x in departures){
            var d=x.Event;
            Cmd(c,tx,"INSERT INTO coop_departure(campaign_id,profile,slot,account,kind,reason,status,days,contract_end,deposit,refund,rate,generation,hash) VALUES($id,$p,$s,$a,$kind,$r,$status,$days,$end,$deposit,$refund,$rate,$g,$h)",
                ("$id",id),("$p",d.Profile),("$s",d.Slot),("$a",x.Account),("$kind",d.Kind),("$r",d.Reason),("$status",d.Status),
                ("$days",x.Days),("$end",(long)x.End),("$deposit",d.Deposit),("$refund",d.Refund),("$rate",x.Rate),("$g",checked(generation+1)),("$h",nextHash)).ExecuteNonQuery();
            if(d.Kind=="aim"){
                if(Cmd(c,tx,"DELETE FROM coop_recruit WHERE campaign_id=$id AND profile=$p AND account=$a AND slot=$s",
                    ("$id",id),("$p",d.Profile),("$a",x.Account),("$s",d.Slot)).ExecuteNonQuery()!=1)throw new InvalidDataException();
                Cmd(c,tx,"UPDATE coop_contract_offer SET status='stale' WHERE campaign_id=$id AND profile=$p AND status='pending'",("$id",id),("$p",d.Profile)).ExecuteNonQuery();
            }else if(d.Kind=="rpc"){
                if(Cmd(c,tx,"DELETE FROM coop_rpc_owner WHERE campaign_id=$id AND profile=$p AND account=$a AND slot=$s",
                    ("$id",id),("$p",d.Profile),("$a",x.Account),("$s",d.Slot)).ExecuteNonQuery()!=1)throw new InvalidDataException();
            }else if(Cmd(c,tx,"UPDATE coop_credit_owner SET controlled=0 WHERE campaign_id=$id AND profile=$p AND account=$a AND slot=$s AND controlled=1",
                ("$id",id),("$p",d.Profile),("$a",x.Account),("$s",d.Slot)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        }
    }
    bool IsConfirmedDead(SqliteConnection c,SqliteTransaction tx,string id,int profile)=>
        lifecycleEnabled&&Cmd(c,tx,"SELECT 1 FROM coop_lifecycle_death WHERE campaign_id=$id AND profile=$p",("$id",id),("$p",profile)).ExecuteScalar()!=null;
    ProfileAssignment[] LifecycleProfiles(SqliteConnection c,SqliteTransaction tx,string id)
    {
        var raw=Cmd(c,tx,"SELECT profile_map FROM bootstrap WHERE campaign_id=$id AND status='checkpoint'",("$id",id)).ExecuteScalar() as string;
        var profiles=raw==null?null:JsonSerializer.Deserialize<ProfileAssignment[]>(raw,Json);
        if(profiles is null||profiles.Length!=2||profiles.Select(x=>x.Profile).Distinct().Count()!=2||
            profiles.Select(x=>x.Account).Distinct().Count()!=2)throw new InvalidDataException("Lifecycle roster identity.");
        return profiles;
    }
    // Called after the real journal/business operation updated the wallet, but
    // before the enclosing checkpoint transaction is committed. A death is a
    // sticky native profile tombstone, not an inference from disappearance.
    void CommitLifecycle(SqliteConnection c,SqliteTransaction tx,string id,long generation,string nextHash,CoopFinanceReceipt? receipt,LifeCheckpoint? life)
    {
        if(!lifecycleEnabled){if(life!=null)throw new InvalidDataException();return;}
        if(life==null||receipt==null)throw new InvalidDataException("Missing lifecycle snapshot.");
        var frame=life.Frame;
        foreach(var d in life.Departures)if(Cmd(c,tx,"SELECT 1 FROM coop_departure WHERE campaign_id=$id AND profile=$p AND generation=$g AND hash=$h",("$id",id),("$p",d.Profile),("$g",checked(generation+1)),("$h",nextHash)).ExecuteScalar()==null)throw new InvalidDataException("Departure not reconciled.");
        var profiles=LifecycleProfiles(c,tx,id);
        ValidateRoster(c,tx,id,frame,profiles);
        CommitArrivals(c,tx,id,generation,nextHash,life);
        CommitTurns(c,tx,id,generation,nextHash,life.Turns);
        CommitAid(c,tx,id,generation,nextHash,life);
        var w=ReadWallet(c,tx,id);
        CheckWalletCheckpoint(w,checked(generation+1),nextHash);
        var accounts=ReadWalletAccounts(c,tx,id,w);
        using(var q=Cmd(c,tx,"SELECT profile,slot,kind FROM coop_lifecycle_death WHERE campaign_id=$id",("$id",id)))
        using(var r=q.ExecuteReader()){
            while(r.Read()){
                if(!frame.Members.Any(m=>m.Profile==r.GetInt32(0)&&m.Slot==r.GetInt32(1)&&m.Kind==r.GetString(2)&&m.State=="dead"))
                    throw new InvalidDataException("Original death cannot be reversed or transferred.");
            }
        }
        foreach(var m in frame.Members.Where(m=>m.State=="dead")){
            Cmd(c,tx,"INSERT INTO coop_lifecycle_death VALUES($id,$p,$s,$k,$g,$h) ON CONFLICT(campaign_id,profile) DO NOTHING",
                ("$id",id),("$p",m.Profile),("$s",m.Slot),("$k",m.Kind),("$g",w.Generation),("$h",nextHash)).ExecuteNonQuery();
            Cmd(c,tx,"UPDATE coop_contract_offer SET status='stale' WHERE campaign_id=$id AND profile=$p AND status='pending'",("$id",id),("$p",m.Profile)).ExecuteNonQuery();
            if(commonEnabled)Cmd(c,tx,"UPDATE coop_common_proposal SET status='stale',generation=$g WHERE campaign_id=$id AND actor=$p AND status='pending'",("$id",id),("$p",m.Profile),("$g",w.Generation)).ExecuteNonQuery();
        }
        foreach(var a in accounts){
            var team=frame.Members.Where(m=>m.Slot==a.Slot).ToArray();
            var imp=team.Single(m=>m.Kind=="imp");
            bool eliminated=imp.State=="dead"&&team.All(m=>m.State=="dead");
            var marked=Cmd(c,tx,"SELECT 1 FROM coop_observer WHERE campaign_id=$id AND account=$a",("$id",id),("$a",a.Account)).ExecuteScalar()!=null;
            if(!a.Active){
                if(!marked||!eliminated)throw new InvalidDataException("Observer state not reconciled.");
                continue;
            }
            if(marked)throw new InvalidDataException("Observer cannot become active again.");
            if(!eliminated)continue;
            // Do not infer settlement of a departed player's MERC debts or
            // allocate income across the wrong active set in a mixed event
            // checkpoint. These cases require ordered business events.
            if(receipt.Entries.Any(e=>e.Code is not (19 or 20))||ReadCreditOwners(c,tx,id).Any(x=>x.Account==a.Account&&x.Days>0))
                throw new InvalidDataException("Observer transition has unresolved original financial events.");
            if(Cmd(c,tx,"UPDATE coop_wallet_account SET active=0,balance=0 WHERE campaign_id=$id AND account=$a AND active=1 AND balance=$amount",
                ("$id",id),("$a",a.Account),("$amount",a.Balance)).ExecuteNonQuery()!=1)throw new InvalidDataException();
            Cmd(c,tx,"UPDATE coop_wallet SET treasury=treasury+$amount WHERE campaign_id=$id",("$amount",a.Balance),("$id",id)).ExecuteNonQuery();
            Cmd(c,tx,"INSERT INTO coop_observer VALUES($id,$a,$g,$h,$amount)",
                ("$id",id),("$a",a.Account),("$g",w.Generation),("$h",nextHash),("$amount",a.Balance)).ExecuteNonQuery();
            if(commonEnabled)Cmd(c,tx,"UPDATE coop_common_proposal SET status='stale',generation=$g WHERE campaign_id=$id AND status='pending'",
                ("$id",id),("$g",w.Generation)).ExecuteNonQuery();
            Cmd(c,tx,"UPDATE coop_contract_offer SET status='stale' WHERE campaign_id=$id AND status='pending' AND (owner=$a OR recipient=$a)",
                ("$id",id),("$a",a.Account)).ExecuteNonQuery();
        }
        ReadWalletAccounts(c,tx,id,ReadWallet(c,tx,id));
    }
    string[] ActiveAccounts(string id,ProfileAssignment[] profiles)
    {
        if(!lifecycleEnabled)return profiles.Select(x=>x.Account).ToArray();
        using var c=Open();using var tx=c.BeginTransaction();
        var w=ReadWallet(c,tx,id);var all=ReadWalletAccounts(c,tx,id,w);
        if(!all.Select(x=>x.Account).OrderBy(x=>x).SequenceEqual(profiles.Select(x=>x.Account).OrderBy(x=>x)))throw new InvalidDataException();
        foreach(var a in all){
            bool observer=Cmd(c,tx,"SELECT 1 FROM coop_observer WHERE campaign_id=$id AND account=$a",("$id",id),("$a",a.Account)).ExecuteScalar()!=null;
            if(a.Active==observer)throw new InvalidDataException("Observer ledger mismatch.");
        }
        return all.Where(x=>x.Active).Select(x=>x.Account).ToArray();
    }
    sealed partial class SessionWorker
    {
        bool lifecycleTracking;
        HashSet<string>? activeAccounts;
        bool IsActive(string account)=>activeAccounts?.Contains(account)??true;
        int ActiveRequired=>activeAccounts?.Count??profiles.Length;
        int ActiveOnline=>present.Keys.Count(IsActive);
        bool AllActivePresent=>ActiveRequired>0&&ActiveOnline==ActiveRequired;
        void RefreshActiveAccounts()
        {
            if(!lifecycleTracking)return;
            var next=owner.ActiveAccounts(id,profiles).ToHashSet();
            // Pause when a participant becomes an observer: the remaining
            // active players must expressly request advancement again.
            if(activeAccounts!=null&&!activeAccounts.SetEquals(next)){
                foreach(var k in speeds.Keys.ToArray())speeds[k]=0;
                granted=false;
            }
            activeAccounts=next;
        }
        LifeCheckpoint? ReadLifecycle(string ipc,long save)
        {
            if(!lifecycleTracking)return null;
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.lifecycle"));
            if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >16384)throw new InvalidDataException("Missing lifecycle snapshot.");
            var text=File.ReadAllText(f.FullName);
            if(moveTracking&&!text.StartsWith("roster-2 ",StringComparison.Ordinal))throw new InvalidDataException("Checkpoint route snapshot missing.");
            var frame=ParseRoster(text);
            if(frame.Save!=save||frame.Revision!=1)throw new InvalidDataException("Stale lifecycle snapshot.");
            if(inventoryTracking)ReadInventoryCheckpoint(ipc,save,frame);
            var departures=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.departures"));
            if(!departures.Exists||departures.LinkTarget!=null||departures.Length is <=0 or >4096)throw new InvalidDataException("Missing departure snapshot.");
            return new(frame,ParseDepartures(File.ReadAllText(departures.FullName)),ReadArrivals(ipc,save),ReadRoundCheckpoint(ipc,save),ReadAidJournal(ipc,save));
        }
    }
}
