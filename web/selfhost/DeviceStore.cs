using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Data.Sqlite;

sealed partial class SaveStore
{
    const int MaxDevices = 16;
    static readonly object DeviceDigestKey = new();

    public bool AuthenticateDevice(HttpContext http)
    {
        var request = http.Request;
        var path = request.Path.Value ?? "";
        // Keep this allowlist narrow even if more routes are added under /api/saves later.
        var get = HttpMethods.IsGet(request.Method);
        if (!(path == "/api/saves" && (get || HttpMethods.IsPut(request.Method))) &&
            !(get && path.StartsWith("/api/saves/", StringComparison.Ordinal) &&
                path.Length == 43 && LowerHex(path[11..]))) return false;
        var authorization = request.Headers.Authorization;
        if (authorization.Count != 1 || authorization[0] is not { Length: 50 } header ||
            !header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) return false;
        var supplied = header[7..];
        if (!supplied.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_')) return false;
        byte[] raw;
        try { raw = WebEncoders.Base64UrlDecode(supplied); }
        catch (FormatException) { return false; }
        if (raw.Length != 32 || WebEncoders.Base64UrlEncode(raw) != supplied) return false;
        var digest = SHA256.HashData(raw);
        using var c = Open();
        if (!RegisteredDevice(c, null, digest)) return false;
        http.Items[DeviceDigestKey] = digest;
        return true;
    }

    static bool RegisteredDevice(SqliteConnection c, SqliteTransaction? tx, byte[] digest)
    {
        using var q = Cmd(c, tx, "SELECT 1 FROM device WHERE digest=$digest", ("$digest", digest));
        return q.ExecuteScalar() is not null;
    }

    // Device management always belongs to the bootstrap owner. Enforce this
    // at each endpoint independently of the spelling of the request path.
    static bool CanManageDevices(HttpContext http) =>
        http.Items["account"] is AccountStore.Account { Id: AccountStore.OwnerId, Admin: true } &&
        (http.Items["legacy-basic"] is true || http.Request.Headers["X-SourCream-Account"] == AccountStore.OwnerId) &&
        !http.Items.ContainsKey(DeviceDigestKey);

    void MapDevices(WebApplication app, Func<HttpContext,bool> currentBrowserSession, SecurityAudit audit)
    {
        app.MapGet("/api/devices", (HttpContext http) =>
        {
            if (!CanManageDevices(http)) return Results.StatusCode(403);
            using var c = Open();
            using var q = Cmd(c, null, "SELECT id,name,created FROM device ORDER BY created,id");
            using var r = q.ExecuteReader();
            List<Device> devices = [];
            while (r.Read()) devices.Add(new Device(r.GetString(0), r.GetString(1), r.GetString(2)));
            return Results.Json(new { devices });
        });
        app.MapPost("/api/devices", (Delegate)((HttpContext http) => PairDevice(http,currentBrowserSession,audit)));
        app.MapDelete("/api/devices/{id}", (HttpContext http, string id) =>
        {
            if (!CanManageDevices(http) || !AllowWrite(http.Request)) return Results.StatusCode(403);
            if (id.Length != 32 || !LowerHex(id)) return Results.NotFound();
            if (!currentBrowserSession(http)) return Results.Unauthorized();
            using var c = Open();
            using var q = Cmd(c, null, "DELETE FROM device WHERE id=$id", ("$id", id));
            if (q.ExecuteNonQuery() != 1) return Results.NotFound();
            audit.Write("device-revoked","success",AccountStore.OwnerId,id);
            return Results.NoContent();
        });
    }

    async Task<IResult> PairDevice(HttpContext http, Func<HttpContext,bool> currentBrowserSession, SecurityAudit audit)
    {
        var request = http.Request;
        if (!CanManageDevices(http) || !AllowWrite(request)) return Results.StatusCode(403);
        if (!request.HasJsonContentType()) return Results.StatusCode(415);
        const int maxBody = 1024;
        if (request.ContentLength > maxBody) return Results.StatusCode(413);
        var buffer = new byte[maxBody + 1];
        var read = await request.Body.ReadAtLeastAsync(buffer, buffer.Length, false, http.RequestAborted);
        if (read > maxBody) return Results.StatusCode(413);
        string? name;
        try
        {
            using var json = JsonDocument.Parse(buffer.AsMemory(0, read));
            if (json.RootElement.ValueKind != JsonValueKind.Object ||
                !json.RootElement.TryGetProperty("name", out var value) ||
                value.ValueKind != JsonValueKind.String) return Results.BadRequest();
            name = value.GetString();
            if (name == null || name.Any(char.IsControl)) return Results.BadRequest();
            name = name.Trim().Normalize();
        }
        catch (Exception e) when (e is JsonException or ArgumentException or InvalidOperationException) { return Results.BadRequest(); }
        if (name.Length == 0 || Encoding.UTF8.GetByteCount(name) > 80) return Results.BadRequest();
        var key = name.ToLowerInvariant();
        if (!currentBrowserSession(http)) return Results.Unauthorized();
        using var c = Open();
        using var tx = c.BeginTransaction(deferred: false);
        using var duplicate = Cmd(c, tx, "SELECT 1 FROM device WHERE key=$key", ("$key", key));
        if (duplicate.ExecuteScalar() != null) return Results.Conflict();
        using var count = Cmd(c, tx, "SELECT count(*) FROM device");
        if ((long)count.ExecuteScalar()! >= MaxDevices) return Results.StatusCode(507);
        var raw = RandomNumberGenerator.GetBytes(32);
        var digest = SHA256.HashData(raw);
        var id = Guid.NewGuid().ToString("N");
        var now = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);
        using var insert = Cmd(c, tx, "INSERT INTO device VALUES($id,$key,$name,$created,$digest)", ("$id", id),
            ("$key", key), ("$name", name), ("$created", now), ("$digest", digest));
        insert.ExecuteNonQuery();
        tx.Commit();
        audit.Write("device-registered","success",AccountStore.OwnerId,id);
        return Results.Json(new { device = new Device(id, name, now), token = WebEncoders.Base64UrlEncode(raw) }, statusCode: 201);
    }

    sealed record Device(string Id, string Name, string CreatedUtc);
}
