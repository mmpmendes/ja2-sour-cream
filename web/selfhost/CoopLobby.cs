using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Data.Sqlite;

// This database stores only lobby state. Authority, IMP creation and campaign
// checkpoints will belong to the native worker; a locked roster is not a game.
sealed partial class CoopLobby
{
    readonly AccountStore accounts;
    readonly string connection;
    const int InitialPlayers = 2;
    const int MaxCampaigns = 128;
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    { UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow };

    readonly string datasetVersion;
    readonly Func<bool> datasetValid;
    public CoopLobby(string state, AccountStore accounts, string datasetVersion, Func<bool> datasetValid)
    {
        this.accounts = accounts;
        this.datasetVersion=datasetVersion;this.datasetValid=datasetValid;
        this.statePath = state;
        var path = Path.Combine(state, "coop-lobby.sqlite3");
        if (File.Exists(path) && (File.GetAttributes(path) & (FileAttributes.ReparsePoint | FileAttributes.Device)) != 0)
            throw new IOException("Invalid lobby store.");
        connection = new SqliteConnectionStringBuilder { DataSource=path, ForeignKeys=true, DefaultTimeout=5 }.ToString();
        using var c = Open();
        Cmd(c,null,"""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS campaign(
              id TEXT PRIMARY KEY, creator TEXT NOT NULL, request_id TEXT NOT NULL,
              name TEXT NOT NULL, capacity INTEGER NOT NULL CHECK(capacity BETWEEN 2 AND 10),
              locked INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0,1)),
              revision INTEGER NOT NULL DEFAULT 1, UNIQUE(creator,request_id));
            CREATE TABLE IF NOT EXISTS campaign_economy_options(
              campaign_id TEXT PRIMARY KEY REFERENCES campaign(id),
              common_percent INTEGER NOT NULL CHECK(common_percent BETWEEN 0 AND 100));
            CREATE TABLE IF NOT EXISTS participant(
              campaign_id TEXT NOT NULL REFERENCES campaign(id), account TEXT NOT NULL,
              name TEXT NOT NULL, slot INTEGER NOT NULL CHECK(slot BETWEEN 1 AND 10),
              status TEXT NOT NULL CHECK(status IN ('invited','joined','ready')),
              PRIMARY KEY(campaign_id,account), UNIQUE(campaign_id,slot));
            CREATE TABLE IF NOT EXISTS lobby_operation(
              campaign_id TEXT NOT NULL REFERENCES campaign(id), actor TEXT NOT NULL,
              request_id TEXT NOT NULL, action TEXT NOT NULL, payload TEXT NOT NULL,
              PRIMARY KEY(campaign_id,actor,request_id));
            """).ExecuteNonQuery();
    }

    public void Map(WebApplication app)
    {
        MapBootstrapProof(app);
        MapCommunications(app);
        app.MapGet("/coop", (HttpContext http) => Browser(http,false) is null ? Results.Unauthorized() :
            Results.Content(Resource("coop.html"),"text/html; charset=utf-8"));
        app.MapGet("/coop/lobby.mjs", (HttpContext http) => Browser(http,false) is null ? Results.Unauthorized() :
            Results.Content(Resource("coop.mjs"),"text/javascript; charset=utf-8"));
        app.MapGet("/coop/lobby.css", (HttpContext http) => Browser(http,false) is null ? Results.Unauthorized() :
            Results.Content(Resource("coop.css"),"text/css; charset=utf-8"));
        app.MapGet("/api/coop/campaigns", (HttpContext http) =>
        {
            var a=Browser(http,true); if (a is null) return Results.StatusCode(403);
            using var c=Open();
            using var tx=c.BeginTransaction();
            List<string> ids=[];
            using (var q=Cmd(c,tx,"SELECT campaign_id FROM participant WHERE account=$a ORDER BY campaign_id",("$a",a.Id)))
            using (var r=q.ExecuteReader()) while(r.Read()) ids.Add(r.GetString(0));
            var views=ids.Select(id=>View(c,tx,id,a.Id)).ToArray();
            tx.Commit();
            if(parallelLiveEnabled)return Results.Json(new { campaigns=views, impCreation=bootstrapEnabled, sessionProof=sessionSupervisor is not null, replicaProof=projectionEnabled, initialEconomy=initialEconomyEnabled, communications=communicationsEnabled,parallelContext=true });
            return Results.Json(new { campaigns=views, impCreation=bootstrapEnabled, sessionProof=sessionSupervisor is not null, replicaProof=projectionEnabled, initialEconomy=initialEconomyEnabled, communications=communicationsEnabled });
        });
        app.MapPost("/api/coop/campaigns", (Delegate)Create);
        app.MapPost("/api/coop/campaigns/{id}/invite", (HttpContext http,string id) => Change(http,id,"invite"));
        app.MapPost("/api/coop/campaigns/{id}/withdraw", (HttpContext http,string id) => Change(http,id,"withdraw"));
        app.MapPost("/api/coop/campaigns/{id}/accept", (HttpContext http,string id) => Change(http,id,"accept"));
        app.MapPost("/api/coop/campaigns/{id}/decline", (HttpContext http,string id) => Change(http,id,"decline"));
        app.MapPost("/api/coop/campaigns/{id}/ready", (HttpContext http,string id) => Change(http,id,"ready"));
        app.MapPost("/api/coop/campaigns/{id}/lock", (HttpContext http,string id) => Change(http,id,"lock"));
    }

    AccountStore.Account? Browser(HttpContext http,bool requireHeader)
    {
        if (http.Items["account"] is not AccountStore.Account a || http.Items["legacy-basic"] is true ||
            accounts.Authenticate(http)?.Id != a.Id ||
            (requireHeader && http.Request.Headers["X-SourCream-Account"] != a.Id)) return null;
        return a;
    }
    bool WriteAllowed(HttpContext http) => accounts.AllowBrowserWrite(http.Request) && Browser(http,true) is not null;
    static bool ValidName(string? name) => name is { Length:>0 and <=64 } && name.Trim()==name && !name.Any(char.IsControl);
    static bool ValidId(string? id) => id is { Length:32 } && Guid.TryParseExact(id,"N",out _);
    static async Task<Input?> Body(HttpRequest r)
    {
        if (!r.HasJsonContentType() || r.ContentLength>1024) return null;
        var bytes=new byte[1025];
        var n=await r.Body.ReadAtLeastAsync(bytes,bytes.Length,false,r.HttpContext.RequestAborted);
        if(n>1024) return null;
        try { return JsonSerializer.Deserialize<Input>(bytes.AsSpan(0,n),Json); }
        catch(JsonException) { return null; }
    }

    async Task<IResult> Create(HttpContext http)
    {
        if(!WriteAllowed(http)) return Results.StatusCode(403);
        var input=await Body(http.Request);
        if(input is null || !ValidId(input.RequestId) || !ValidName(input.Name) || input.Username!=null || input.Ready!=null ||
            input.CommonPercent is <0 or >100 || (!initialEconomyEnabled && input.CommonPercent!=null))
            return Results.BadRequest();
        using var c=Open(); using var tx=c.BeginTransaction(deferred:false);
        var a=Browser(http,true); if(a is null) return Results.StatusCode(403);
        string? existing=null; string? name=null;
        using(var q=Cmd(c,tx,"SELECT id,name FROM campaign WHERE creator=$a AND request_id=$r",("$a",a.Id),("$r",input.RequestId!)))
        using(var r=q.ExecuteReader()) if(r.Read()) { existing=r.GetString(0);name=r.GetString(1); }
        if(existing!=null)
        {
            var saved=View(c,tx,existing,a.Id);
            if(name!=input.Name||(saved?.CommonPercent is int previous ? previous!=(input.CommonPercent??25) : input.CommonPercent!=null))
                return Results.Conflict();
            return Results.Json(View(c,tx,existing,a.Id));
        }
        if((long)Cmd(c,tx,"SELECT count(*) FROM campaign").ExecuteScalar()!>=MaxCampaigns ||
           (long)Cmd(c,tx,"SELECT count(*) FROM campaign WHERE creator=$a",("$a",a.Id)).ExecuteScalar()!>=16)
            return Results.StatusCode(429);
        var id=Guid.NewGuid().ToString("N");
        Cmd(c,tx,"INSERT INTO campaign(id,creator,request_id,name,capacity) VALUES($id,$a,$r,$n,$cap)",
            ("$id",id),("$a",a.Id),("$r",input.RequestId!),("$n",input.Name!),("$cap",InitialPlayers)).ExecuteNonQuery();
        if(initialEconomyEnabled)
            Cmd(c,tx,"INSERT INTO campaign_economy_options VALUES($id,$pct)",("$id",id),("$pct",input.CommonPercent??25)).ExecuteNonQuery();
        Cmd(c,tx,"INSERT INTO participant VALUES($id,$a,$n,1,'joined')",("$id",id),("$a",a.Id),("$n",a.Username)).ExecuteNonQuery();
        var result=View(c,tx,id,a.Id); tx.Commit();
        return Results.Json(result,statusCode:201);
    }

    async Task<IResult> Change(HttpContext http,string id,string action)
    {
        if(!WriteAllowed(http)) return Results.StatusCode(403);
        if(!ValidId(id)) return Results.NotFound();
        var input=await Body(http.Request);
        if(input is null || input.Name!=null || input.CommonPercent!=null || !ValidId(input.RequestId) ||
            (action is "invite" or "withdraw" ? !ValidName(input.Username) || input.Ready!=null : input.Username!=null) ||
            (action=="ready" ? input.Ready==null : input.Ready!=null)) return Results.BadRequest();
        using var c=Open(); using var tx=c.BeginTransaction(deferred:false);
        var a=Browser(http,true); if(a is null) return Results.StatusCode(403);
        // The idempotency key is scoped to the authenticated actor and campaign.
        // Old retries never repeat a committed mutation, even after restart.
        var payload=JsonSerializer.Serialize(input,Json);
        string? recordedAction=null,recordedPayload=null;
        using(var q=Cmd(c,tx,"SELECT action,payload FROM lobby_operation WHERE campaign_id=$id AND actor=$a AND request_id=$r",
            ("$id",id),("$a",a.Id),("$r",input.RequestId!)))
        using(var r=q.ExecuteReader()) if(r.Read()) {recordedAction=r.GetString(0);recordedPayload=r.GetString(1);}
        var view=View(c,tx,id,a.Id);
        if(recordedAction!=null)
        {
            if(recordedAction!=action || recordedPayload!=payload) return Results.Conflict();
            return view is null ? Results.NoContent() : Results.Json(view);
        }
        if(view is null) return Results.NotFound();
        if((long)Cmd(c,tx,"SELECT count(*) FROM lobby_operation WHERE campaign_id=$id AND actor=$a",
            ("$id",id),("$a",a.Id)).ExecuteScalar()!>=1024) return Results.StatusCode(429);
        var self=view.Members.Single(x=>x.IsYou);
        if(view.Locked)
        {
            if(action!="lock" || !view.IsCreator) return Results.Conflict();
            RecordOperation(c,tx,id,a.Id,input.RequestId!,action,payload);
            tx.Commit(); return Results.Json(view);
        }
        bool changed;
        switch(action)
        {
            case "invite":
                if(!view.IsCreator) return Results.StatusCode(403);
                var target=accounts.FindActiveByUsername(input.Username);
                if(target is null || target.Id==a.Id) return Results.Conflict();
                var existing=Cmd(c,tx,"SELECT status FROM participant WHERE campaign_id=$id AND account=$a",("$id",id),("$a",target.Id)).ExecuteScalar();
                if(existing!=null) {changed=false;break;}
                if(view.Members.Length>=view.Capacity) return Results.Conflict();
                var slot=Enumerable.Range(1,view.Capacity).First(n=>!view.Members.Any(m=>m.Slot==n));
                Cmd(c,tx,"INSERT INTO participant VALUES($id,$a,$n,$s,'invited')",
                    ("$id",id),("$a",target.Id),("$n",target.Username),("$s",slot)).ExecuteNonQuery();
                changed=true; break;
            case "withdraw":
                if(!view.IsCreator) return Results.StatusCode(403);
                // Withdraw by the stored display name if the account was disabled.
                var previous=view.Members.SingleOrDefault(m=>m.Name==input.Username && m.Status=="invited");
                if(previous is null) {changed=false;break;}
                changed=Cmd(c,tx,"DELETE FROM participant WHERE campaign_id=$id AND slot=$s AND status='invited'",
                    ("$id",id),("$s",previous.Slot)).ExecuteNonQuery()==1;
                break;
            case "accept":
                if(self.Status!="invited") {changed=false;break;}
                changed=Cmd(c,tx,"UPDATE participant SET status='joined' WHERE campaign_id=$id AND account=$a",("$id",id),("$a",a.Id)).ExecuteNonQuery()==1;
                break;
            case "decline":
                if(self.Status!="invited" || view.IsCreator) return Results.Conflict();
                Cmd(c,tx,"DELETE FROM participant WHERE campaign_id=$id AND account=$a",("$id",id),("$a",a.Id)).ExecuteNonQuery();
                changed=true; break;
            case "ready":
                if(self.Status=="invited") return Results.Conflict();
                var status=input.Ready==true?"ready":"joined";
                changed=self.Status!=status;
                if(changed) Cmd(c,tx,"UPDATE participant SET status=$s WHERE campaign_id=$id AND account=$a",("$s",status),("$id",id),("$a",a.Id)).ExecuteNonQuery();
                break;
            case "lock":
                if(!view.IsCreator) return Results.StatusCode(403);
                if(view.Members.Length!=view.Capacity || view.Members.Any(m=>m.Status!="ready")) return Results.Conflict();
                List<string> ids=[];
                using(var q=Cmd(c,tx,"SELECT account FROM participant WHERE campaign_id=$id",("$id",id)))
                using(var r=q.ExecuteReader()) while(r.Read()) ids.Add(r.GetString(0));
                if(ids.Any(i=>accounts.FindById(i)?.Active!=true)) return Results.Conflict();
                Cmd(c,tx,"UPDATE campaign SET locked=1 WHERE id=$id",("$id",id)).ExecuteNonQuery(); changed=true; break;
            default: return Results.BadRequest();
        }
        if(changed)
        {
            if(action is "invite" or "withdraw" or "decline")
                Cmd(c,tx,"UPDATE participant SET status='joined' WHERE campaign_id=$id AND status='ready'",("$id",id)).ExecuteNonQuery();
            Cmd(c,tx,"UPDATE campaign SET revision=revision+1 WHERE id=$id",("$id",id)).ExecuteNonQuery();
        }
        RecordOperation(c,tx,id,a.Id,input.RequestId!,action,payload);
        var result=View(c,tx,id,a.Id); tx.Commit();
        return result is null ? Results.NoContent() : Results.Json(result);
    }

    static void RecordOperation(SqliteConnection c,SqliteTransaction tx,string id,string actor,string requestId,string action,string payload) =>
        Cmd(c,tx,"INSERT INTO lobby_operation VALUES($id,$a,$r,$action,$p)",
            ("$id",id),("$a",actor),("$r",requestId),("$action",action),("$p",payload)).ExecuteNonQuery();

    static CampaignView? View(SqliteConnection c,SqliteTransaction tx,string id,string account)
    {
        string creator,name; int capacity,revision; bool locked; int? commonPercent;
        using(var q=Cmd(c,tx,"""
            SELECT c.creator,c.name,c.capacity,c.locked,c.revision,e.common_percent FROM campaign c
            JOIN participant p ON c.id=p.campaign_id LEFT JOIN campaign_economy_options e ON e.campaign_id=c.id
            WHERE c.id=$id AND p.account=$a
            """,("$id",id),("$a",account)))
        using(var r=q.ExecuteReader())
        {
            if(!r.Read()) return null;
            creator=r.GetString(0);name=r.GetString(1);capacity=r.GetInt32(2);locked=r.GetInt32(3)==1;revision=r.GetInt32(4);commonPercent=r.IsDBNull(5)?null:r.GetInt32(5);
        }
        List<Member> members=[];
        using(var q=Cmd(c,tx,"SELECT account,name,slot,status FROM participant WHERE campaign_id=$id ORDER BY slot",("$id",id)))
        using(var r=q.ExecuteReader()) while(r.Read())
            members.Add(new(r.GetString(1),r.GetInt32(2),r.GetString(3),r.GetString(0)==account));
        return new(id,name,capacity,locked,revision,creator==account,members.ToArray(),commonPercent);
    }
    SqliteConnection Open() { var c=new SqliteConnection(connection);c.Open(); return c; }
    static SqliteCommand Cmd(SqliteConnection c,SqliteTransaction? tx,string sql,params (string Name,object Value)[] p)
    {
        var cmd=c.CreateCommand();cmd.Transaction=tx;cmd.CommandText=sql;
        foreach(var (n,v) in p) cmd.Parameters.AddWithValue(n,v);
        return cmd;
    }
    static string Resource(string name)
    {
        using var stream=typeof(CoopLobby).Assembly.GetManifestResourceStream("SourCream.SelfHost."+name) ?? throw new IOException();
        using var reader=new StreamReader(stream);return reader.ReadToEnd();
    }
    sealed record Input(string? RequestId,string? Name,string? Username,bool? Ready,
        [property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)]int? CommonPercent);
    sealed record Member(string Name,int Slot,string Status,bool IsYou);
    sealed record CampaignView(string Id,string Name,int Capacity,bool Locked,int Revision,bool IsCreator,Member[] Members,
        [property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)]int? CommonPercent);
}
