using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;

// M1b bootstrap integration proof, explicitly opt-in and not a running
// multiplayer engine. All inputs are scoped to the locked membership.
sealed partial class CoopLobby
{
    readonly string statePath;
    readonly SemaphoreSlim bootstrapGate = new(1,1);
    bool bootstrapEnabled;
    void MapBootstrapProof(WebApplication app)
    {
        var engine=Environment.GetEnvironmentVariable("SOURCREAM_COOP_NATIVE_PROOF");
        var game=Environment.GetEnvironmentVariable("SOURCREAM_COOP_ENGINE_GAME_ROOT");
        if(string.IsNullOrEmpty(engine) && string.IsNullOrEmpty(game))return;
        if(!Path.IsPathFullyQualified(engine ?? "")||!File.Exists(engine)||
           !Path.IsPathFullyQualified(game ?? "")||!Directory.Exists(game)) throw new InvalidDataException();
        var dataset=Environment.GetEnvironmentVariable("SOURCREAM_GAME_PATH") ?? "";
        if(!string.Equals(Path.GetFullPath(Path.Combine(game!,"data")),Path.TrimEndingDirectorySeparator(Path.GetFullPath(dataset)),StringComparison.Ordinal))
            throw new InvalidDataException();
        bootstrapEnabled=true;
        MapIMPSchema(app,engine!,game!);
        using var c=Open();
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS imp_draft(
              campaign_id TEXT NOT NULL, account TEXT NOT NULL, draft TEXT NOT NULL,
              PRIMARY KEY(campaign_id,account), FOREIGN KEY(campaign_id,account) REFERENCES participant(campaign_id,account));
            CREATE TABLE IF NOT EXISTS bootstrap(
              campaign_id TEXT PRIMARY KEY REFERENCES campaign(id), attempt TEXT NOT NULL,
              lease INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('running','failed','checkpoint')),
              hash TEXT, checkpoint BLOB, profile_map TEXT);
            """).ExecuteNonQuery();
        MapInitialEconomy(app);
        if(Environment.GetEnvironmentVariable("SOURCREAM_COOP_SESSION_PROOF")=="1")MapSessionProof(app,engine!,game!);
        app.MapGet("/api/coop/campaigns/{id}/draft",(HttpContext http,string id)=>DraftRead(http,id));
        app.MapPut("/api/coop/campaigns/{id}/draft",(HttpContext http,string id)=>DraftWrite(http,id,engine!,game!,app.Lifetime.ApplicationStopping));
        app.MapGet("/api/coop/campaigns/{id}/checkpoint",(HttpContext http,string id)=>Checkpoint(http,id));
        app.MapPost("/api/coop/campaigns/{id}/bootstrap",(HttpContext http,string id)=>Bootstrap(http,id,engine!,game!,app.Lifetime.ApplicationStopping));
    }
    sealed record Draft(string? Full,string? Nick,bool Male,int Portrait,int Voice,int[]? Stats,int[]? Answers);
    sealed record OwnerDraft(int Slot,string Account,Draft Draft);
    sealed record ProfileAssignment(int Slot,string Account,int Profile);
    static bool ProofName(string? n,int max)=>n is {Length:>0}&&n.Length<=max&&n.Trim()==n&&
        n.IsNormalized(NormalizationForm.FormC)&&
        n.All(c=>c is >= 'A' and <= 'Z' or >= 'a' and <= 'z' or >= '0' and <= '9' or ' ' or '-' or >= '\u00c0' and <= '\u00d6' or >= '\u00d8' and <= '\u00f6' or >= '\u00f8' and <= '\u017f');
    // Vanilla policy preflight, then native worker applies its actual policy
    // and original questionnaire/confirmation. No client profile ID or money.
    static bool ValidDraft(Draft? d)
    {
        if(d is null||!ProofName(d.Full,29)||!ProofName(d.Nick,8)||d.Portrait<0||d.Portrait>15||d.Voice<0||d.Voice>15||
           d.Stats is not {Length:10}||d.Answers is not {Length:16})return false;
        int total=0;
        for(int i=0;i<10;i++)
        {
            var n=d.Stats[i];if(i>=6&&n==0)total+=20;
            else if(n>=35&&n<=85)total+=n;else return false;
        }
        int[] limits=[6,4,4,5,4,5,4,4,4,4,5,8,4,4,4,4];
        return total<=590&&d.Answers.Select((v,i)=>v>=0&&v<limits[i]).All(v=>v);
    }
    IResult DraftRead(HttpContext http,string id)
    {
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        using var c=Open();using var tx=c.BeginTransaction();
        var v=View(c,tx,id,a.Id);if(v is null)return Results.NotFound();
        if(!v.Locked)return Results.Conflict();
        var raw=Cmd(c,tx,"SELECT draft FROM imp_draft WHERE campaign_id=$id AND account=$a",("$id",id),("$a",a.Id)).ExecuteScalar() as string;
        var readyCount=(long)Cmd(c,tx,"SELECT count(*) FROM imp_draft WHERE campaign_id=$id",("$id",id)).ExecuteScalar()!;
        return Results.Json(new {draft=raw is null?null:JsonSerializer.Deserialize<Draft>(raw,Json),readyCount});
    }
    async Task<IResult> DraftWrite(HttpContext http,string id,string engine,string game,CancellationToken shutdown)
    {
        if(!WriteAllowed(http))return Results.StatusCode(403);
        if(!ValidId(id)||!http.Request.HasJsonContentType()||http.Request.ContentLength>2048)return Results.BadRequest();
        var buffer=new byte[2049];var n=await http.Request.Body.ReadAtLeastAsync(buffer,buffer.Length,false,http.RequestAborted);
        if(n>2048)return Results.BadRequest();
        Draft? d;try{d=JsonSerializer.Deserialize<Draft>(buffer.AsSpan(0,n),Json);}catch(JsonException){return Results.BadRequest();}
        if(!ValidDraft(d))return Results.BadRequest();
        if(CheckSchemaAccess(http,id) is { } denied)return denied;
        IMPSchemaBundle schema;try{schema=await LoadIMPSchema(engine,game,shutdown);}catch{return Results.StatusCode(503);}
        var options=schema.Genders[d!.Male?1:0];
        if(d.Portrait>=options.PortraitCount||d.Voice>=options.VoiceCount)return Results.BadRequest();
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        var v=View(c,tx,id,a.Id);if(v is null)return Results.NotFound();
        if(!v.Locked)return Results.Conflict();
        var status=Cmd(c,tx,"SELECT status FROM bootstrap WHERE campaign_id=$id",("$id",id)).ExecuteScalar() as string;
        if(status is "running" or "checkpoint")return Results.Conflict();
        Cmd(c,tx,"INSERT INTO imp_draft VALUES($id,$a,$d) ON CONFLICT(campaign_id,account) DO UPDATE SET draft=excluded.draft",
            ("$id",id),("$a",a.Id),("$d",JsonSerializer.Serialize(d,Json))).ExecuteNonQuery();
        tx.Commit();return Results.NoContent();
    }
    IResult Checkpoint(HttpContext http,string id)
    {
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        using var c=Open();using var tx=c.BeginTransaction();
        var v=View(c,tx,id,a.Id);if(v is null)return Results.NotFound();
        using var q=Cmd(c,tx,"SELECT status,hash,profile_map FROM bootstrap WHERE campaign_id=$id",("$id",id));
        using var r=q.ExecuteReader();
        if(!r.Read())return Results.Json(new {status="not-initialized"});
        var status=r.GetString(0);
        if(status!="checkpoint")return Results.Json(new {status});
        var profiles=JsonSerializer.Deserialize<ProfileAssignment[]>(r.GetString(2),Json)!;
        return Results.Json(new {status,hash=r.GetString(1),profile=profiles.Single(p=>p.Account==a.Id).Profile});
    }
    async Task<IResult> Bootstrap(HttpContext http,string id,string engine,string game,CancellationToken shutdown)
    {
        if(!WriteAllowed(http))return Results.StatusCode(403);
        if(!ValidId(id)||http.Request.ContentLength is >0)return Results.BadRequest();
        if(!await bootstrapGate.WaitAsync(0,shutdown))return Results.StatusCode(409);
        string? attempt=null;
        try
        {
            List<OwnerDraft> drafts=[];
            using(var c=Open())
            using(var tx=c.BeginTransaction(deferred:false))
            {
                var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
                var v=View(c,tx,id,a.Id);if(v is null)return Results.NotFound();
                if(!v.Locked||!v.IsCreator)return Results.StatusCode(403);
                var now=DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                using(var q=Cmd(c,tx,"SELECT status,lease FROM bootstrap WHERE campaign_id=$id",("$id",id)))
                using(var r=q.ExecuteReader())if(r.Read())
                {
                    if(r.GetString(0)=="checkpoint")return Results.Json(new {status="checkpoint"});
                    if(r.GetString(0)=="running"&&r.GetInt64(1)>now)return Results.Conflict();
                }
                using(var q=Cmd(c,tx,"""
                    SELECT p.slot,p.account,d.draft FROM participant p JOIN imp_draft d
                    ON p.campaign_id=d.campaign_id AND p.account=d.account WHERE p.campaign_id=$id ORDER BY p.slot
                    """,("$id",id)))
                using(var r=q.ExecuteReader())while(r.Read())drafts.Add(new(r.GetInt32(0),r.GetString(1),JsonSerializer.Deserialize<Draft>(r.GetString(2),Json)!));
                if(drafts.Count!=2||drafts.Any(d=>!ValidDraft(d.Draft)||accounts.FindById(d.Account)?.Active!=true)||
                   StringComparer.OrdinalIgnoreCase.Equals(drafts[0].Draft.Nick,drafts[1].Draft.Nick))return Results.Conflict();
                attempt=Guid.NewGuid().ToString("N");
                Cmd(c,tx,"""
                    INSERT INTO bootstrap(campaign_id,attempt,lease,status) VALUES($id,$a,$l,'running')
                    ON CONFLICT(campaign_id) DO UPDATE SET attempt=excluded.attempt,lease=excluded.lease,status='running'
                    """,("$id",id),("$a",attempt),("$l",now+180)).ExecuteNonQuery();tx.Commit();
            }
            // Fresh scratch is never beneath the static root or the game data.
            // A failed/interrupted process cannot commit half a checkpoint.
            var dir=Path.Combine(statePath,"bootstrap-proof-"+attempt);
            Directory.CreateDirectory(dir);var ipc=Directory.CreateDirectory(Path.Combine(dir,"ipc")).FullName;
            var home=Directory.CreateDirectory(Path.Combine(dir,"home",".ja2","SavedGames")).FullName;
            var lines=drafts.Select(d=>$"{d.Slot} \"{d.Draft.Full}\" \"{d.Draft.Nick}\" {(d.Draft.Male?1:0)} {d.Draft.Portrait} {d.Draft.Voice} {string.Join(' ',d.Draft.Stats!)} {string.Join(' ',d.Draft.Answers!)}");
            await File.WriteAllLinesAsync(Path.Combine(ipc,"drafts"),lines,shutdown);
            var psi=new ProcessStartInfo(engine){WorkingDirectory=Path.GetDirectoryName(engine)!,UseShellExecute=false};
            foreach(var arg in new[]{"-gamedir",game,"-window","-nosound"})psi.ArgumentList.Add(arg);
            psi.Environment.Clear();
            psi.Environment["PATH"]="/usr/bin:/bin";
            psi.Environment["HOME"]=Path.Combine(dir,"home");
            psi.Environment["SC13_BOOTSTRAP_PROOF_DIR"]=ipc;
            if(initialEconomyEnabled)psi.Environment["SC13_M2_INITIAL_ECONOMY"]="1";
            if(creditEnabled)psi.Environment["SC13_BOOTSTRAP_MERC_STATE"]="1";
            psi.Environment.Remove("SC13_BOOTSTRAP_RELOAD");psi.Environment.Remove("SC13_M0_DIR");
            psi.Environment["SDL_VIDEODRIVER"]="dummy";psi.Environment["SDL_RENDER_DRIVER"]="software";psi.Environment["SDL_AUDIODRIVER"]="dummy";
            using(var p=Process.Start(psi)??throw new IOException())
            {
                using var timeout=CancellationTokenSource.CreateLinkedTokenSource(shutdown);timeout.CancelAfter(TimeSpan.FromSeconds(75));
                try{await p.WaitForExitAsync(timeout.Token);}catch{if(!p.HasExited)p.Kill(true);await p.WaitForExitAsync();throw;}
                if(p.ExitCode!=0)throw new IOException();
            }
            var result=Path.Combine(ipc,"result");var save=Path.Combine(home,"CoopInitial.sav");
            if(!File.Exists(result)||!File.Exists(save)||new FileInfo(result).Length>4096||new FileInfo(save).Length is <=0 or >16777216)throw new IOException();
            var output=await File.ReadAllLinesAsync(result,shutdown);
            if(output.Length!=6||!output[3].StartsWith("count=2 balance=",StringComparison.Ordinal))throw new IOException();
            List<ProfileAssignment> map=[];
            for(int i=0;i<2;i++)
            {
                var prefix=$"slot={drafts[i].Slot} profile=";
                if(!output[i+1].StartsWith(prefix,StringComparison.Ordinal)||!int.TryParse(output[i+1][prefix.Length..],NumberStyles.None,CultureInfo.InvariantCulture,out var profile)||
                   profile<0||profile>=200||!output[i+4].StartsWith($"{profile} {drafts[i].Draft.Nick} ",StringComparison.Ordinal))throw new IOException();
                map.Add(new(drafts[i].Slot,drafts[i].Account,profile));
            }
            if(map[0].Profile==map[1].Profile)throw new IOException();
            var bytes=await File.ReadAllBytesAsync(save,shutdown);var hash=Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
            using(var c=Open())using(var tx=c.BeginTransaction(deferred:false))
            {
                if(drafts.Any(d=>accounts.FindById(d.Account)?.Active!=true))throw new IOException();
                if(Cmd(c,tx,"UPDATE bootstrap SET status='checkpoint',hash=$h,checkpoint=$b,profile_map=$p WHERE campaign_id=$id AND attempt=$a AND status='running'",
                    ("$h",hash),("$b",bytes),("$p",JsonSerializer.Serialize(map,Json)),("$id",id),("$a",attempt)).ExecuteNonQuery()!=1)throw new IOException();
                CommitInitialEconomy(c,tx,id,ipc,output,map,hash);
                tx.Commit();
            }
            return Results.Json(new {status="checkpoint"});
        }
        catch(Exception) when(attempt!=null)
        {
            using var c=Open();Cmd(c,null,"UPDATE bootstrap SET status='failed' WHERE campaign_id=$id AND attempt=$a AND status='running'",("$id",id),("$a",attempt)).ExecuteNonQuery();
            return Results.StatusCode(503);
        }
        finally{bootstrapGate.Release();}
    }
}
