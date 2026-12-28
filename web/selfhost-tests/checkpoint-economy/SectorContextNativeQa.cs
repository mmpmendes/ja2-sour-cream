using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;

// Test-only bridge for the explicitly discarded native two-context fixture.
// This authenticates neither network clients nor arbitrary files; the only
// caller is the isolated native QA harness. Never register as a server route.
static partial class SectorContextNativeQa
{
    static readonly JsonSerializerOptions Json=new(){PropertyNameCaseInsensitive=true};
    static string Hash(byte[] bytes)=>Convert.ToHexStringLower(SHA256.HashData(bytes));
    static string Read(string dir,string name)=>File.ReadAllText(Path.Combine(dir,name)).Trim();
    static byte[] Bytes(string dir,string name)=>File.ReadAllBytes(Path.Combine(dir,name));
    static void Check(bool yes){if(!yes)throw new InvalidDataException("Native context QA receipt mismatch");}
    sealed record Worker(int Slot,int Actor,string Account,string Sector,string Ipc,int Grid);
    sealed record Command(string Op,CoopSectorContextLedger.Walk? Walk,long NativeSeq,long NativeSave,int Slot=0);
    static string[] Lines(string s)=>s.Split('\n',StringSplitOptions.RemoveEmptyEntries);
    static string[] Fields(string line)=>line.Split(' ',StringSplitOptions.RemoveEmptyEntries);
    static int Grid(Worker w,long save)
    {
        var lines=Lines(Read(w.Ipc,"tactical-"+w.Slot));
        var h=Fields(lines[0]);
        Check(h.Length==7&&h[1]=="v2"&&h[2]==save.ToString()&&string.Join(":",h.Skip(4))==w.Sector);
        var actors=lines.Skip(1).Where(s=>s.StartsWith("A ")).Select(Fields).Where(a=>a[2]==w.Slot.ToString()).ToArray();
        Check(actors.Length==1&&actors[0][1]==w.Actor.ToString());
        Check(!lines.Skip(1).Where(s=>s.StartsWith("A ")).Select(Fields).Any(a=>a[2]==(3-w.Slot).ToString()));
        Check(Read(w.Ipc,"tactical-"+(3-w.Slot)).EndsWith(" none",StringComparison.Ordinal));
        var status=Fields(Read(w.Ipc,"status"));
        Check(status.Length==8&&status[0]=="paused"&&status[2]=="111900"&&status[3]==save.ToString()&&status[^1]=="2");
        return int.Parse(actors[0][5]);
    }
    // Deliberately bounded proof: strategic clock + finance ledger (zero
    // events) + original global roster and inventory rows. This is NOT a digest
    // of every global quest/fact/event; future adapter must reject or coordinate
    // those effects explicitly. No original save is deserialized or merged.
    static string BoundedAnchor(Worker w,long serial)
    {
        var prefix="checkpoint-"+serial;
        var finance=Lines(Read(w.Ipc,prefix+".finance"));
        Check(finance.Length==1&&finance[0]=="sc13-finance-1 39000 39000 0");
        var world=Read(w.Ipc,prefix+".world");Check(world=="111900");
        var roster=Lines(Read(w.Ipc,prefix+".lifecycle"));
        var inv=Lines(Read(w.Ipc,prefix+".inventory"));
        Check(roster.Length==3&&Fields(roster[0])[2]==serial.ToString());
        Check(inv.Length==39&&Fields(inv[0])[2]==serial.ToString());
        return Hash(Encoding.UTF8.GetBytes(world+"\n"+finance[0]+"\n"+string.Join('\n',roster.Skip(1))+"\n"+string.Join('\n',inv.Skip(1))));
    }
    sealed record Scope(string Facts,Dictionary<int,(string Category,string Digest)> Profiles,string[] NonSchedule,Dictionary<int,byte[]> Local);
    static string ProfileDigest(byte[] bytes)
    {
        Check(bytes.Length==718);
        ulong h=14695981039346656037UL;
        void Add(byte b){h=unchecked((h^b)*1099511628211UL);}
        foreach(var b in bytes.Take(716))Add(b);
        for(int i=716;i<718;i++){Add(bytes[i]);for(int j=0;j<7;j++)Add(0);}
        return h.ToString("x");
    }
    static Scope ReadScope(Worker w,long save)
    {
        string dir=Path.Combine(w.Ipc,$"checkpoint-{save}.capsule");
        var rows=Lines(Read(dir,"manifest"));
        var h=Fields(rows[0]);Check(h.Length==6&&h[0]=="sector-capsule-1"&&h[1]==save.ToString()&&string.Join(":",h.Skip(2).Take(3))==w.Sector&&h[5]=="111900");
        var profiles=rows.Where(r=>r.StartsWith("P ")).Select(Fields).ToDictionary(p=>int.Parse(p[1]),p=>(Category:p[2],Digest:p[3]));
        Check(profiles.Count==200);
        var local=new Dictionary<int,byte[]>();
        foreach(var r in rows.Where(r=>r.StartsWith("L ")).Select(Fields))
        {
            var id=int.Parse(r[1]);Check(r.Length==4&&r[2]=="718"&&r[3]==$"profile-{id}.bin"&&profiles.TryGetValue(id,out var p)&&p.Category is "npc-local" or "owned-local");
            var snapshot=Bytes(dir,r[3]);Check(ProfileDigest(snapshot)==profiles[id].Digest);
            local.Add(id,snapshot);
        }
        Check(local.Count==profiles.Count(p=>p.Value.Category is "npc-local" or "owned-local"));
        var events=rows.Where(r=>r.StartsWith("E ")).Select(Fields).Where(e=>e[1]=="other").Select(e=>e[2]).Order(StringComparer.Ordinal).ToArray();
        return new(Fields(rows.Single(r=>r.StartsWith("S ")))[1],profiles,events,local);
    }
    sealed class GlobalEffectRequired(string reason):Exception(reason)
    {public string Reason{get;}=reason;}
    static CoopSectorContextLedger.ProfileDelta[] LocalEffects(Worker w,long before,long after)
    {
        return LocalEffects(ReadScope(w,before),ReadScope(w,after));
    }
    static CoopSectorContextLedger.ProfileDelta[] LocalEffects(Scope old,Scope next)
    {
        // Any actual fact/quest or non-tactical-schedule event change must
        // close local admission and be reconciled by global authority. This
        // test stops here; it does not invent a global receipt or merge saves.
        if(old.Facts!=next.Facts)throw new GlobalEffectRequired("quest-fact");
        if(!old.NonSchedule.SequenceEqual(next.NonSchedule))throw new GlobalEffectRequired("strategic-event");
        var changes=new List<CoopSectorContextLedger.ProfileDelta>();
        foreach(var (id,p) in old.Profiles)
        {
            var q=next.Profiles[id];
            if(p.Digest==q.Digest)continue;
            if(p.Category!=q.Category||!old.Local.TryGetValue(id,out var from)||!next.Local.TryGetValue(id,out var to))
                throw new GlobalEffectRequired("profile-scope");
            changes.Add(new(id,Hash(from),to));
        }
        return changes.ToArray();
    }
    public static void Run(string[] args)
    {
        if(args.Length==2&&args[0]=="--sector-context-reanchor-qa"){RunReanchor(args[1]);return;}
        if(args.Length==2&&args[0]=="--sector-context-shared-qa"){RunShared(args[1]);return;}
        if(args.Length!=2||args[0]!="--sector-context-native-qa")throw new ArgumentException("Only explicit discarded context QA supported");
        var root=Path.GetFullPath(args[1]);
        Check(Path.GetFileName(root).StartsWith("sc13-sector-context-qa-",StringComparison.Ordinal)&&Directory.Exists(root));
        var dbfile=Path.Combine(root,"context-ledger.sqlite");Check(!File.Exists(dbfile));
        var conn=new SqliteConnection("Data Source="+dbfile+";Foreign Keys=True");
        conn.Open();
        try
        {
            var ledger=new CoopSectorContextLedger(conn);
            var ws=new[]{new Worker(1,51,"A","13:2:0",Path.Combine(root,"1","ipc"),0),new Worker(2,52,"B","13:3:0",Path.Combine(root,"2","ipc"),0)};
            for(int i=0;i<ws.Length;i++)ws[i]=ws[i] with {Grid=Grid(ws[i],1)};
            var fp=BoundedAnchor(ws[0],1);Check(BoundedAnchor(ws[1],1)==fp);
            ledger.Create();ledger.Initialize(1,0,111900,fp);
            var capsules=ws.All(w=>Directory.Exists(Path.Combine(w.Ipc,"checkpoint-1.capsule")));
            foreach(var w in ws){
                ledger.Register(w.Sector,Bytes(w.Ipc,"checkpoint-1.sav"),[(w.Actor,w.Account,w.Grid)]);
                if(capsules)ledger.RegisterProfiles(w.Sector,ReadScope(w,1).Local.Select(p=>(p.Key,p.Value)).ToArray());
            }

            ledger.OpenAdmission();
            Succeed(new{result="initialized",fingerprint=fp});
            string? line;
            while((line=Console.ReadLine())!=null)
            {
                var cmd=JsonSerializer.Deserialize<Command>(line,Json)??throw new InvalidDataException();
                switch(cmd.Op)
                {
                    case "begin":
                    {
                        var w=cmd.Walk??throw new InvalidDataException();
                        var native=ws.Single(x=>x.Account==w.Account);
                        Check(native.Sector==w.Sector&&native.Actor==w.Actor&&Grid(native,cmd.NativeSave)==w.From);
                        Check(BoundedAnchor(native,cmd.NativeSave)==fp);
                        Succeed(ledger.Begin(w));break;
                    }
                    case "complete":
                    case "reject":
                    {
                        var w=cmd.Walk??throw new InvalidDataException();
                        var native=ws.Single(x=>x.Account==w.Account);
                        var expected=cmd.Op=="complete"?"applied":"rejected";
                        var r=Read(native.Ipc,"command-result");
                        Check(r==$"{cmd.NativeSeq} {expected} {cmd.NativeSave}");
                        Check(Grid(native,cmd.NativeSave)==(expected=="applied"?w.To:w.From));
                        Check(BoundedAnchor(native,cmd.NativeSave)==fp);
                        if(expected=="rejected"){Succeed(ledger.Reject(w,111900,fp));break;}
                        CoopSectorContextLedger.ProfileDelta[]? effects;
                        try{effects=capsules?LocalEffects(native,cmd.NativeSave-1,cmd.NativeSave):null;}
                        catch(GlobalEffectRequired barrier){Succeed(ledger.RequireGlobal(w,barrier.Reason));break;}
                        var receipt=new CoopSectorContextLedger.Receipt(w.Account,w.Id,w.Epoch,w.GlobalRevision,w.Sector,w.Lease,w.Revision,w.Actor,w.From,w.To,111900,fp,Bytes(native.Ipc,$"checkpoint-{cmd.NativeSave}.sav"),effects);
                        Succeed(ledger.Complete(receipt));break;
                    }
                    case "freeze":
                    {
                        ledger.CloseAdmission();var before=ledger.Freeze();
                        // Reopen SQLite, re-read both checkpoint hashes and heads.
                        conn.Close();conn.Dispose();conn=new SqliteConnection("Data Source="+dbfile+";Foreign Keys=True");conn.Open();ledger=new CoopSectorContextLedger(conn);
                        var after=ledger.Freeze();Check(JsonSerializer.Serialize(before)==JsonSerializer.Serialize(after));
                        foreach(var w in ws)Check(Hash(ledger.ReadCheckpoint(w.Sector,1))==after.Sectors.Single(h=>h.Sector==w.Sector).Hash);
                        Succeed(after);break;
                    }
                    case "recover":
                    {
                        var w=ws.Single(x=>x.Slot==cmd.Slot);
                        var before=ledger.Freeze();var h=before.Sectors.Single(x=>x.Sector==w.Sector);
                        ledger.Fence(w.Sector);
                        var bytes=ledger.ReadCheckpoint(w.Sector,h.Lease+1);
                        Check(Hash(bytes)==h.Hash);
                        // Only the fresh isolated worker directory may consume
                        // this temporary opaque local checkpoint.
                        var file=Path.Combine(root,"restore-"+w.Slot+".sav");Check(!File.Exists(file));
                        File.WriteAllBytes(file,bytes);
                        var after=ledger.Freeze();
                        Check(after.Sectors.Single(x=>x.Sector==w.Sector).Lease==h.Lease+1);
                        Check(after.Sectors.Single(x=>x.Sector!=w.Sector)==before.Sectors.Single(x=>x.Sector!=w.Sector));
                        Succeed(after);break;
                    }
                    default:throw new InvalidDataException("Unknown QA command");
                }
            }
        }
        finally{conn.Dispose();}
    }
    static void Succeed(object x){Console.WriteLine(JsonSerializer.Serialize(x,new JsonSerializerOptions{PropertyNamingPolicy=JsonNamingPolicy.CamelCase}));Console.Out.Flush();}
}
