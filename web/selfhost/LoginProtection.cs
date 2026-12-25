using System.Net;
using System.Net.Sockets;

// In-memory, bounded, per-process login protection. The account-wide dimension
// adds latency rather than locking an account: another peer can still sign in.
sealed class LoginProtection
{
    const long Window = 60_000;
    const int OriginLimit = 40, PairLimit = 8, MaxConcurrent = 8, MaxPerOrigin = 2, MaxPerAccount = 2;
    readonly object gate = new();
    readonly Dictionary<string, Counter> origins = new(), pairs = new(), failures = new();
    readonly Dictionary<string,int> active = new(), activeAccounts = new();
    readonly IPAddress? trustedProxy;
    int concurrent;

    public LoginProtection(string? proxy)
    {
        if (!string.IsNullOrEmpty(proxy))
        {
            if (!IPAddress.TryParse(proxy,out var ip) || ip.Equals(IPAddress.Any) || ip.Equals(IPAddress.IPv6Any))
                throw new InvalidDataException("Expected one exact trusted proxy IP.");
            trustedProxy = Normalize(ip);
        }
    }

    public string Source(HttpContext http)
    {
        var peer = http.Connection.RemoteIpAddress;
        if (peer == null) return "unknown";
        peer = Normalize(peer);
        // Only a deliberately configured, isolated Cloudflare connector may
        // supply this header. Never use X-Forwarded-For or arbitrary proxies.
        if (peer.Equals(trustedProxy) &&
            http.Request.Headers["CF-Connecting-IP"] is { Count: 1 } values &&
            IPAddress.TryParse(values[0], out var client))
            peer = Normalize(client);
        if (peer.AddressFamily == AddressFamily.InterNetworkV6)
        {
            var bytes = peer.GetAddressBytes();
            Array.Clear(bytes,8,8);
            return new IPAddress(bytes).ToString() + "/64";
        }
        return peer.ToString();
    }

    static IPAddress Normalize(IPAddress ip) => ip.IsIPv4MappedToIPv6 ? ip.MapToIPv4() : ip;

    public bool AdmitSource(string source, out int retry)
    {
        lock (gate) return Take(origins, source, OriginLimit, 4096, out retry);
    }

    public IDisposable? BeginVerification(string source, string account, out int retry, out int delay)
    {
        lock (gate)
        {
            delay = 0;
            retry = 1;
            active.TryGetValue(source,out var n);
            activeAccounts.TryGetValue(account,out var a);
            if (concurrent >= MaxConcurrent || n >= MaxPerOrigin || a >= MaxPerAccount) return null;
            if (!Take(pairs, source + "\0" + account, PairLimit, 8192, out retry)) return null;
            var count = Current(failures,account,4096).Count;
            delay = count < 3 ? 0 : Math.Min(1000, 100 * (count - 2));
            concurrent++;
            active[source] = n + 1;
            activeAccounts[account] = a + 1;
            return new Permit(this,source,account);
        }
    }

    public void Failed(string account)
    {
        lock (gate)
        {
            var counter = Current(failures,account,4096);
            counter.Count = Math.Min(20,counter.Count + 1);
        }
    }

    static bool Take(Dictionary<string,Counter> counters,string key,int max,int capacity,out int retry)
    {
        var counter = Current(counters,key,capacity);
        retry = Math.Max(1,(int)Math.Ceiling((counter.End - Environment.TickCount64)/1000d));
        if (counter.Count >= max) return false;
        counter.Count++;
        return true;
    }

    static Counter Current(Dictionary<string,Counter> counters,string key,int capacity)
    {
        var now = Environment.TickCount64;
        if (counters.TryGetValue(key,out var current) && current.End > now) return current;
        if (counters.Count >= capacity && !counters.ContainsKey(key))
        {
            // Evict the oldest window, not an arbitrary new key. Independent
            // maps keep account churn from resetting the source budget.
            counters.Remove(counters.MinBy(pair => pair.Value.End).Key);
        }
        return counters[key] = new Counter { End = now + Window };
    }

    sealed class Counter { public int Count; public long End; }

    sealed class Permit(LoginProtection owner,string source,string account) : IDisposable
    {
        bool disposed;
        public void Dispose()
        {
            lock(owner.gate)
            {
                if (disposed) return;
                disposed = true;
                owner.concurrent--;
                if (--owner.active[source] == 0) owner.active.Remove(source);
                if (--owner.activeAccounts[account] == 0) owner.activeAccounts.Remove(account);
            }
        }
    }
}
