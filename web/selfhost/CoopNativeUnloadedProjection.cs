using System.Globalization;
using System.Security.Cryptography;

// Private exact original unloaded-sector projection. The adapter retains
// these bytes only inside an isolated candidate process and never imports
// them from a player or emits them over a browser connection.
internal static class CoopNativeUnloadedProjection
{
    internal sealed record Projection(string Sector,uint World,string Facts,string[] Events,Dictionary<int,string> ProfileDigests,Dictionary<int,int[]> Actors,Dictionary<int,byte[]> Npcs,Dictionary<string,byte[]> Maps,uint Flags,string Metadata);
    internal static void Check(bool yes,string message="Invalid unloaded native projection"){if(!yes)throw new InvalidDataException(message);}
    static int I(string s)=>int.Parse(s,CultureInfo.InvariantCulture);
    static uint U(string s)=>uint.Parse(s,CultureInfo.InvariantCulture);
    static bool Digest(string s)=>s.Length is >=1 and <=16&&s.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f');
    static byte[] Read(string root,string name,int max,int? exact=null)
    {Check(Path.GetFileName(name)==name);var f=new FileInfo(Path.Combine(root,name));Check(f.Exists&&f.LinkTarget is null&&f.Length<=max&&(exact==null||f.Length==exact));var b=File.ReadAllBytes(f.FullName);Check(b.Length<=max&&(exact==null||b.Length==exact));return b;}
    internal static Projection Read(string ipc,long seq,string sector,uint world)
    {
        var dir=new DirectoryInfo(Path.Combine(ipc,$"unloaded-{seq}"));Check(dir.Exists&&dir.LinkTarget is null);string root=dir.FullName;
        var rows=System.Text.Encoding.UTF8.GetString(Read(root,"manifest",8*1024*1024)).Split('\n',StringSplitOptions.RemoveEmptyEntries);Check(rows.Length is >=205 and <=100230);
        var header=rows[0].Split(' ');Check(header.Length==6&&header[0]=="unloaded-snapshot-1"&&long.Parse(header[1])==seq&&string.Join(":",header.Skip(2).Take(3))==sector&&U(header[5])==world&&header[4]=="0");
        var profiles=new Dictionary<int,string>();var actors=new Dictionary<int,int[]>();var npcs=new Dictionary<int,byte[]>();var maps=new Dictionary<string,byte[]>();var names=new HashSet<string>{"manifest"};
        var events=new List<string>();string? facts=null,meta=null;uint flags=0;uint? declared=null;int total=0;
        foreach(var line in rows.Skip(1))
        {
            var f=line.Split(' ');Check(f.Length>0);switch(f[0])
            {
                case "S":Check(facts==null&&f.Length==4&&f.Skip(1).All(Digest));facts=f[1];break;
                case "P":Check(f.Length==4&&I(f[1]) is >=0 and <200&&f[2] is "owned-local" or "owned-remote" or "npc-local" or "npc-sector" or "other"&&Digest(f[3]));Check(profiles.TryAdd(I(f[1]),f[3]));break;
                case "E":Check(f.Length==3&&f[1] is "local-schedule" or "other"&&Digest(f[2]));if(f[1]=="other")events.Add(f[2]);break;
                case "A":Check(f.Length==16&&I(f[1]) is >=0 and <200&&I(f[2]) is >=1 and <=10);Check(actors.TryAdd(I(f[1]),f.Skip(1).Select(I).ToArray()));break;
                case "L":Check(f.Length==4&&I(f[1]) is >=0 and <200&&f[2]=="718"&&f[3]==$"profile-{f[1]}.bin"&&names.Add(f[3]));npcs.Add(I(f[1]),Read(root,f[3],718,718));break;
                case "F":Check(f.Length==5&&I(f[1]) is >=0 and <10&&f[4]==$"map-{f[1]}.bin"&&names.Add(f[4]));uint flag=U(f[2]);Check(flag!=0&&(flag&(flag-1))==0&&(flags&flag)==0);flags|=flag;int size=I(f[3]);Check(size is >=0 and <=8*1024*1024);total=checked(total+size);Check(total<=32*1024*1024);maps.Add(f[4],Read(root,f[4],8*1024*1024,size));break;
                case "B":Check(f.Length==2&&declared==null);declared=U(f[1]);break;
                case "T":Check(f.Length==3&&meta==null);_=U(f[1]);_=U(f[2]);meta=line;break;
                default:throw new InvalidDataException("Unknown unloaded projection row");
            }
        }
        Check(facts!=null&&meta!=null&&profiles.Count==200&&declared==flags&&actors.Count is >=1 and <=18&&actors.Keys.All(p=>!npcs.ContainsKey(p)));
        Check(dir.EnumerateFileSystemInfos().All(f=>f is FileInfo&&f.LinkTarget is null)&&dir.EnumerateFiles().Select(f=>f.Name).ToHashSet().SetEquals(names));
        foreach(var (id,bytes) in npcs)Check(CoopNativeContextCapsule.ProfileDigest(bytes)==profiles[id]);
        return new(sector,world,facts!,events.Order(StringComparer.Ordinal).ToArray(),profiles,actors,npcs,maps,flags,meta!);
    }
    internal static bool SameGlobal(Projection a,Projection b)=>a.Sector==b.Sector&&a.World==b.World&&a.Facts==b.Facts&&a.Events.SequenceEqual(b.Events);
    internal static bool SameLocal(Projection a,Projection b)=>SameGlobal(a,b)&&a.Flags==b.Flags&&a.Metadata==b.Metadata&&a.Actors.Count==b.Actors.Count&&a.Actors.All(p=>b.Actors.TryGetValue(p.Key,out var x)&&p.Value.SequenceEqual(x))&&
        a.Npcs.Count==b.Npcs.Count&&a.Npcs.All(p=>b.Npcs.TryGetValue(p.Key,out var x)&&p.Value.SequenceEqual(x))&&a.Maps.Count==b.Maps.Count&&a.Maps.All(p=>b.Maps.TryGetValue(p.Key,out var x)&&p.Value.SequenceEqual(x));
    internal static int[] ChangedNpcs(Projection before,Projection after)=>before.Npcs.Where(p=>!after.Npcs.TryGetValue(p.Key,out var value)||!p.Value.SequenceEqual(value)).Select(p=>p.Key).Concat(after.Npcs.Keys.Except(before.Npcs.Keys)).Order().ToArray();
}
