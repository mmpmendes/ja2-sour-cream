using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Threading.RateLimiting;
using Microsoft.Data.Sqlite;

sealed partial class SaveStore
{
    const int MaxSave = 8 * 1024 * 1024;
    const int Quota = 256 * 1024 * 1024;
    const int MaxSlots = 128;
    const int KeepRevisions = 5;
    readonly string connectionString;
    readonly string? origin;
    readonly ConcurrencyLimiter inFlight = new(new ConcurrencyLimiterOptions { PermitLimit = 4, QueueLimit = 0 });
    readonly FixedWindowRateLimiter writeRate = new(new FixedWindowRateLimiterOptions
    {
        PermitLimit = 120, Window = TimeSpan.FromMinutes(1), AutoReplenishment = true,
        QueueLimit = 0
    });

    public SaveStore(string path, string? externalOrigin)
    {
        if (!string.IsNullOrEmpty(externalOrigin))
        {
            if (!Uri.TryCreate(externalOrigin, UriKind.Absolute, out var u) ||
                u.Scheme != "https" || u.UserInfo.Length != 0 ||
                u.PathAndQuery != "/" || u.Fragment.Length != 0) throw new InvalidDataException();
            origin = u.GetLeftPart(UriPartial.Authority);
        }
        SQLitePCL.Batteries_V2.Init();
        connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(path, "saves.sqlite3"), ForeignKeys = true, DefaultTimeout = 5
        }.ToString();
        using var c = Open();
        Cmd(c, null, """
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS device (
                id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
                created TEXT NOT NULL, digest BLOB NOT NULL UNIQUE
            );
            CREATE TABLE IF NOT EXISTS slot (
                id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
                revision INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS history (
                id TEXT NOT NULL REFERENCES slot(id), revision INTEGER NOT NULL,
                sha256 TEXT NOT NULL, updated TEXT NOT NULL, data BLOB NOT NULL,
                PRIMARY KEY (id, revision)
            );
            """).ExecuteNonQuery();
    }

    public void Map(WebApplication app, Func<HttpContext,SaveStore> select, Func<HttpContext,bool> currentBrowserSession, SecurityAudit audit)
    {
        app.MapGet("/api/saves", (HttpContext http) => select(http).List());
        app.MapGet("/api/saves/{id}", (HttpContext http,string id) => select(http).Get(http,id));
        app.MapPut("/api/saves", (Delegate)((HttpContext http) => select(http).Put(http,currentBrowserSession)));
        // Browser user accounts do not yet pair Android devices. Preserve
        // existing Android tokens and management in the bootstrap owner store.
        MapDevices(app,currentBrowserSession,audit);
    }

    IResult List()
    {
        using var c = Open();
        using var q = Cmd(c, null, """
            SELECT s.id,s.name,length(h.data),h.sha256,h.revision,h.updated
            FROM slot s JOIN history h ON h.id=s.id AND h.revision=s.revision
            ORDER BY h.updated DESC,s.id
            """);
        using var r = q.ExecuteReader();
        List<Save> saves = [];
        while (r.Read()) saves.Add(Metadata(r));
        return Results.Json(new { saves });
    }

    IResult Get(HttpContext http, string id)
    {
        if (id.Length != 32 || !LowerHex(id)) return Results.NotFound();
        var rev = http.Request.Query["revision"];
        if (rev.Count > 1 || (rev.Count == 1 && !Positive(rev[0], out _))) return Results.BadRequest();
        using var permit = inFlight.AttemptAcquire();
        if (!permit.IsAcquired) return Results.StatusCode(429);
        using var c = Open();
        using var q = Cmd(c, null, """
            SELECT s.id,s.name,length(h.data),h.sha256,h.revision,h.updated,h.data
            FROM slot s JOIN history h ON h.id=s.id AND h.revision=coalesce($revision,s.revision)
            WHERE s.id=$id
            """, ("$id", id), ("$revision", rev.Count == 0 ? DBNull.Value : long.Parse(rev[0]!, CultureInfo.InvariantCulture)));
        using var r = q.ExecuteReader();
        if (!r.Read()) return Results.NotFound();
        var save = Metadata(r);
        http.Response.Headers.ETag = ETag(save.Revision);
        return Results.File((byte[])r[6], "application/octet-stream");
    }

    async Task<IResult> Put(HttpContext http, Func<HttpContext,bool> currentBrowserSession)
    {
        var request = http.Request;
        if (!AllowWrite(request)) return Results.StatusCode(403);

        var names = request.Query["name"];
        if (names.Count != 1 || !ValidName(names[0])) return Results.BadRequest();
        var name = names[0]!.Normalize();
        if (!ValidName(name)) return Results.BadRequest();
        // Match browser folding for dotted I and conservatively treat both
        // lowercase sigma forms as one slot (JS chooses final sigma contextually).
        var key = name.Replace("\u0130", "i\u0307", StringComparison.Ordinal)
            .ToLowerInvariant().Replace('\u03c2', '\u03c3');
        var hash = request.Headers["X-SourCream-Save-Sha256"].ToString().ToLowerInvariant();
        if (hash.Length != 64 || !LowerHex(hash)) return Results.BadRequest();
        if (!string.Equals(request.ContentType, "application/octet-stream", StringComparison.OrdinalIgnoreCase))
            return Results.StatusCode(415);

        var create = request.Headers.IfNoneMatch.ToString() == "*";
        var match = request.Headers.IfMatch.ToString();
        long revision = 0;
        if (create ? match.Length != 0 : (request.Headers.IfNoneMatch.Count != 0 ||
             match.Length < 3 || match[0] != '"' || match[^1] != '"' || !Positive(match[1..^1], out revision)))
            return Results.StatusCode(428);
        if (request.ContentLength > MaxSave) return Results.StatusCode(413);
        if (request.ContentLength < 432) return Results.BadRequest();
        using var permit = inFlight.AttemptAcquire();
        using var rate = writeRate.AttemptAcquire();
        if (!permit.IsAcquired || !rate.IsAcquired) return Results.StatusCode(429);
        using var buffer = new MemoryStream();
        var chunk = new byte[64 * 1024];
        while (true)
        {
            var n = await request.Body.ReadAsync(chunk, http.RequestAborted);
            if (n == 0) break;
            if (buffer.Length + n > MaxSave) return Results.StatusCode(413);
            buffer.Write(chunk, 0, n);
        }
        if (buffer.Length < 432) return Results.BadRequest();
        var bytes = buffer.ToArray();
        if (Convert.ToHexStringLower(SHA256.HashData(bytes)) != hash) return Results.BadRequest();

        using var c = Open();
        using var tx = c.BeginTransaction(deferred: false);
        // An upload may have started before its device or browser session was revoked.
        if (http.Items.TryGetValue(DeviceDigestKey, out var deviceDigest))
        {
            if (!RegisteredDevice(c, tx, (byte[])deviceDigest!)) return Results.Unauthorized();
        }
        else if (!currentBrowserSession(http)) return Results.Unauthorized();
        Save? current;
        using (var q = Cmd(c, tx, """
            SELECT s.id,s.name,length(h.data),h.sha256,h.revision,h.updated
            FROM slot s JOIN history h ON h.id=s.id AND h.revision=s.revision WHERE s.key=$key
            """, ("$key", key)))
        using (var r = q.ExecuteReader())
            current = r.Read() ? Metadata(r) : null;

        if (create ? current != null : current?.Revision != revision)
            return Results.Json(new { save = current }, statusCode: 412);
        if (current?.Sha256 == hash)
        {
            http.Response.Headers.ETag = ETag(current.Revision);
            return Results.Json(new { save = current });
        }

        if (current == null && (long)Cmd(c, tx, "SELECT count(*) FROM slot").ExecuteScalar()! >= MaxSlots)
            return Results.StatusCode(507);
        var id = current?.Id ?? Guid.NewGuid().ToString("N");
        var next = checked((current?.Revision ?? 0L) + 1);
        var now = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);
        if (current == null)
            Cmd(c, tx, "INSERT INTO slot VALUES($id,$key,$name,$rev)", ("$id", id), ("$key", key), ("$name", name), ("$rev", next)).ExecuteNonQuery();
        else
            Cmd(c, tx, "UPDATE slot SET revision=$rev WHERE id=$id", ("$rev", next), ("$id", id)).ExecuteNonQuery();
        Cmd(c, tx, "DELETE FROM history WHERE id=$id AND revision <= $cutoff", ("$id", id), ("$cutoff", next - KeepRevisions)).ExecuteNonQuery();
        if ((long)Cmd(c, tx, "SELECT coalesce(sum(length(data)), 0) FROM history").ExecuteScalar()! + bytes.Length > Quota)
            return Results.StatusCode(507);
        Cmd(c, tx, "INSERT INTO history VALUES($id,$rev,$hash,$now,$data)", ("$id", id),
            ("$rev", next), ("$hash", hash), ("$now", now), ("$data", bytes)).ExecuteNonQuery();
        tx.Commit();
        http.Response.Headers.ETag = ETag(next);
        return Results.Json(new { save = new Save(id, current?.Name ?? name, bytes.Length, hash, next, now) },
            statusCode: create ? 201 : 200);
    }

    bool AllowWrite(HttpRequest request)
    {
        var expectedOrigin = origin ?? request.Scheme + "://" + request.Host.Value;
        return !(request.Headers["X-SourCream-Sync"] != "1" ||
            request.Headers["Sec-Fetch-Site"].Any(v => v != "same-origin" && v != "none") ||
            (request.Headers.TryGetValue("Origin", out var suppliedOrigin) &&
                (suppliedOrigin.Count != 1 || !string.Equals(suppliedOrigin[0], expectedOrigin, StringComparison.OrdinalIgnoreCase))));
    }

    SqliteConnection Open()
    {
        var c = new SqliteConnection(connectionString);
        c.Open();
        return c;
    }

    static SqliteCommand Cmd(SqliteConnection c, SqliteTransaction? tx, string text, params (string Name, object Value)[] p)
    {
        var q = c.CreateCommand();
        q.Transaction = tx;
        q.CommandText = text;
        foreach (var (n, v) in p) q.Parameters.AddWithValue(n, v);
        return q;
    }

    static bool ValidName(string? n) => n is not null && n.Length > 4 && n[0] != '.' &&
        n.EndsWith(".sav", StringComparison.OrdinalIgnoreCase) && Encoding.UTF8.GetByteCount(n) <= 255 &&
        n.All(c => c >= 32 && c != 127 && !"<>:\"/\\|?*".Contains(c));
    static bool Positive(string? input, out long n) =>
        long.TryParse(input, NumberStyles.None, CultureInfo.InvariantCulture, out n) && n > 0;
    static bool LowerHex(string input) => input.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');
    static string ETag(long revision) => "\"" + revision.ToString(CultureInfo.InvariantCulture) + "\"";
    static Save Metadata(SqliteDataReader r) => new(r.GetString(0), r.GetString(1),
        r.GetInt64(2), r.GetString(3), r.GetInt64(4), r.GetString(5));
    sealed record Save(string Id, string Name, long Size, string Sha256, long Revision, string UpdatedUtc);
}
