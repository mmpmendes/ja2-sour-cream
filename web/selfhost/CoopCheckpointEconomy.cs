using Microsoft.Data.Sqlite;

// M2.1b restricted live checkpoint proof. All money changes are received
// from the native finance journal. Only autonomous mine income is classified
// here; unknown business actions fail closed. No client can create a receipt.
sealed partial class CoopLobby
{
    bool liveEconomyEnabled;
    sealed record WalletState(long Generation,string Hash,int Aggregate,int Percent,long Treasury);
    sealed record WalletAccount(int Slot,string Account,long Balance,bool Active);

    internal static void CreateCheckpointEconomy(SqliteConnection c)
    {
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS coop_wallet(
              campaign_id TEXT PRIMARY KEY REFERENCES coop_initial_economy(campaign_id),
              generation INTEGER NOT NULL, hash TEXT NOT NULL, aggregate INTEGER NOT NULL CHECK(aggregate>=0),
              common_percent INTEGER NOT NULL CHECK(common_percent BETWEEN 0 AND 100), treasury INTEGER NOT NULL CHECK(treasury>=0));
            CREATE TABLE IF NOT EXISTS coop_wallet_account(
              campaign_id TEXT NOT NULL REFERENCES coop_wallet(campaign_id),
              account TEXT NOT NULL, slot INTEGER NOT NULL, balance INTEGER NOT NULL CHECK(balance>=0),
              active INTEGER NOT NULL CHECK(active IN (0,1)),
              PRIMARY KEY(campaign_id,account), UNIQUE(campaign_id,slot),
              FOREIGN KEY(campaign_id,account) REFERENCES coop_initial_account(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_wallet_event(
              campaign_id TEXT NOT NULL REFERENCES coop_wallet(campaign_id),
              generation INTEGER NOT NULL, ordinal INTEGER NOT NULL, code INTEGER NOT NULL,
              second INTEGER NOT NULL, minute INTEGER NOT NULL, amount INTEGER NOT NULL,
              aggregate_after INTEGER NOT NULL, treasury_delta INTEGER NOT NULL,
              PRIMARY KEY(campaign_id,generation,ordinal));
            CREATE TABLE IF NOT EXISTS coop_wallet_transfer(
              campaign_id TEXT NOT NULL, account TEXT NOT NULL, request_id TEXT NOT NULL,
              epoch INTEGER NOT NULL, expected_generation INTEGER NOT NULL, destination_slot INTEGER NOT NULL,
              amount INTEGER NOT NULL CHECK(amount>0), generation INTEGER NOT NULL,
              PRIMARY KEY(campaign_id,account,request_id),
              FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_wallet_share(
              campaign_id TEXT NOT NULL, generation INTEGER NOT NULL, ordinal INTEGER NOT NULL,
              account TEXT NOT NULL, amount INTEGER NOT NULL,
              PRIMARY KEY(campaign_id,generation,ordinal,account),
              FOREIGN KEY(campaign_id,generation,ordinal) REFERENCES coop_wallet_event(campaign_id,generation,ordinal),
              FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            """).ExecuteNonQuery();
    }

    void SeedCheckpointEconomy(SqliteConnection c,SqliteTransaction tx,string id,string hash,int percent,
        CoopInitialAllocation allocation,ProfileAssignment[] ordered)
    {
        long aggregate=allocation.Treasury+allocation.Personal.Sum();
        Cmd(c,tx,"INSERT INTO coop_wallet VALUES($id,0,$hash,$aggregate,$pct,$treasury)",
            ("$id",id),("$hash",hash),("$aggregate",aggregate),("$pct",percent),("$treasury",allocation.Treasury)).ExecuteNonQuery();
        for(int i=0;i<ordered.Length;i++)
            Cmd(c,tx,"INSERT INTO coop_wallet_account VALUES($id,$a,$s,$b,1)",
                ("$id",id),("$a",ordered[i].Account),("$s",ordered[i].Slot),("$b",allocation.Personal[i])).ExecuteNonQuery();
    }

    static WalletState ReadWallet(SqliteConnection c,SqliteTransaction tx,string id)
    {
        using var q=Cmd(c,tx,"SELECT generation,hash,aggregate,common_percent,treasury FROM coop_wallet WHERE campaign_id=$id",("$id",id));
        using var r=q.ExecuteReader();
        if(!r.Read())throw new InvalidDataException("No cooperative wallet for this checkpoint.");
        return new(r.GetInt64(0),r.GetString(1),checked((int)r.GetInt64(2)),r.GetInt32(3),r.GetInt64(4));
    }
    static WalletAccount[] ReadWalletAccounts(SqliteConnection c,SqliteTransaction tx,string id,WalletState state)
    {
        List<WalletAccount> wallets=[];
        using var q=Cmd(c,tx,"SELECT slot,account,balance,active FROM coop_wallet_account WHERE campaign_id=$id ORDER BY slot",("$id",id));
        using var r=q.ExecuteReader();
        while(r.Read())wallets.Add(new(r.GetInt32(0),r.GetString(1),r.GetInt64(2),r.GetInt32(3)==1));
        if(wallets.Count is <2 or >10||wallets.Any(w=>w.Balance<0||(!w.Active&&w.Balance!=0))||
           state.Treasury<0||state.Treasury+wallets.Sum(w=>w.Balance)!=state.Aggregate)throw new InvalidDataException("Unreconciled wallet.");
        return wallets.ToArray();
    }
    static void CheckWalletCheckpoint(WalletState w,long generation,string hash)
    {
        if(w.Generation!=generation||w.Hash!=hash)throw new InvalidDataException("Wallet/checkpoint mismatch.");
    }
    int? EconomyStart(SqliteConnection c,SqliteTransaction tx,string id,long generation,string hash)
    {
        if(!liveEconomyEnabled)return null;
        var wallet=ReadWallet(c,tx,id);
        CheckWalletCheckpoint(wallet,generation,hash);
        ReadWalletAccounts(c,tx,id,wallet);
        return wallet.Aggregate;
    }

    // Invoked INSIDE the native checkpoint transaction, before moving its
    // generation/hash. Every original transaction must reconcile; a worker
    // that emits an unsupported event is stopped without committing its save.
    sealed record CashDeposit(string Account,int Profile,int Amount);
    void CommitEconomy(SqliteConnection c,SqliteTransaction tx,string id,long generation,string nextHash,CoopFinanceReceipt? receipt,LifeCheckpoint? life=null,CashDeposit? deposit=null)
    {
        if(!liveEconomyEnabled){if(receipt!=null)throw new InvalidDataException();return;}
        if(receipt is null)throw new InvalidDataException("Missing native finance journal.");
        var departed=PrepareDepartures(c,tx,id,life,receipt);
        var refunds=departed.Where(x=>x.Event.RefundOrdinal>=0).ToDictionary(x=>x.Event.RefundOrdinal,x=>x.Account);
        if(deposit is {} d){
            if(refunds.Count!=0||receipt.Entries.Length!=1||receipt.Entries[0] is not {Code:27} e||e.Second!=d.Profile||e.Amount!=d.Amount||d.Amount<=0)throw new InvalidDataException("Unreconciled cash deposit.");
            ApplyEconomyReceipt(c,tx,id,generation,nextHash,receipt,refunds,d.Account);
        }else{
            var employers=rpcSalaryEnabled?ReadRpcOwners(c,tx,id).Where(x=>x.Salary>0).ToDictionary(x=>x.Profile,x=>new RpcPayrollEmployer(x.Account,x.Salary)):null;
            ApplyEconomyReceipt(c,tx,id,generation,nextHash,receipt,refunds,rpcSalaryAccounts:employers);
        }
        CommitDepartures(c,tx,id,generation,nextHash,departed);
    }
    internal static void ApplyEconomyReceipt(SqliteConnection c,SqliteTransaction tx,string id,long generation,string nextHash,CoopFinanceReceipt receipt,IReadOnlyDictionary<int,string>? refunds=null,string? depositAccount=null,IReadOnlyDictionary<int,RpcPayrollEmployer>? rpcSalaryAccounts=null)
    {
        var state=ReadWallet(c,tx,id);
        var previousHash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND generation=$g",("$id",id),("$g",generation)).ExecuteScalar() as string;
        if(previousHash is null)throw new InvalidDataException();
        CheckWalletCheckpoint(state,generation,previousHash);
        var wallets=ReadWalletAccounts(c,tx,id,state);
        if(receipt.Before!=state.Aggregate)throw new InvalidDataException("Finance baseline mismatch.");
        long nextGeneration=checked(generation+1), treasury=state.Treasury;
        var active=wallets.Where(w=>w.Active).ToArray();
        for(int i=0;i<receipt.Entries.Length;i++)
        {
            var e=receipt.Entries[i];
            var medical=refunds!=null&&refunds.ContainsKey(i);
            if(medical||depositAccount!=null){
                var receiver=medical?refunds![i]:depositAccount!;
                if((medical?e.Code is not (19 or 20)||e.Amount<0:e.Code!=27||e.Amount<=0||receipt.Entries.Length!=1)||!active.Any(a=>a.Account==receiver))throw new InvalidDataException("Invalid individual finance receiver.");
                Cmd(c,tx,"INSERT INTO coop_wallet_event VALUES($id,$g,$n,$code,$second,$minute,$amount,$after,0)",
                    ("$id",id),("$g",nextGeneration),("$n",i),("$code",e.Code),("$second",e.Second),("$minute",(long)e.Minute),("$amount",e.Amount),("$after",e.After)).ExecuteNonQuery();
                if(Cmd(c,tx,"UPDATE coop_wallet_account SET balance=balance+$v WHERE campaign_id=$id AND account=$a AND active=1",
                    ("$v",e.Amount),("$id",id),("$a",receiver)).ExecuteNonQuery()!=1)throw new InvalidDataException();
                Cmd(c,tx,"INSERT INTO coop_wallet_share VALUES($id,$g,$n,$a,$v)",("$id",id),("$g",nextGeneration),("$n",i),("$a",receiver),("$v",e.Amount)).ExecuteNonQuery();
                continue;
            }
            if(e.Code==CoopFinanceReceipt.NpcPayment&&rpcSalaryAccounts!=null&&rpcSalaryAccounts.TryGetValue(e.Second,out var employer)){
                // PAYMENT_TO_NPC also represents a helicopter charge in
                // the original game. Only an explicitly verified paid RPC
                // owner may be charged here; never draw on common funds.
                var debit=-(long)e.Amount;
                if(!IsPaidRpcCandidate(e.Second)||e.Amount>=0||employer.DailySalary<=0||debit%employer.DailySalary!=0||debit>3L*employer.DailySalary||!active.Any(a=>a.Account==employer.Account))
                    throw new InvalidDataException("Invalid original RPC salary.");
                if(Cmd(c,tx,"UPDATE coop_wallet_account SET balance=balance-$v WHERE campaign_id=$id AND account=$a AND active=1 AND balance>=$v",
                    ("$v",debit),("$id",id),("$a",employer.Account)).ExecuteNonQuery()!=1)
                    throw new InvalidDataException("Original RPC salary exceeded the owner's personal balance.");
                Cmd(c,tx,"INSERT INTO coop_wallet_event VALUES($id,$g,$n,$code,$second,$minute,$amount,$after,0)",
                    ("$id",id),("$g",nextGeneration),("$n",i),("$code",e.Code),("$second",e.Second),("$minute",(long)e.Minute),("$amount",e.Amount),("$after",e.After)).ExecuteNonQuery();
                Cmd(c,tx,"INSERT INTO coop_wallet_share VALUES($id,$g,$n,$a,$v)",
                    ("$id",id),("$g",nextGeneration),("$n",i),("$a",employer.Account),("$v",e.Amount)).ExecuteNonQuery();
                continue;
            }
            if(e.Code is not (CoopFinanceReceipt.GoldMine or CoopFinanceReceipt.SilverMine)||e.Second!=0||e.Amount<=0)
                throw new InvalidDataException("Unsupported native finance business action.");
            var share=CoopInitialAllocation.Split(e.Amount,active.Length,state.Percent);
            treasury=checked(treasury+share.Treasury);
            Cmd(c,tx,"INSERT INTO coop_wallet_event VALUES($id,$g,$n,$code,$second,$minute,$amount,$after,$td)",
                ("$id",id),("$g",nextGeneration),("$n",i),("$code",e.Code),("$second",e.Second),("$minute",(long)e.Minute),
                ("$amount",e.Amount),("$after",e.After),("$td",share.Treasury)).ExecuteNonQuery();
            for(int j=0;j<active.Length;j++)
            {
                var a=active[j];
                if(Cmd(c,tx,"UPDATE coop_wallet_account SET balance=balance+$v WHERE campaign_id=$id AND account=$a AND active=1",
                    ("$v",share.Shares[j]),("$id",id),("$a",a.Account)).ExecuteNonQuery()!=1)throw new InvalidDataException();
                Cmd(c,tx,"INSERT INTO coop_wallet_share VALUES($id,$g,$n,$a,$v)",
                    ("$id",id),("$g",nextGeneration),("$n",i),("$a",a.Account),("$v",share.Shares[j])).ExecuteNonQuery();
            }
        }
        if(Cmd(c,tx,"UPDATE coop_wallet SET generation=$g,hash=$h,aggregate=$sum,treasury=$t WHERE campaign_id=$id AND generation=$old",
            ("$g",nextGeneration),("$h",nextHash),("$sum",receipt.After),("$t",treasury),("$id",id),("$old",generation)).ExecuteNonQuery()!=1)
            throw new InvalidDataException();
        ReadWalletAccounts(c,tx,id,ReadWallet(c,tx,id)); // final conservation guard
    }

    IResult EconomyRead(HttpContext http,string id)
    {
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        using var c=Open();using var tx=c.BeginTransaction();
        var view=View(c,tx,id,a.Id);if(view is null)return Results.NotFound();
        if(!view.Locked)return Results.Conflict();
        try
        {
            var w=ReadWallet(c,tx,id);var personal=ReadWalletAccounts(c,tx,id,w).SingleOrDefault(x=>x.Account==a.Id);
            if(personal is null)return Results.NotFound();
            using var q=Cmd(c,tx,"SELECT generation,hash FROM session_runtime WHERE campaign_id=$id",("$id",id));
            using var r=q.ExecuteReader();
            if(r.Read())CheckWalletCheckpoint(w,r.GetInt64(0),r.GetString(1));
            else {
                r.Close();
                var genesis=Cmd(c,tx,"SELECT hash FROM bootstrap WHERE campaign_id=$id AND status='checkpoint'",("$id",id)).ExecuteScalar() as string;
                if(genesis is null)throw new InvalidDataException();
                CheckWalletCheckpoint(w,0,genesis);
            }
            // The balance comes exclusively from the last committed checkpoint.
            return Results.Json(new {kind="checkpoint",generation=w.Generation,checkpointHash=w.Hash,
                commonPercent=w.Percent,treasury=w.Treasury,personal=personal.Balance,active=personal.Active});
        }
        catch(InvalidDataException){return Results.Conflict();}
    }
}
