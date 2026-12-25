using System.Security.Cryptography;
using System.Text;
using Microsoft.Data.Sqlite;

// Private, bounded SQLite audit trail. No request bodies, passwords, bearer
// tokens, cookies, names or raw IP addresses are accepted or persisted.
sealed class SecurityAudit : IDisposable
{
    const int MaxEntries = 10000;
    const long RetentionSeconds = 30L * 86400;
    readonly string connectionString;
    readonly byte[] key;
    readonly object gate = new();
    long nextLimited, nextWarning;
    readonly Timer maintenance;
    public SecurityAudit(string state)
    {
        var path = Path.Combine(state,"security-audit.sqlite3");
        foreach (var file in new[] {path,path+"-wal",path+"-shm"})
            if (new FileInfo(file).LinkTarget != null ||
                (File.Exists(file) && (File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0))
                throw new IOException();
        connectionString = new SqliteConnectionStringBuilder { DataSource=path,DefaultTimeout=2 }.ToString();
        using var c=Open();
        Command(c,null,"""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS metadata (id INTEGER PRIMARY KEY CHECK(id=1), key BLOB NOT NULL);
            CREATE TABLE IF NOT EXISTS event (
                id INTEGER PRIMARY KEY, utc INTEGER NOT NULL, kind TEXT NOT NULL,
                outcome TEXT NOT NULL, actor TEXT, target TEXT, source TEXT);
            CREATE INDEX IF NOT EXISTS event_utc ON event(utc);
            """).ExecuteNonQuery();
        using var tx=c.BeginTransaction(deferred:false);
        using(var insert=Command(c,tx,"INSERT OR IGNORE INTO metadata VALUES(1,$key)",("$key",RandomNumberGenerator.GetBytes(32))))
            insert.ExecuteNonQuery();
        using(var q=Command(c,tx,"SELECT key FROM metadata WHERE id=1"))
            key=(byte[])q.ExecuteScalar()!;
        if(key.Length != 32) throw new InvalidDataException();
        Prune(c,tx,Now());
        tx.Commit();
        maintenance = new Timer(_ => Maintain(),null,TimeSpan.FromHours(1),TimeSpan.FromHours(1));
    }

    public void Dispose()=>maintenance.Dispose();

    void Maintain()
    {
        lock(gate)
        {
            try
            {
                using var c=Open();
                using(var tx=c.BeginTransaction(deferred:false))
                {
                    Prune(c,tx,Now());
                    tx.Commit();
                }
                using var q=Command(c,null,"PRAGMA wal_checkpoint(TRUNCATE)");
                q.ExecuteNonQuery();
            }
            catch(Exception e) when(e is SqliteException or IOException or UnauthorizedAccessException)
            { Warn(); }
        }
    }

    public string Pseudonym(string domain,string value) =>
        Convert.ToHexString(HMACSHA256.HashData(key,Encoding.UTF8.GetBytes(domain+"\0"+value)))[..32].ToLowerInvariant();

    public void Write(string kind,string outcome,string? actor=null,string? target=null,string? source=null)
    {
        lock(gate)
        {
            // Repeated refused requests must not turn logging into an
            // unbounded disk-write channel. Keep one rate-limit event per 30s.
            if(outcome=="limited")
            {
                var now=Environment.TickCount64;
                if(now<nextLimited) return;
                nextLimited=now+30000;
            }
            try
            {
                using var c=Open();
                using var tx=c.BeginTransaction(deferred:false);
                var utc=Now();
                using(var insert=Command(c,tx,"INSERT INTO event(utc,kind,outcome,actor,target,source) VALUES($utc,$kind,$outcome,$actor,$target,$source)",
                    ("$utc",utc),("$kind",kind),("$outcome",outcome),("$actor",actor),("$target",target),("$source",source)))
                    insert.ExecuteNonQuery();
                Prune(c,tx,utc);
                tx.Commit();
            }
            catch(Exception e) when(e is SqliteException or IOException or UnauthorizedAccessException)
            {
                // Authentication and save results must not become ambiguous
                // when the audit disk fails. Emit only a fixed operator warning.
                Warn();
            }
        }
    }

    void Warn()
    {
        var now=Environment.TickCount64;
        if(now<nextWarning) return;
        nextWarning=now+60000;
        Console.Error.WriteLine("Security audit failed; check the private state volume.");
    }

    public object Recent()
    {
        lock(gate)
        {
            using var c=Open();
            using var q=Command(c,null,"SELECT utc,kind,outcome,actor,target,source FROM event WHERE utc >= $start ORDER BY id DESC LIMIT 200",
                ("$start",Now()-RetentionSeconds));
            using var r=q.ExecuteReader();
            List<object> events=[];
            string? Field(int index)=>r.IsDBNull(index)?null:r.GetString(index);
            while(r.Read()) events.Add(new {utc=DateTimeOffset.FromUnixTimeSeconds(r.GetInt64(0)),kind=r.GetString(1),outcome=r.GetString(2),
                actor=Field(3),target=Field(4),source=Field(5)});
            return new {events};
        }
    }

    static long Now()=>DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    static void Prune(SqliteConnection c,SqliteTransaction tx,long now)
    {
        using var q=Command(c,tx,"""
            DELETE FROM event WHERE utc < $start;
            DELETE FROM event WHERE id <= (SELECT id FROM event ORDER BY id DESC LIMIT 1 OFFSET $max);
            """,("$start",now-RetentionSeconds),("$max",MaxEntries));
        q.ExecuteNonQuery();
    }
    SqliteConnection Open()
    {
        var c=new SqliteConnection(connectionString);
        c.Open();
        using var q=Command(c,null,"PRAGMA secure_delete=ON; PRAGMA journal_size_limit=1048576");
        q.ExecuteNonQuery();
        return c;
    }
    static SqliteCommand Command(SqliteConnection c,SqliteTransaction? tx,string sql,params (string Name,object? Value)[] p)
    {
        var cmd=c.CreateCommand();cmd.Transaction=tx;cmd.CommandText=sql;
        foreach(var (n,v) in p) cmd.Parameters.AddWithValue(n,v??DBNull.Value);
        return cmd;
    }
}
