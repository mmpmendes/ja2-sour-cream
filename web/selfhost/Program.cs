using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.StaticFiles;

try
{
    await Start();
}
catch (Exception)
{
    Console.Error.WriteLine("Self-host startup failed. Check required configuration, dataset, access and listener.");
    Environment.ExitCode = 1;
}

static async Task Start()
{
    var user = Required("SOURCREAM_USERNAME");
    var secretPath = Absolute("SOURCREAM_PASSWORD_FILE");
    if (new FileInfo(secretPath).Length > 4096) throw new InvalidDataException();
    var password = File.ReadAllText(secretPath).TrimEnd('\r', '\n');
    if (user.Contains(':') || user.Any(char.IsControl) || password.Length < 12 ||
        password.Any(char.IsControl)) throw new InvalidDataException();
    var credential = SHA256.HashData(Encoding.UTF8.GetBytes(user + ":" + password));
    var staticRoot = new DirectoryInfo(Absolute("SOURCREAM_WEB_ROOT"));
    RequirePlainPath(staticRoot);
    var root = new DirectoryInfo(Absolute("SOURCREAM_GAME_PATH"));
    RequirePlainPath(root);

    var assets = new[] { "index.html", "style.css", "launcher.mjs", "backup.mjs", "import.mjs",
        "ja2.js", "ja2.wasm", "ja2.data", "sync.mjs", "devices.mjs", "i18n.mjs" };
    var filesByUrl = new Dictionary<string, string>(StringComparer.Ordinal);
    foreach (var asset in assets)
    {
        var file = new FileInfo(Path.Combine(staticRoot.FullName, asset));
        RequirePlainPath(file);
        filesByUrl.Add("/" + asset, file.FullName);
    }
    // Identify the actual deployed application, including launcher-only changes,
    // without depending on Git metadata (excluded from source Docker builds),
    // original game data, server state, accounts, or credentials.
    using var buildHash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
    void HashBuildFile(string logicalName, string filePath)
    {
        buildHash.AppendData(Encoding.UTF8.GetBytes(logicalName + "\0"));
        using var stream = File.OpenRead(filePath);
        buildHash.AppendData(SHA256.HashData(stream));
    }
    foreach (var asset in filesByUrl.OrderBy(pair => pair.Key, StringComparer.Ordinal))
        HashBuildFile("web:" + asset.Key, asset.Value);
    var serverAssembly = typeof(AccountStore).Assembly.Location;
    HashBuildFile("api:SourCream.SelfHost.dll", serverAssembly);
    foreach (var name in new[] { "SourCream.SelfHost.deps.json", "SourCream.SelfHost.runtimeconfig.json" })
    {
        var path = Path.Combine(AppContext.BaseDirectory, name);
        if (File.Exists(path)) HashBuildFile("api:" + name, path);
    }
    var buildId = Hex(buildHash.GetHashAndReset())[..12];
    var loginPage = AccountStore.LoginPage.Replace("__SC_BUILD_ID__", buildId, StringComparison.Ordinal);

    var indexFile = filesByUrl["/index.html"];
    var index = File.ReadAllText(indexFile);
    const string head = "</head>";
    var headPosition = index.IndexOf(head, StringComparison.OrdinalIgnoreCase);
    if (headPosition < 0) throw new InvalidDataException();
    index = index.Insert(headPosition, "<meta name=\"sourcream-selfhost\" content=\"enabled\">\n");
    filesByUrl.Remove("/index.html");

    // The operator must keep the mounted dataset immutable while serving it.
    using var watcher = new FileSystemWatcher(root.FullName) { IncludeSubdirectories = true };
    var invalid = 0;
    void Invalidate() => Interlocked.Exchange(ref invalid, 1);
    watcher.Changed += (_, _) => Invalidate();
    watcher.Created += (_, _) => Invalidate();
    watcher.Deleted += (_, _) => Invalidate();
    watcher.Renamed += (_, _) => Invalidate();
    watcher.Error += (_, _) => Invalidate();
    watcher.EnableRaisingEvents = true;

    var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    var items = new SortedDictionary<string, Entry>(StringComparer.Ordinal);
    var total = 0L;
    var nodes = 0;
    var archive = false;
    Scan(root, "", 0);
    if (!archive || Volatile.Read(ref invalid) != 0) throw new InvalidDataException();

    void Scan(DirectoryInfo directory, string relative, int depth)
    {
        if (depth > 64) throw new InvalidDataException();
        foreach (var item in directory.EnumerateFileSystemInfos())
        {
            if (++nodes > 20000 || !Plain(item) || !Portable(item.Name)) throw new InvalidDataException();
            var path = relative + item.Name;
            if (!paths.Add(path.Normalize())) throw new InvalidDataException();
            if (item is DirectoryInfo sub)
            {
                Scan(sub, path + "/", depth + 1);
                continue;
            }
            if (item is not FileInfo f || items.Count >= 10000) throw new InvalidDataException();
            var size = f.Length;
            var stamp = f.LastWriteTimeUtc;
            total = checked(total + size);
            if (total > 1024L * 1024 * 1024) throw new InvalidDataException();
            using var stream = f.OpenRead();
            var hash = Hex(SHA256.HashData(stream));
            f.Refresh();
            if (f.Length != size || f.LastWriteTimeUtc != stamp) throw new InvalidDataException();
            var id = Hex(SHA256.HashData(Encoding.UTF8.GetBytes(path)));
            items.Add(path, new(new(id, path, size, hash), f.FullName, stamp));
            if (depth == 0 && size != 0 && path.EndsWith(".slf", StringComparison.OrdinalIgnoreCase)) archive = true;
        }
    }

    var publicFiles = items.Values.Select(x => x.File).ToArray();
    var byId = items.Values.ToDictionary(x => x.File.Id, StringComparer.Ordinal);
    var version = Hex(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(publicFiles)));
    var state = new DirectoryInfo(Absolute("SOURCREAM_STATE_PATH"));
    RequirePlainPath(state);
    if (new[] { root.FullName, staticRoot.FullName }.Any(tree =>
        (state.FullName + "/").StartsWith(Path.TrimEndingDirectorySeparator(tree) + "/", StringComparison.OrdinalIgnoreCase)))
        throw new InvalidDataException();
    var externalOrigin = Environment.GetEnvironmentVariable("SOURCREAM_PUBLIC_ORIGIN");
    var saves = new SaveStore(state.FullName, externalOrigin);
    var protection = new LoginProtection(Environment.GetEnvironmentVariable("SOURCREAM_TRUSTED_CF_PROXY_IP"));
    using var audit = new SecurityAudit(state.FullName);
    var accounts = new AccountStore(state.FullName,user,password,externalOrigin,protection,audit);
    var legacyBasic = Environment.GetEnvironmentVariable("SOURCREAM_LEGACY_BASIC") == "1";
    var builder = WebApplication.CreateBuilder();
    builder.Logging.ClearProviders();
    builder.WebHost.ConfigureKestrel(k => k.AddServerHeader = false);
    await using var app = builder.Build();
    if(Environment.GetEnvironmentVariable("SOURCREAM_COOP_SESSION_PROOF")=="1")app.UseWebSockets();
    app.Use(async (http, next) =>
    {
        // Each login response gets a fresh script nonce. The WebAssembly
        // launcher only needs same-origin scripts and WASM compilation, plus
        // local blob media, never arbitrary inline JavaScript or framing.
        var nonce = Convert.ToBase64String(RandomNumberGenerator.GetBytes(18));
        SetSecurityHeaders(http.Response.Headers, nonce);
        try
        {
            var path = http.Request.Path.Value ?? "";
            var get = HttpMethods.IsGet(http.Request.Method) || HttpMethods.IsHead(http.Request.Method);
            if (path == "/healthz" || (path == "/api/auth/login" && HttpMethods.IsPost(http.Request.Method)) ||
                ((path == "/style.css" || path == "/i18n.mjs") && get))
            { await next(http); return; }

            var device = saves.AuthenticateDevice(http);
            var basic = !device && legacyBasic && Authenticated(http.Request.Headers.Authorization,credential);
            var account = device || basic ? accounts.Owner : accounts.Authenticate(http);
            if (account == null)
            {
                if (!legacyBasic && get && (path == "/" || path == "/index.html"))
                {
                    await Results.Content(loginPage.Replace("__SC_LOGIN_NONCE__",nonce,StringComparison.Ordinal),"text/html; charset=utf-8").ExecuteAsync(http);
                    return;
                }
                if (legacyBasic) http.Response.Headers.WWWAuthenticate = "Basic realm=\"Sour Cream\", charset=\"UTF-8\"";
                http.Response.StatusCode = 401;
                return;
            }
            // An old open tab must never sync into a newly signed-in account.
            // Device tokens remain limited to the owner save routes.
            // Routing is case-insensitive. Match complete path segments with the
            // same semantics, then enforce device ownership at the endpoint too.
            var savesPath = http.Request.Path.StartsWithSegments("/api/saves", StringComparison.OrdinalIgnoreCase);
            var devicesPath = http.Request.Path.StartsWithSegments("/api/devices", StringComparison.OrdinalIgnoreCase);
            if (!device && !basic && (savesPath || devicesPath) &&
                http.Request.Headers["X-SourCream-Account"] != account.Id)
            { http.Response.StatusCode = 409; return; }
            if (devicesPath && account.Id != AccountStore.OwnerId)
            { http.Response.StatusCode = 403; return; }
            http.Items["account"] = account;
            if (basic) http.Items["legacy-basic"] = true;
            await next(http);
        }
        catch (Exception)
        {
            if (http.Response.HasStarted) http.Abort();
            else { http.Response.Clear(); SetSecurityHeaders(http.Response.Headers, nonce); http.Response.StatusCode = 500; }
        }
    });

    saves.Map(app,http =>
    {
        var account=(AccountStore.Account)http.Items["account"]!;
        return account.Id==AccountStore.OwnerId ? saves : accounts.GetStore(account);
    }, accounts.CurrentBrowserSession, audit);
    accounts.Map(app);
    // Opt-in until the authoritative native campaign worker is integrated.
    var coopEnabled = Environment.GetEnvironmentVariable("SOURCREAM_COOP_LOBBY") == "1";
    if (coopEnabled) new CoopLobby(state.FullName, accounts, version, () => Volatile.Read(ref invalid) == 0).Map(app);
    app.MapGet("/healthz", () => Volatile.Read(ref invalid) == 0 ? Results.NoContent() : Results.StatusCode(503));
    app.MapGet("/api/game/manifest", () => Volatile.Read(ref invalid) == 0
        ? Results.Json(new { version, buildId, totalBytes = total, files = publicFiles })
        : Results.StatusCode(503));
    app.MapGet("/api/game/files/{id}", (string id) =>
    {
        if (!byId.TryGetValue(id, out var item)) return Results.NotFound();
        if (Volatile.Read(ref invalid) != 0) return Results.StatusCode(503);
        try
        {
            var file = new FileInfo(item.FullPath);
            RequirePlainPath(file);
            if (file.Length != item.File.Size || file.LastWriteTimeUtc != item.ModifiedUtc)
            {
                Invalidate();
                return Results.StatusCode(503);
            }
            var stream = file.OpenRead();
            if (stream.Length != item.File.Size || Volatile.Read(ref invalid) != 0)
            {
                stream.Dispose();
                Invalidate();
                return Results.StatusCode(503);
            }
            return Results.File(stream, "application/octet-stream");
        }
        catch (IOException) { Invalidate(); return Results.StatusCode(503); }
        catch (UnauthorizedAccessException) { Invalidate(); return Results.StatusCode(503); }
    });

    foreach (var url in new[] { "/", "/index.html" })
        app.MapMethods(url, ["GET", "HEAD"], (HttpContext http) =>
        {
            if (http.Items["legacy-basic"] is true) return Results.Content(index,"text/html; charset=utf-8");
            var account=(AccountStore.Account)http.Items["account"]!;
            var encoder=System.Text.Encodings.Web.HtmlEncoder.Default;
            var meta = $"<meta name=\"sourcream-account\" content=\"{encoder.Encode(account.Id)}\">"
                + $"<meta name=\"sourcream-name\" content=\"{encoder.Encode(account.Username)}\">"
                + $"<meta name=\"sourcream-admin\" content=\"{(account.Admin?"true":"false")}\">";
            var page = index.Insert(index.IndexOf("</head>",StringComparison.OrdinalIgnoreCase),meta);
            if (coopEnabled)
                page = page.Replace("<h2 id=\"mission-title\">",
                    "<nav class=\"game-modes\" aria-label=\"Game mode\"><a href=\"#mission-title\">Singleplayer</a><a href=\"/coop\">Multiplayer</a></nav><h2 id=\"mission-title\">",StringComparison.Ordinal);
            return Results.Content(page,
                "text/html; charset=utf-8");
        });
    var types = new FileExtensionContentTypeProvider();
    types.Mappings[".mjs"] = "text/javascript";
    types.Mappings[".wasm"] = "application/wasm";
    foreach (var (url, fullPath) in filesByUrl)
    {
        var type = types.TryGetContentType(fullPath, out var mime) ? mime : "application/octet-stream";
        app.MapMethods(url, ["GET", "HEAD"], () =>
        {
            var file = new FileInfo(fullPath);
            RequirePlainPath(file);
            return Results.File(file.OpenRead(), type);
        });
    }

    await app.RunAsync();
}

static void SetSecurityHeaders(IHeaderDictionary headers, string nonce)
{
    headers.CacheControl = "private, no-store";
    headers["X-Content-Type-Options"] = "nosniff";
    headers["Referrer-Policy"] = "no-referrer";
    headers["X-Frame-Options"] = "DENY";
    headers["Cross-Origin-Resource-Policy"] = "same-origin";
    headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";
    headers["Content-Security-Policy"] = "default-src 'self'; "
        + $"script-src 'self' 'wasm-unsafe-eval' 'nonce-{nonce}'; "
        + "style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; "
        + "media-src 'self' blob: data:; worker-src 'self' blob:; "
        + "object-src 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'none'; form-action 'self'";
}

static string Required(string name) =>
    Environment.GetEnvironmentVariable(name) is { Length: > 0 } value ? value : throw new InvalidDataException();
static string Absolute(string name) =>
    Required(name) is { } path && Path.IsPathFullyQualified(path) ? Path.GetFullPath(path) : throw new InvalidDataException();
static bool Plain(FileSystemInfo path) =>
    (path.Attributes & (FileAttributes.ReparsePoint | FileAttributes.Device)) == 0;
static void RequirePlainPath(FileSystemInfo path)
{
    if (!path.Exists || !Plain(path)) throw new IOException();
    var parent = path is FileInfo f ? f.Directory : ((DirectoryInfo)path).Parent;
    for (; parent != null; parent = parent.Parent)
        if (!parent.Exists || !Plain(parent)) throw new IOException();
}
static bool Portable(string name) =>
    name.Length is > 0 and <= 255 && name is not "." and not ".." &&
    name.All(c => !char.IsControl(c) && c is not '\\' and not ':' and not '/');
static bool Authenticated(string? authorization, byte[] credential)
{
    if (authorization == null || authorization.Length > 8192 ||
        !authorization.StartsWith("Basic ", StringComparison.OrdinalIgnoreCase)) return false;
    try
    {
        var supplied = Convert.FromBase64String(authorization[6..]);
        return CryptographicOperations.FixedTimeEquals(SHA256.HashData(supplied), credential);
    }
    catch (FormatException) { return false; }
}
static string Hex(byte[] value) => Convert.ToHexStringLower(value);

record PublicFile(string Id, string Path, long Size, string Sha256);
record Entry(PublicFile File, string FullPath, DateTime ModifiedUtc);
