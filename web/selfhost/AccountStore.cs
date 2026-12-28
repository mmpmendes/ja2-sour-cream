using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Data.Sqlite;

// Opaque, revocable sessions; only token digests and Identity password hashes
// are written to SQLite. The bootstrap owner's credentials remain in the
// existing server configuration so an operator can recover access.
sealed class AccountStore
{
    public const string OwnerId = "owner";
    const string Cookie = "sourcream_session";
    const int MaxAccounts = 32;
    const int MaxSessions = 32;
    readonly string connectionString;
    readonly string statePath;
    readonly string? origin;
    readonly PasswordHasher<Account> hasher = new(Microsoft.Extensions.Options.Options.Create(
        new PasswordHasherOptions { IterationCount = 210000 }));
    readonly Account dummy;
    readonly string dummyHash;
    readonly ConcurrentDictionary<string, Lazy<SaveStore>> stores = new();
    readonly LoginProtection loginProtection;
    readonly SecurityAudit audit;

    public AccountStore(string state, string user, string password, string? externalOrigin, LoginProtection protection, SecurityAudit securityAudit)
    {
        loginProtection = protection;
        audit = securityAudit;
        statePath = state;
        origin = string.IsNullOrEmpty(externalOrigin) ? null : new Uri(externalOrigin).GetLeftPart(UriPartial.Authority);
        if (!ValidUser(user) || !ValidPassword(password)) throw new InvalidDataException();
        var db = Path.Combine(state, "accounts.sqlite3");
        RequireRegularIfExists(db);
        connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = db, ForeignKeys = true, DefaultTimeout = 5
        }.ToString();
        dummy = new Account("dummy", "dummy", false, false);
        dummyHash = hasher.HashPassword(dummy, WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32)));
        using var c = Open();
        Cmd(c, null, """
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS account(
                id TEXT PRIMARY KEY, username TEXT NOT NULL, userkey TEXT NOT NULL UNIQUE,
                password TEXT NOT NULL, admin INTEGER NOT NULL, active INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS browser_session(
                digest BLOB PRIMARY KEY, account_id TEXT NOT NULL REFERENCES account(id),
                expires INTEGER NOT NULL, created INTEGER NOT NULL);
            """).ExecuteNonQuery();
        using var tx = c.BeginTransaction(deferred:false);
        var owner = new Account(OwnerId,user,true,true);
        string? existing = null;
        string? existingName = null;
        using (var q = Cmd(c,tx,"SELECT username,password FROM account WHERE id=$id",("$id",OwnerId)))
        using (var r = q.ExecuteReader())
            if (r.Read()) { existingName = r.GetString(0); existing = r.GetString(1); }
        bool bootstrapChanged = false;
        if (existing == null)
            Cmd(c,tx,"INSERT INTO account VALUES($id,$name,$key,$hash,1,1)",("$id",OwnerId),
                ("$name",user),("$key",Key(user)),("$hash",hasher.HashPassword(owner,password))).ExecuteNonQuery();
        else if (existingName != user || hasher.VerifyHashedPassword(owner,existing,password) != PasswordVerificationResult.Success)
        {
            bootstrapChanged = true;
            Cmd(c,tx,"UPDATE account SET username=$name,userkey=$key,password=$hash,active=1 WHERE id=$id",
                ("$id",OwnerId),("$name",user),("$key",Key(user)),("$hash",hasher.HashPassword(owner,password))).ExecuteNonQuery();
            Cmd(c,tx,"DELETE FROM browser_session WHERE account_id=$id",("$id",OwnerId)).ExecuteNonQuery();
        }
        tx.Commit();
        if (bootstrapChanged)
        {
            audit.Write("owner-credentials-changed","success",OwnerId);
            audit.Write("sessions-revoked","success",OwnerId);
        }
    }

    public Account Owner => FindById(OwnerId) ?? throw new InvalidDataException();
    public SaveStore GetStore(Account account)
    {
        if (account.Id == OwnerId) throw new InvalidOperationException("Use existing owner store.");
        if (account.Id.Length != 32 || !account.Id.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f'))
            throw new InvalidDataException();
        return stores.GetOrAdd(account.Id, id => new Lazy<SaveStore>(() =>
        {
            var parent = Path.Combine(statePath,"account-saves");
            Directory.CreateDirectory(parent);
            RequireRegularIfExists(parent);
            var path = Path.Combine(parent,id);
            Directory.CreateDirectory(path);
            RequireRegularIfExists(path);
            RequireRegularIfExists(Path.Combine(path,"saves.sqlite3"));
            return new SaveStore(path,origin);
        })).Value;
    }

    public Account? Authenticate(HttpContext http)
    {
        var digest = CookieDigest(http);
        if (digest is null) return null;
        using var c = Open();
        using var q = Cmd(c,null,"""
            SELECT a.id,a.username,a.admin,a.active FROM account a JOIN browser_session s
            ON a.id=s.account_id WHERE s.digest=$digest AND s.expires>$now AND a.active=1
            """,("$digest",digest),("$now",Now()));
        using var r = q.ExecuteReader();
        return r.Read() ? ReadAccount(r) : null;
    }

    // A request may have been authenticated before its body arrived. Recheck
    // the actual session immediately before sensitive writes.
    public bool CurrentBrowserSession(HttpContext http) => http.Items["legacy-basic"] is true ||
        http.Items["account"] is Account account && Authenticate(http)?.Id == account.Id;

    public void Map(WebApplication app)
    {
        app.MapPost("/api/auth/login", (Delegate)Login);
        app.MapGet("/api/auth/session", (HttpContext http) =>
            http.Items["account"] is Account account ? Results.Json(account) : Results.Unauthorized());
        app.MapPost("/api/auth/logout", (HttpContext http) =>
        {
            if (!AllowBrowserWrite(http.Request)) return Results.StatusCode(403);
            var account = http.Items["account"] as Account;
            if (account == null || http.Request.Headers["X-SourCream-Account"] != account.Id)
                return Results.StatusCode(403);
            var digest = CookieDigest(http);
            if (digest != null)
            {
                using var c = Open();
                Cmd(c,null,"DELETE FROM browser_session WHERE digest=$digest",("$digest",digest)).ExecuteNonQuery();
            }
            audit.Write("logout","success",account.Id);
            http.Response.Cookies.Delete(CookieName(http.Request), Options(http.Request, false));
            return Results.NoContent();
        });
        app.MapPost("/api/auth/revoke-all", (HttpContext http) =>
        {
            if (!AllowBrowserWrite(http.Request) || http.Items["account"] is not Account account ||
                http.Request.Headers["X-SourCream-Account"] != account.Id) return Results.StatusCode(403);
            using var c = Open();
            Cmd(c,null,"DELETE FROM browser_session WHERE account_id=$id",("$id",account.Id)).ExecuteNonQuery();
            audit.Write("sessions-revoked","success",account.Id);
            http.Response.Cookies.Delete(CookieName(http.Request), Options(http.Request,false));
            return Results.NoContent();
        });
        app.MapGet("/api/accounts", (HttpContext http) =>
        {
            if (!Admin(http)) return Results.StatusCode(403);
            using var c = Open();
            using var q = Cmd(c,null,"SELECT id,username,admin,active FROM account ORDER BY admin DESC,username");
            using var r = q.ExecuteReader();
            List<Account> users = [];
            while(r.Read()) users.Add(ReadAccount(r));
            return Results.Json(new {users});
        });
        app.MapGet("/api/security/audit", (HttpContext http) =>
        {
            if (!Admin(http) || http.Items["legacy-basic"] is true || !CurrentBrowserSession(http))
                return Results.StatusCode(403);
            return Results.Json(audit.Recent());
        });
        app.MapPost("/api/accounts", (Delegate)Create);
        app.MapPut("/api/accounts/{id}", Update);
    }

    async Task<IResult> Login(HttpContext http)
    {
        var source = loginProtection.Source(http);
        var sourceId = audit.Pseudonym("source",source);
        string? attempt = null;
        IResult Refuse(int code,string outcome,int retry=0)
        {
            audit.Write("login",outcome,target:attempt,source:sourceId);
            if (retry > 0) http.Response.Headers.RetryAfter = retry.ToString(System.Globalization.CultureInfo.InvariantCulture);
            return Results.StatusCode(code);
        }
        if (!loginProtection.AdmitSource(source,out var retry)) return Refuse(429,"limited",retry);
        if (!AllowBrowserWrite(http.Request)) return Refuse(403,"origin-refused");
        var input = await Body<LoginRequest>(http.Request);
        if (input is null || !ValidUser(input.Username) || !ValidPassword(input.Password)) return Refuse(400,"invalid");
        var accountKey = Key(input.Username!);
        attempt = audit.Pseudonym("login",accountKey);
        using var lease = loginProtection.BeginVerification(source,accountKey,out retry,out var delay);
        if (lease == null) return Refuse(429,"limited",retry);
        if (delay > 0) await Task.Delay(delay,http.RequestAborted);
        using var c = Open();
        Account? account = null;
        string hash = dummyHash;
        using (var q = Cmd(c,null,"SELECT id,username,admin,active,password FROM account WHERE userkey=$key",("$key",accountKey)))
        using (var r = q.ExecuteReader())
            if (r.Read()) { account = ReadAccount(r); hash = r.GetString(4); }
        var result = hasher.VerifyHashedPassword(account ?? dummy,hash,input.Password!);
        if (account == null || !account.Active || result == PasswordVerificationResult.Failed)
        {
            loginProtection.Failed(accountKey);
            return Refuse(401,"credentials-refused");
        }
        // An open game may only reauthenticate as the same account.
        if (input.ExpectedAccount is not null && input.ExpectedAccount != account.Id)
            return Refuse(409,"account-mismatch");
        using var tx = c.BeginTransaction(deferred:false);
        using (var q = Cmd(c,tx,"SELECT password FROM account WHERE id=$id AND active=1",("$id",account.Id)))
            if (q.ExecuteScalar() as string != hash) return Refuse(401,"credentials-refused");
        if (result == PasswordVerificationResult.SuccessRehashNeeded)
            Cmd(c,tx,"UPDATE account SET password=$hash WHERE id=$id",("$id",account.Id),("$hash",hasher.HashPassword(account,input.Password!))).ExecuteNonQuery();
        var old = CookieDigest(http);
        if (old != null) Cmd(c,tx,"DELETE FROM browser_session WHERE digest=$digest",("$digest",old)).ExecuteNonQuery();
        Cmd(c,tx,"DELETE FROM browser_session WHERE expires<=$now",("$now",Now())).ExecuteNonQuery();
        Cmd(c,tx,"""
            DELETE FROM browser_session WHERE digest IN
              (SELECT digest FROM browser_session WHERE account_id=$id ORDER BY created DESC LIMIT -1 OFFSET $keep)
            """,("$id",account.Id),("$keep",MaxSessions-1)).ExecuteNonQuery();
        var raw = RandomNumberGenerator.GetBytes(32);
        var expires = Now() + (input.Remember ? 30L*86400 : 12L*3600);
        Cmd(c,tx,"INSERT INTO browser_session VALUES($digest,$id,$expires,$now)",
            ("$digest",SHA256.HashData(raw)),("$id",account.Id),("$expires",expires),("$now",Now())).ExecuteNonQuery();
        tx.Commit();
        audit.Write("login","success",account.Id,attempt,sourceId);
        http.Response.Cookies.Append(CookieName(http.Request),WebEncoders.Base64UrlEncode(raw),Options(http.Request,input.Remember));
        return Results.Json(account);
    }

    async Task<IResult> Create(HttpContext http)
    {
        if (!Admin(http) || !AllowBrowserWrite(http.Request)) return Results.StatusCode(403);
        var input = await Body<CreateRequest>(http.Request);
        if (input is null || !ValidUser(input.Username) || !ValidPassword(input.Password)) return Results.BadRequest();
        var account = new Account(Guid.NewGuid().ToString("N"), input.Username!,false,true);
        var hash = hasher.HashPassword(account,input.Password!);
        if (!CurrentBrowserSession(http)) return Results.Unauthorized();
        using var c = Open();
        using var tx = c.BeginTransaction(deferred:false);
        if ((long)Cmd(c,tx,"SELECT count(*) FROM account").ExecuteScalar()! >= MaxAccounts) return Results.StatusCode(507);
        if (Cmd(c,tx,"SELECT 1 FROM account WHERE userkey=$key",("$key",Key(account.Username))).ExecuteScalar()!=null)
            return Results.Conflict();
        Cmd(c,tx,"INSERT INTO account VALUES($id,$name,$key,$hash,0,1)",("$id",account.Id),("$name",account.Username),
            ("$key",Key(account.Username)),("$hash",hash)).ExecuteNonQuery();
        tx.Commit();
        audit.Write("account-created","success",((Account)http.Items["account"]!).Id,account.Id);
        return Results.Json(account,statusCode:201);
    }

    async Task<IResult> Update(HttpContext http,string id)
    {
        if (!Admin(http) || !AllowBrowserWrite(http.Request)) return Results.StatusCode(403);
        if (id == OwnerId) return Results.StatusCode(403);
        var input = await Body<UpdateRequest>(http.Request);
        if (input is null || (input.Active is null && input.Password is null) ||
            (input.Password is not null && !ValidPassword(input.Password))) return Results.BadRequest();
        var account = FindById(id);
        if (account == null) return Results.NotFound();
        var hash = input.Password == null ? null : hasher.HashPassword(account,input.Password);
        if (!CurrentBrowserSession(http)) return Results.Unauthorized();
        using var c = Open();
        using var tx = c.BeginTransaction(deferred:false);
        if (hash != null) Cmd(c,tx,"UPDATE account SET password=$hash WHERE id=$id",("$hash",hash),("$id",id)).ExecuteNonQuery();
        if (input.Active is bool active)
            Cmd(c,tx,"UPDATE account SET active=$active WHERE id=$id",("$active",active?1:0),("$id",id)).ExecuteNonQuery();
        if (hash != null || input.Active == false)
            Cmd(c,tx,"DELETE FROM browser_session WHERE account_id=$id",("$id",id)).ExecuteNonQuery();
        tx.Commit();
        var actor=((Account)http.Items["account"]!).Id;
        if (hash != null) audit.Write("account-password-changed","success",actor,id);
        if (input.Active is bool enabled) audit.Write(enabled?"account-enabled":"account-disabled","success",actor,id);
        if (hash != null || input.Active == false) audit.Write("sessions-revoked","success",actor,id);
        return Results.NoContent();
    }

    bool Admin(HttpContext http) => http.Items["account"] is Account a && a.Admin &&
        http.Request.Headers["X-SourCream-Account"] == a.Id;
    public bool AllowBrowserWrite(HttpRequest request) => request.Headers["X-SourCream-Sync"] == "1" && AllowSocketOrigin(request);
    public bool AllowSocketOrigin(HttpRequest request)
    {
        // Never trust arbitrary forwarded scheme/host values. Behind a tunnel,
        // the administrator supplies the exact HTTPS public origin.
        var expected = origin ?? request.Scheme + "://" + request.Host.Value;
        if (origin == null && !request.IsHttps &&
            request.Host.Host is not "localhost" and not "127.0.0.1" and not "[::1]" and not "::1") return false;
        return request.Headers["Origin"].Count == 1 &&
            string.Equals(request.Headers["Origin"][0],expected,StringComparison.OrdinalIgnoreCase) &&
            !request.Headers["Sec-Fetch-Site"].Any(v => v != "same-origin" && v != "none");
    }

    CookieOptions Options(HttpRequest r,bool remember) => new()
    {
        HttpOnly = true, Secure = origin != null || r.IsHttps,
        SameSite = SameSiteMode.Strict, Path = "/", MaxAge = remember ? TimeSpan.FromDays(30) : null
    };

    string CookieName(HttpRequest r) => origin != null || r.IsHttps ? "__Host-" + Cookie : Cookie;

    byte[]? CookieDigest(HttpContext http)
    {
        if (!http.Request.Cookies.TryGetValue(CookieName(http.Request),out var supplied) || supplied.Length!=43) return null;
        try
        {
            var raw=WebEncoders.Base64UrlDecode(supplied);
            return raw.Length==32 && WebEncoders.Base64UrlEncode(raw)==supplied ? SHA256.HashData(raw) : null;
        }
        catch(FormatException) { return null; }
    }

    public Account? FindById(string id)
    {
        using var c=Open();
        using var q=Cmd(c,null,"SELECT id,username,admin,active FROM account WHERE id=$id",("$id",id));
        using var r=q.ExecuteReader();
        return r.Read()?ReadAccount(r):null;
    }
    public Account? FindActiveByUsername(string? username)
    {
        if (!ValidUser(username)) return null;
        using var c=Open();
        using var q=Cmd(c,null,"SELECT id,username,admin,active FROM account WHERE userkey=$key AND active=1",("$key",Key(username!)));
        using var r=q.ExecuteReader();
        return r.Read()?ReadAccount(r):null;
    }
    static Account ReadAccount(SqliteDataReader r) => new(r.GetString(0),r.GetString(1),r.GetInt32(2)!=0,r.GetInt32(3)!=0);
    static string Key(string value) => value.Normalize().ToUpperInvariant();
    static bool ValidUser(string? v) => v is {Length:>0 and <=64} && v.Trim()==v &&
        !v.Any(c=>char.IsControl(c)||c==':') && Encoding.UTF8.GetByteCount(v)<=256;
    static bool ValidPassword(string? v) => v is {Length:>=12 and <=1024} && !v.Any(char.IsControl);
    static long Now() => DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    static void RequireRegularIfExists(string path)
    {
        if (File.Exists(path) || Directory.Exists(path))
            if ((File.GetAttributes(path)&(FileAttributes.ReparsePoint|FileAttributes.Device))!=0) throw new IOException();
    }
    static async Task<T?> Body<T>(HttpRequest request)
    {
        const int max=4096;
        if (!request.HasJsonContentType() || request.ContentLength>max) return default;
        var buffer=new byte[max+1];
        var read=await request.Body.ReadAtLeastAsync(buffer,buffer.Length,false,request.HttpContext.RequestAborted);
        if (read>max) return default;
        try { return JsonSerializer.Deserialize<T>(buffer.AsSpan(0,read),new JsonSerializerOptions(JsonSerializerDefaults.Web)); }
        catch(JsonException) { return default; }
    }
    SqliteConnection Open() { var c=new SqliteConnection(connectionString); c.Open(); return c; }
    static SqliteCommand Cmd(SqliteConnection c,SqliteTransaction? tx,string sql,params (string Name,object Value)[] p)
    {
        var cmd=c.CreateCommand();cmd.Transaction=tx;cmd.CommandText=sql;
        foreach(var (n,v) in p) cmd.Parameters.AddWithValue(n,v);
        return cmd;
    }
    public sealed record Account(string Id,string Username,bool Admin,bool Active);
    sealed record LoginRequest(string? Username,string? Password,bool Remember,string? ExpectedAccount);
    sealed record CreateRequest(string? Username,string? Password);
    sealed record UpdateRequest(string? Password,bool? Active);

    public const string LoginPage = """
        <!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Jagged Alliance 2 | Field identification</title><link rel="stylesheet" href="/style.css"></head>
        <body><main class="auth-shell"><header class="masthead"><div class="identity"><span class="eyebrow">ARULCO FIELD COMMAND / WEB OPERATIONS</span>
        <h1>JAGGED ALLIANCE 2</h1><p class="codename">CODENAME: SOUR CREAM</p><div class="language-field"><label for="language-select">Language</label><select id="language-select" data-language-options><option value="en">English</option><option value="pt-PT">Português (Portugal)</option></select></div></div></header>
        <section class="panel auth-panel"><div class="panel-heading"><span>SECURE FIELD TERMINAL</span><span>HQ</span></div>
        <form id="login" class="panel-body"><h2>Identify yourself</h2><p>Authorized personnel only.</p>
        <label for="username">Username</label><input id="username" autocomplete="username" required maxlength="64">
        <label for="password">Password</label><input id="password" type="password" autocomplete="current-password" maxlength="1024" required>
        <label class="check"><input id="remember" type="checkbox"> Keep me signed in for 30 days</label>
        <button class="primary" type="submit">Access command</button><p id="result" role="status"></p></form></section>
        <p class="auth-build"><span>Installed build</span> <code id="build-id">__SC_BUILD_ID__</code></p></main>
        <script type="module" nonce="__SC_LOGIN_NONCE__">
        import {initI18n,setText} from "/i18n.mjs";
        initI18n();
        document.querySelector('#login').addEventListener('submit',async e=>{
          e.preventDefault(); const f=e.currentTarget, b=f.querySelector('button'), result=document.querySelector('#result');
          b.disabled=true; setText(result,'Verifying credentials…');
          try {
            const response=await fetch('/api/auth/login',{method:'POST',credentials:'same-origin',cache:'no-store',
              headers:{'Content-Type':'application/json','X-SourCream-Sync':'1'},
              body:JSON.stringify({username:document.querySelector('#username').value,password:document.querySelector('#password').value,remember:document.querySelector('#remember').checked})});
            document.querySelector('#password').value='';
            if(response.ok){location.replace('/'+location.search);return;}
            setText(result,response.status===429?'Too many attempts. Try again in a minute.':response.status===403?'Secure origin required. Contact the server operator.':'Sign-in failed. Check your credentials.');
          } catch { setText(result,'Connection unavailable. Retry.'); }
          finally { b.disabled=false; }
        });
        </script></body></html>
        """;
}
