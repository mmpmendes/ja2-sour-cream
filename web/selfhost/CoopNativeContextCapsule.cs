using System.Globalization;
using System.Security.Cryptography;

// Private native IPC only. No capsule bytes or profile digests become a
// browser projection. Parse independently of test fixture/account count.
internal static class CoopNativeContextCapsule
{
    internal sealed record Profile(string Category,string Digest,byte[]? Snapshot);
    internal sealed record Member(int Profile,int Slot,int Grid,int Level,int Direction);
    internal sealed record Capsule(uint World,string Sector,string Facts,string[] NonSchedule,Dictionary<int,Profile> Profiles,Member[] Members,Dictionary<string,string> Maps,uint Flags);
    static void Check(bool ok){if(!ok)throw new InvalidDataException("Invalid native context capsule");}
    static int Number(string s)=>int.Parse(s,NumberStyles.None,CultureInfo.InvariantCulture);
    static uint UInt(string s)=>uint.Parse(s,NumberStyles.None,CultureInfo.InvariantCulture);
    static bool Digest(string s)=>s.Length is >=1 and <=16&&s.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f');
    static byte[] Read(string root,string name,int max,int? exact=null)
    {
        Check(Path.GetFileName(name)==name);var f=new FileInfo(Path.Combine(root,name));
        Check(f.Exists&&f.LinkTarget is null&&f.Length<=max&&(exact==null||f.Length==exact));
        var bytes=File.ReadAllBytes(f.FullName);Check(bytes.Length<=max&&(exact==null||bytes.Length==exact));return bytes;
    }
    internal static string ProfileDigest(byte[] bytes)
    {
        Check(bytes.Length==718);ulong h=14695981039346656037UL;void Add(byte b){h=unchecked((h^b)*1099511628211UL);}
        foreach(var b in bytes.Take(716))Add(b);for(int i=716;i<718;i++){Add(bytes[i]);for(int j=0;j<7;j++)Add(0);}return h.ToString("x",CultureInfo.InvariantCulture);
    }
    internal static Capsule ReadLoaded(string ipc,long serial,string sector,uint world)
    {
        Check(serial>=0);var dir=new DirectoryInfo(Path.Combine(ipc,$"checkpoint-{serial}.capsule"));Check(dir.Exists&&dir.LinkTarget is null);
        var root=dir.FullName;var rows=System.Text.Encoding.UTF8.GetString(Read(root,"manifest",8*1024*1024)).Split('\n',StringSplitOptions.RemoveEmptyEntries);
        Check(rows.Length is >=205 and <=100230);string[] Fields(string line)=>line.Split(' ',StringSplitOptions.RemoveEmptyEntries);
        var h=Fields(rows[0]);Check(h.Length==6&&h[0]=="sector-capsule-1"&&long.Parse(h[1],CultureInfo.InvariantCulture)==serial&&string.Join(":",h.Skip(2).Take(3))==sector&&UInt(h[5])==world);
        Check(Number(h[2]) is >=1 and <=16&&Number(h[3]) is >=1 and <=16&&h[4]=="0");
        var profiles=new Dictionary<int,Profile>();var members=new Dictionary<int,Member>();var map=new Dictionary<string,string>();var files=new HashSet<string>{"manifest"};
        var events=new List<string>();var local=new Dictionary<int,byte[]>();uint flags=0;uint? declared=null;int total=0;string? facts=null;bool metadata=false;
        foreach(var line in rows.Skip(1))
        {
            var f=Fields(line);Check(f.Length>0);
            switch(f[0])
            {
                case "S":Check(facts==null&&f.Length==4&&f.Skip(1).All(Digest));facts=f[1];break;
                case "E":Check(f.Length==3&&f[1] is "other" or "local-schedule"&&Digest(f[2]));if(f[1]=="other")events.Add(f[2]);break;
                case "P":
                    Check(f.Length==4&&Number(f[1]) is >=0 and <200&&f[2] is "owned-local" or "owned-remote" or "npc-local" or "npc-sector" or "other"&&Digest(f[3]));
                    Check(profiles.TryAdd(Number(f[1]),new(f[2],f[3],null)));break;
                case "L":
                    Check(f.Length==4&&Number(f[1]) is >=0 and <200&&f[2]=="718"&&f[3]==$"profile-{f[1]}.bin"&&files.Add(f[3]));
                    Check(local.TryAdd(Number(f[1]),Read(root,f[3],718,718)));break;
                case "F":
                    Check(f.Length==5&&Number(f[1]) is >=0 and <10&&f[4]==$"map-{f[1]}.bin"&&files.Add(f[4]));
                    uint flag=UInt(f[2]);Check(flag!=0&&(flag&(flag-1))==0&&(flags&flag)==0);flags|=flag;
                    int size=Number(f[3]);Check(size<=8*1024*1024);total=checked(total+size);Check(total<=32*1024*1024);
                    map.Add(f[4],Convert.ToHexStringLower(SHA256.HashData(Read(root,f[4],8*1024*1024,size))));break;
                case "B":Check(f.Length==2&&declared==null);declared=UInt(f[1]);break;
                case "T":Check(f.Length==3&&!metadata);_=UInt(f[1]);_=UInt(f[2]);metadata=true;break;
                case "M":
                    Check(f.Length==14&&Number(f[1]) is >=0 and <200&&Number(f[2]) is >=1 and <=10&&Number(f[3]) is >=0 and <25600&&f[4]=="0"&&Number(f[5]) is >=0 and <=7);
                    Check(members.TryAdd(Number(f[1]),new(Number(f[1]),Number(f[2]),Number(f[3]),0,Number(f[5]))));break;
                default:throw new InvalidDataException("Unknown native capsule row");
            }
        }
        Check(facts!=null&&profiles.Count==200&&declared==flags&&metadata&&members.Count is >=1 and <=18&&local.Count==profiles.Values.Count(p=>p.Category is "owned-local" or "npc-local"));
        Check(dir.EnumerateFileSystemInfos().All(f=>f is FileInfo&&f.LinkTarget is null)&&dir.EnumerateFiles().Select(f=>f.Name).ToHashSet().SetEquals(files));
        foreach(var (id,bytes) in local){var p=profiles[id];Check(p.Category is "owned-local" or "npc-local"&&ProfileDigest(bytes)==p.Digest);profiles[id]=p with{Snapshot=bytes};}
        Check(members.Values.All(m=>profiles[m.Profile].Category=="owned-local"&&local.ContainsKey(m.Profile))&&profiles.Where(p=>p.Value.Category=="owned-local").All(p=>members.ContainsKey(p.Key)));
        return new(world,sector,facts!,events.Order(StringComparer.Ordinal).ToArray(),profiles,members.Values.OrderBy(m=>m.Profile).ToArray(),map,flags);
    }
    // Ownership is supplied by the existing authenticated campaign roster, not
    // by a native capsule or by a client. A changed global effect must block
    // independent movement admission and be handled by the single authority.
    internal static CoopSectorContextLedger.ProfileDelta[] ValidateLocalWalk(Capsule before,Capsule after,IReadOnlyDictionary<int,int> ownedSlots,int movingProfile,int target)
    {
        Check(before.World==after.World&&before.Sector==after.Sector&&before.Facts==after.Facts&&before.NonSchedule.SequenceEqual(after.NonSchedule));
        Check(before.Members.Length==after.Members.Length&&before.Members.Any(m=>m.Profile==movingProfile)&&target is >=0 and <25600);
        foreach(var a in before.Members)
        {
            var b=after.Members.SingleOrDefault(m=>m.Profile==a.Profile);Check(b!=null&&ownedSlots.TryGetValue(a.Profile,out var slot)&&slot==a.Slot&&b.Slot==a.Slot&&b.Level==a.Level&&b.Grid==(a.Profile==movingProfile?target:a.Grid));
        }
        var effects=new List<CoopSectorContextLedger.ProfileDelta>();foreach(var (id,p) in before.Profiles)
        {
            var q=after.Profiles[id];if(p.Digest==q.Digest){Check(p.Category==q.Category);continue;}
            Check(p.Category==q.Category&&p.Snapshot!=null&&q.Snapshot!=null);
            effects.Add(new(id,Convert.ToHexStringLower(SHA256.HashData(p.Snapshot!)),q.Snapshot!));
        }
        return effects.ToArray();
    }
}
