using Microsoft.Data.Sqlite;
using System.Text;
using System.Text.Json;

// Campaign text channel. It is deliberately independent of the authoritative
// game clock/worker/checkpoint, and stays available while a player is absent.
sealed partial class CoopLobby
{
    bool communicationsEnabled;
    sealed record ChatInput(string? RequestId,string? Text);
    sealed record ChatEntry(long Seq,int Slot,string Name,long SentAt,string Text);
    void MapCommunications(WebApplication app)
    {
        communicationsEnabled=Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_COMMUNICATIONS_PROOF")=="1";
        if(!communicationsEnabled)return;
        using var c=Open();
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS coop_chat(
              campaign_id TEXT NOT NULL, seq INTEGER NOT NULL,
              author TEXT NOT NULL, request_id TEXT NOT NULL,
              sent_at INTEGER NOT NULL, text TEXT NOT NULL,
              PRIMARY KEY(campaign_id,seq), UNIQUE(campaign_id,author,request_id),
              FOREIGN KEY(campaign_id,author) REFERENCES participant(campaign_id,account));
            CREATE INDEX IF NOT EXISTS coop_chat_rate ON coop_chat(campaign_id,author,sent_at);
            """).ExecuteNonQuery();
        app.MapGet("/coop/communications.mjs",(HttpContext http)=>
            Browser(http,false) is null?Results.Unauthorized():Results.Content(Resource("coop-communications.mjs"),"text/javascript; charset=utf-8"));
        app.MapGet("/api/coop/campaigns/{id}/communications",ChatRead);
        app.MapPost("/api/coop/campaigns/{id}/communications",ChatSend);
    }
    static bool ChatMember(SqliteConnection c,SqliteTransaction tx,string id,string account)=>
        Cmd(c,tx,"SELECT 1 FROM participant p JOIN campaign g ON g.id=p.campaign_id WHERE p.campaign_id=$id AND p.account=$a AND p.status='ready' AND g.locked=1",("$id",id),("$a",account)).ExecuteScalar()!=null;
    static ChatEntry ChatRow(SqliteDataReader r)=>new(r.GetInt64(0),r.GetInt32(1),r.GetString(2),r.GetInt64(3),r.GetString(4));
    IResult ChatRead(HttpContext http,string id,long? after)
    {
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        if(!ValidId(id)||after is <0)return Results.BadRequest();
        using var c=Open();using var tx=c.BeginTransaction();
        if(!ChatMember(c,tx,id,a.Id))return Results.NotFound();
        List<ChatEntry> rows=[];
        using(var q=Cmd(c,tx,after is null?
            "SELECT m.seq,p.slot,p.name,m.sent_at,m.text FROM coop_chat m JOIN participant p ON p.campaign_id=m.campaign_id AND p.account=m.author WHERE m.campaign_id=$id ORDER BY m.seq DESC LIMIT 100":
            "SELECT m.seq,p.slot,p.name,m.sent_at,m.text FROM coop_chat m JOIN participant p ON p.campaign_id=m.campaign_id AND p.account=m.author WHERE m.campaign_id=$id AND m.seq>$after ORDER BY m.seq LIMIT 100",
            ("$id",id),("$after",after??0)))
        using(var r=q.ExecuteReader())while(r.Read())rows.Add(ChatRow(r));
        if(after is null)rows.Reverse();
        http.Response.Headers.CacheControl="no-store";
        return Results.Json(new{messages=rows,more=after!=null&&rows.Count==100});
    }
    async Task<IResult> ChatSend(HttpContext http,string id)
    {
        if(!WriteAllowed(http))return Results.StatusCode(403);
        if(!ValidId(id)||!http.Request.HasJsonContentType()||http.Request.ContentLength>4096)return Results.BadRequest();
        var bytes=new byte[4097];var n=await http.Request.Body.ReadAtLeastAsync(bytes,bytes.Length,false,http.RequestAborted);
        if(n>4096)return Results.BadRequest();
        ChatInput? input;
        try{input=JsonSerializer.Deserialize<ChatInput>(bytes.AsSpan(0,n),Json);}catch(JsonException){return Results.BadRequest();}
        if(input is null||!ValidId(input.RequestId)||input.RequestId!=input.RequestId!.ToLowerInvariant()||
           input.Text is not {Length:>0 and <=500} msg||msg.Trim()!=msg||msg.Any(ch=>char.IsControl(ch)&&ch!='\n')||
           Encoding.UTF8.GetByteCount(msg)>2000)return Results.BadRequest();
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        if(!ChatMember(c,tx,id,a.Id))return Results.NotFound();
        using(var q=Cmd(c,tx,"SELECT seq,text FROM coop_chat WHERE campaign_id=$id AND author=$a AND request_id=$r",
              ("$id",id),("$a",a.Id),("$r",input.RequestId)))
        using(var r=q.ExecuteReader())if(r.Read()){
            if(r.GetString(1)!=msg)return Results.Conflict();
            return Results.Json(new{seq=r.GetInt64(0)});
        }
        var now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var rate=Convert.ToInt64(Cmd(c,tx,"SELECT count(*) FROM coop_chat WHERE campaign_id=$id AND author=$a AND sent_at>=$t",
            ("$id",id),("$a",a.Id),("$t",now-10000)).ExecuteScalar());
        if(rate>=8){http.Response.Headers.RetryAfter="10";return Results.StatusCode(429);}
        var seq=Convert.ToInt64(Cmd(c,tx,"SELECT coalesce(max(seq),0)+1 FROM coop_chat WHERE campaign_id=$id",("$id",id)).ExecuteScalar());
        // Proof storage cap is explicit; never silently discard chat or a deduplication key.
        if(seq>50000)return Results.StatusCode(507);
        Cmd(c,tx,"INSERT INTO coop_chat VALUES($id,$seq,$a,$r,$t,$m)",("$id",id),("$seq",seq),("$a",a.Id),("$r",input.RequestId),("$t",now),("$m",msg)).ExecuteNonQuery();
        tx.Commit();return Results.Json(new{seq});
    }
}
