using System.Diagnostics;
using System.Globalization;
using System.Text;

// Experimental, member-only creation data. Export from the same authorized
// local game installation used by the bootstrap engine. Retain only validated
// in-memory blobs; never make the export directory a static file root.
sealed partial class CoopLobby
{
    readonly SemaphoreSlim schemaGate = new(1,1);
    IMPSchemaBundle? impSchema;
    sealed record IMPGender(int PortraitCount,int VoiceCount,string[][] Questions);
    sealed record IMPSchemaBundle(int Minimum,int Maximum,int ZeroBonus,int Budget,int Cost,IMPGender[] Genders,Dictionary<string,byte[]> Assets);

    IResult? CheckSchemaAccess(HttpContext http,string id)
    {
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        if(!ValidId(id))return Results.NotFound();
        using var c=Open();using var tx=c.BeginTransaction();
        var v=View(c,tx,id,a.Id);
        if(v is null)return Results.NotFound();
        return v.Locked?null:Results.Conflict();
    }
    void MapIMPSchema(WebApplication app,string engine,string game)
    {
        app.MapGet("/api/coop/campaigns/{id}/imp-schema",async (HttpContext http,string id)=>
        {
            if(CheckSchemaAccess(http,id) is { } denied)return denied;
            IMPSchemaBundle s;try{s=await LoadIMPSchema(engine,game,app.Lifetime.ApplicationStopping);}catch{return Results.StatusCode(503);}
            if(CheckSchemaAccess(http,id) is { } stale)return stale;
            http.Response.Headers.CacheControl="no-store";
            return Results.Json(new {s.Minimum,s.Maximum,s.ZeroBonus,s.Budget,s.Cost,s.Genders});
        });
        app.MapGet("/api/coop/campaigns/{id}/imp-asset/{gender:int}/{kind}/{index:int}",async(HttpContext http,string id,int gender,string kind,int index)=>
        {
            if(CheckSchemaAccess(http,id) is { } denied)return denied;
            if(gender is <0 or >1||index is <0 or >15||kind is not ("portrait" or "voice"))return Results.NotFound();
            IMPSchemaBundle s;try{s=await LoadIMPSchema(engine,game,app.Lifetime.ApplicationStopping);}catch{return Results.StatusCode(503);}
            if(CheckSchemaAccess(http,id) is { } stale)return stale;
            if(!s.Assets.TryGetValue($"{kind}-{gender}-{index}",out var blob))return Results.NotFound();
            http.Response.Headers.CacheControl="no-store";
            return Results.Bytes(blob,kind=="portrait"?"image/bmp":"audio/wav");
        });
    }
    async Task<IMPSchemaBundle> LoadIMPSchema(string engine,string game,CancellationToken shutdown)
    {
        await schemaGate.WaitAsync(shutdown);
        string? dir=null;
        try
        {
            if(impSchema is not null)return impSchema;
            dir=Directory.CreateDirectory(Path.Combine(statePath,"schema-proof-"+Guid.NewGuid().ToString("N"))).FullName;
            var ipc=Directory.CreateDirectory(Path.Combine(dir,"ipc")).FullName;
            var home=Directory.CreateDirectory(Path.Combine(dir,"home")).FullName;
            var psi=new ProcessStartInfo(engine){WorkingDirectory=Path.GetDirectoryName(engine)!,UseShellExecute=false};
            foreach(var arg in new[]{"-gamedir",game,"-window","-nosound"})psi.ArgumentList.Add(arg);
            psi.Environment.Clear();
            psi.Environment["PATH"]="/usr/bin:/bin";
            psi.Environment["HOME"]=home;
            psi.Environment["SC13_BOOTSTRAP_PROOF_DIR"]=ipc;
            psi.Environment["SC13_BOOTSTRAP_SCHEMA"]="1";
            psi.Environment["SDL_VIDEODRIVER"]="dummy";psi.Environment["SDL_RENDER_DRIVER"]="software";psi.Environment["SDL_AUDIODRIVER"]="dummy";
            using(var p=Process.Start(psi)??throw new IOException())
            {
                using var timeout=CancellationTokenSource.CreateLinkedTokenSource(shutdown);timeout.CancelAfter(TimeSpan.FromSeconds(75));
                try{await p.WaitForExitAsync(timeout.Token);}catch{if(!p.HasExited)p.Kill(true);await p.WaitForExitAsync();throw;}
                if(p.ExitCode!=0)throw new IOException();
            }
            if(!File.Exists(Path.Combine(ipc,"schema-ready")))throw new InvalidDataException();
            var path=Path.Combine(ipc,"schema");if(new FileInfo(path).Length is <=0 or >524288)throw new InvalidDataException();
            var lines=await File.ReadAllLinesAsync(path,shutdown);
            if(lines.Length!=35||lines[0]!="POLICY 35 85 15 40 3000")throw new InvalidDataException("Unsupported IMP rules.");
            var genders=new IMPGender[2];Dictionary<string,byte[]> assets=[];
            int[] counts=[7,5,5,6,5,6,5,5,5,5,6,9,5,5,5,5];
            var utf8=new UTF8Encoding(false,true);
            for(int g=0;g<2;g++)
            {
                var options=lines[1+17*g].Split(' ');
                if(options.Length!=4||options[0]!="OPTIONS"||Number(options[1])!=g)throw new InvalidDataException();
                int np=Number(options[2]),nv=Number(options[3]);
                if(np is <1 or >16||nv is <1 or >16)throw new InvalidDataException();
                var questions=new string[16][];
                for(int q=0;q<16;q++)
                {
                    var fields=lines[2+17*g+q].Split(' ');
                    if(fields.Length!=4+counts[q]||fields[0]!="QUESTION"||Number(fields[1])!=g||Number(fields[2])!=q||Number(fields[3])!=counts[q])throw new InvalidDataException();
                    questions[q]=fields.Skip(4).Select(x=>utf8.GetString(Convert.FromHexString(x))).ToArray();
                    if(questions[q].Any(x=>string.IsNullOrWhiteSpace(x)||x.Length>1024))throw new InvalidDataException();
                }
                genders[g]=new(np,nv,questions);
                for(int i=0;i<np;i++)
                {
                    var key=$"portrait-{g}-{i}";var blob=await ReadAsset(Path.Combine(ipc,key+".bmp"),262144,shutdown);
                    if(blob.Length<54||blob[0]!=66||blob[1]!=77)throw new InvalidDataException();
                    assets.Add(key,blob);
                }
                for(int i=0;i<nv;i++)
                {
                    var key=$"voice-{g}-{i}";var blob=await ReadAsset(Path.Combine(ipc,key+".wav"),2097152,shutdown);
                    if(blob.Length<44||!blob.AsSpan(0,4).SequenceEqual("RIFF"u8)||!blob.AsSpan(8,4).SequenceEqual("WAVE"u8)||blob[20]!=1||blob[21]!=0||blob[34]!=16||blob[35]!=0)throw new InvalidDataException();
                    assets.Add(key,blob);
                }
            }
            impSchema=new(35,85,15,590,3000,genders,assets);return impSchema;
        }
        finally
        {
            if(dir is not null)try{Directory.Delete(dir,true);}catch(IOException){}catch(UnauthorizedAccessException){}
            schemaGate.Release();
        }
    }
    static int Number(string s)=>int.Parse(s,NumberStyles.None,CultureInfo.InvariantCulture);
    static async Task<byte[]> ReadAsset(string path,int max,CancellationToken token)
    {
        var info=new FileInfo(path);if(!info.Exists||info.Length<=0||info.Length>max||info.LinkTarget is not null)throw new InvalidDataException();
        return await File.ReadAllBytesAsync(path,token);
    }
}
