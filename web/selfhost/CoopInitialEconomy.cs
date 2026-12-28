using System.Globalization;
using Microsoft.Data.Sqlite;

// M2.1a: immutable genesis accounting, bound to the initial native checkpoint.
// This is NOT a live balance endpoint; until the motor's finance mutations
// participate in the atomic session commit, never use it to authorize spending.
sealed partial class CoopLobby
{
    bool initialEconomyEnabled;
    void MapInitialEconomy(WebApplication app)
    {
        if(Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_INITIAL_ECONOMY")!="1")return;
        initialEconomyEnabled=true;
        using var c=Open();
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS coop_initial_economy(
              campaign_id TEXT PRIMARY KEY REFERENCES bootstrap(campaign_id),
              base_cash INTEGER NOT NULL, imp_cost INTEGER NOT NULL,
              gross INTEGER NOT NULL, common_percent INTEGER NOT NULL,
              treasury INTEGER NOT NULL CHECK(treasury>=0), checkpoint_hash TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS coop_initial_finance_receipt(
              campaign_id TEXT NOT NULL REFERENCES coop_initial_economy(campaign_id),
              ordinal INTEGER NOT NULL, code INTEGER NOT NULL, profile INTEGER NOT NULL,
              minute INTEGER NOT NULL, amount INTEGER NOT NULL, aggregate_after INTEGER NOT NULL,
              PRIMARY KEY(campaign_id,ordinal));
            CREATE TABLE IF NOT EXISTS coop_initial_account(
              campaign_id TEXT NOT NULL REFERENCES coop_initial_economy(campaign_id),
              account TEXT NOT NULL, slot INTEGER NOT NULL, imp_profile INTEGER NOT NULL,
              initial_balance INTEGER NOT NULL CHECK(initial_balance>=0),
              PRIMARY KEY(campaign_id,account), UNIQUE(campaign_id,slot), UNIQUE(campaign_id,imp_profile),
              FOREIGN KEY(campaign_id,account) REFERENCES participant(campaign_id,account));
            """).ExecuteNonQuery();
        CreateCheckpointEconomy(c);
        liveEconomyEnabled=Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_LIVE_ECONOMY")=="1"&&
            Environment.GetEnvironmentVariable("SOURCREAM_COOP_SESSION_PROOF")=="1";
        if(liveEconomyEnabled)app.MapGet("/api/coop/campaigns/{id}/economy",EconomyRead);
        app.MapGet("/api/coop/campaigns/{id}/initial-economy",InitialEconomyRead);
    }

    IResult InitialEconomyRead(HttpContext http,string id)
    {
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        using var c=Open();using var tx=c.BeginTransaction();
        var v=View(c,tx,id,a.Id);if(v is null)return Results.NotFound();
        if(!v.Locked)return Results.Conflict();
        using var q=Cmd(c,tx,"""
            SELECT e.base_cash,e.imp_cost,e.gross,e.common_percent,e.treasury,e.checkpoint_hash,
                   p.initial_balance,p.imp_profile
            FROM coop_initial_economy e JOIN coop_initial_account p ON p.campaign_id=e.campaign_id
            WHERE e.campaign_id=$id AND p.account=$a
            """,("$id",id),("$a",a.Id));
        using var r=q.ExecuteReader();if(!r.Read())return Results.NotFound();
        return Results.Json(new {kind="initial-only",baseCash=r.GetInt64(0),impCost=r.GetInt64(1),
            gross=r.GetInt64(2),commonPercent=r.GetInt32(3),treasury=r.GetInt64(4),
            checkpointHash=r.GetString(5),personal=r.GetInt64(6),impProfile=r.GetInt32(7)});
    }

    void CommitInitialEconomy(SqliteConnection c,SqliteTransaction tx,string id,string ipc,string[] output,
        List<ProfileAssignment> map,string hash)
    {
        if(!initialEconomyEnabled)return;
        var path=Path.Combine(ipc,"initial-economy");
        if(!File.Exists(path)||new FileInfo(path).Length is <=0 or >128)throw new InvalidDataException();
        var fields=File.ReadAllText(path).Split((char[]?)null,StringSplitOptions.RemoveEmptyEntries);
        if(fields.Length!=3||fields.Any(f=>!int.TryParse(f,NumberStyles.None,CultureInfo.InvariantCulture,out _)))
            throw new InvalidDataException();
        int basis=int.Parse(fields[0],CultureInfo.InvariantCulture),cost=int.Parse(fields[1],CultureInfo.InvariantCulture);
        int gross=int.Parse(fields[2],CultureInfo.InvariantCulture);
        var stored=Cmd(c,tx,"SELECT common_percent FROM campaign_economy_options WHERE campaign_id=$id",("$id",id)).ExecuteScalar();
        int percent=stored is long pct?checked((int)pct):25;
        var allocation=CoopInitialAllocation.Calculate(basis,cost,map.Count,percent);
        long net=allocation.Treasury+allocation.Personal.Sum();
        if(allocation.Gross!=gross||output[0]!=$"initial_balance={gross}"||
           !output[map.Count+1].StartsWith($"count={map.Count} balance={net} daymin=",StringComparison.Ordinal)||
           net!=gross-(long)cost*map.Count)
            throw new InvalidDataException("Native initial accounting does not reconcile.");
        Cmd(c,tx,"INSERT INTO coop_initial_economy VALUES($id,$base,$cost,$gross,$pct,$treasury,$hash)",
            ("$id",id),("$base",basis),("$cost",cost),("$gross",gross),("$pct",percent),("$treasury",allocation.Treasury),("$hash",hash)).ExecuteNonQuery();
        var ordered=map.OrderBy(p=>p.Slot).ToArray();
        var receipt=CoopFinanceReceipt.Read(Path.Combine(ipc,"initial-finance.journal"));
        receipt.ValidateBootstrap(basis,cost,ordered.Select(p=>p.Profile).ToArray());
        for(int i=0;i<receipt.Entries.Length;i++)
        {
            var e=receipt.Entries[i];
            Cmd(c,tx,"INSERT INTO coop_initial_finance_receipt VALUES($id,$ordinal,$code,$profile,$minute,$amount,$after)",
                ("$id",id),("$ordinal",i),("$code",e.Code),("$profile",e.Second),("$minute",(long)e.Minute),("$amount",e.Amount),("$after",e.After)).ExecuteNonQuery();
        }
        for(int i=0;i<ordered.Length;i++)
            Cmd(c,tx,"INSERT INTO coop_initial_account VALUES($id,$account,$slot,$profile,$balance)",
                ("$id",id),("$account",ordered[i].Account),("$slot",ordered[i].Slot),("$profile",ordered[i].Profile),("$balance",allocation.Personal[i])).ExecuteNonQuery();
        SeedCheckpointEconomy(c,tx,id,hash,percent,allocation,ordered);
        SeedCreditAccount(c,tx,id,ipc,hash);
    }
}
