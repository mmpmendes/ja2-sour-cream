using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

// Immutable campaign-only revisions. A load restores the original native
// checkpoint AND the matching campaign-owned ledger rows in a single
// transaction. Accounts, membership, chat, other campaigns and solo saves
// are deliberately outside the snapshot. All fixed members vote, including
// observers whose status could change on rollback. Generation never decreases.
sealed partial class CoopLobby
{
    bool manualSavesEnabled;
    string manualEngineHash="";
    const int ManualSaveFormat=4, ManualSaveLimit=32;
    const long ManualCampaignQuota=256L*1024*1024, ManualTotalQuota=1024L*1024*1024;
    // FK parents before children; delete in reverse. Immutable lobby/IMP
    // bootstrap records remain in place. Fail closed on new mutable tables.
    static readonly string[] ManualTables=[
        "coop_wallet","coop_wallet_account","coop_wallet_event","coop_wallet_share","coop_wallet_transfer",
        "coop_recruit","coop_contract_offer","coop_contract_intent","coop_hire_intent",
        "coop_credit_account","coop_credit_owner","coop_credit_intent",
        "coop_common_proposal","coop_common_voter","coop_common_intent","coop_vehicle_reservation","coop_vehicle_intent",
        "coop_lifecycle_death","coop_departure","coop_observer","coop_arrival","coop_group_move",
        "coop_item_offer","coop_item_intent","coop_squad_intent","coop_sector_visit",
        "session_command","coop_combat_action","coop_auto_result","coop_aid_effect",
        "coop_npc_action","coop_npc_story","coop_rpc_owner","coop_exit_grid","coop_round_state","coop_narrative"];
    static readonly string[] ManualExcluded=[
        "coop_initial_economy","coop_initial_account","coop_initial_finance_receipt","coop_chat",
        "coop_manual_save","coop_manual_ballot","coop_manual_vote"];
    sealed record SavedRows(string Table,string[] Columns,JsonElement[][] Rows);
    sealed record SavedState(int Format,string Campaign,string Bootstrap,string ProfileMap,string Engine,string Dataset,
        long Epoch,long Generation,uint World,string Hash,SavedRows[] Tables);
    sealed record SaveBytes(SavedState State,byte[] Payload,byte[] Checkpoint);
    sealed record ManualRequest(string? Action,string? RequestId,long Epoch,long Generation,string? Name,string? SaveId,string? BallotId,bool? Approve);
    sealed record ManualReply(string Result,long Generation,string? Id=null);
    sealed record ManualBallot(string Id,string SaveId,long Epoch,long Generation,string Status,long? ResultGeneration,string Author);
    static bool ManualId(string? value)=>ValidId(value)&&value==value!.ToLowerInvariant();
    static string Digest(byte[] bytes)=>Convert.ToHexStringLower(SHA256.HashData(bytes));
    static string Q(string identifier)=>"\""+identifier.Replace("\"","\"\"")+"\"";

    void MapManualSaves(WebApplication app,SqliteConnection c,string engine)
    {
        if(Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_MANUAL_SAVES")!="1")return;
        if(!liveEconomyEnabled||!recruitEnabled||!creditEnabled||!commonEnabled||!lifecycleEnabled||!groupsEnabled||
           !moveEnabled||!tradeEnabled||!squadEnabled||!sectorEntryEnabled||!initiativeEnabled||!combatActionsEnabled||
           !aidEnabled||!npcStoryEnabled||!autoResolveEnabled||!undergroundEnabled||!clockEnabled||!encounterEnabled)
           throw new InvalidDataException("Manual saves require the integrated campaign schema.");
        using(var f=File.OpenRead(engine))manualEngineHash=Convert.ToHexStringLower(SHA256.HashData(f));
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS coop_manual_save(
              campaign_id TEXT NOT NULL REFERENCES campaign(id),save_id TEXT NOT NULL,author TEXT NOT NULL,
              name TEXT NOT NULL,kind TEXT NOT NULL,epoch INTEGER NOT NULL,generation INTEGER NOT NULL,
              world INTEGER NOT NULL,checkpoint_hash TEXT NOT NULL,payload_hash TEXT NOT NULL,
              engine TEXT NOT NULL,dataset TEXT NOT NULL,created INTEGER NOT NULL,payload BLOB NOT NULL,checkpoint BLOB NOT NULL,
              PRIMARY KEY(campaign_id,save_id),FOREIGN KEY(campaign_id,author) REFERENCES participant(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_manual_ballot(
              campaign_id TEXT NOT NULL,ballot_id TEXT NOT NULL,save_id TEXT NOT NULL,author TEXT NOT NULL,
              epoch INTEGER NOT NULL,generation INTEGER NOT NULL,status TEXT NOT NULL,result_generation INTEGER,
              PRIMARY KEY(campaign_id,ballot_id),
              FOREIGN KEY(campaign_id,save_id) REFERENCES coop_manual_save(campaign_id,save_id),
              FOREIGN KEY(campaign_id,author) REFERENCES participant(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_manual_vote(
              campaign_id TEXT NOT NULL,ballot_id TEXT NOT NULL,account TEXT NOT NULL,vote INTEGER NOT NULL CHECK(vote IN (0,1)),
              PRIMARY KEY(campaign_id,ballot_id,account),
              FOREIGN KEY(campaign_id,ballot_id) REFERENCES coop_manual_ballot(campaign_id,ballot_id),
              FOREIGN KEY(campaign_id,account) REFERENCES participant(campaign_id,account));
            """).ExecuteNonQuery();
        ManualSchema(c,null);
        manualSavesEnabled=true;
        app.MapGet("/api/coop/campaigns/{id}/manual-saves",ManualRead);
        app.MapPost("/api/coop/campaigns/{id}/manual-saves",ManualWrite);
    }
    static string[][] ManualSchema(SqliteConnection c,SqliteTransaction? tx)
    {
        var existing=new HashSet<string>();
        using(var q=Cmd(c,tx,"SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'coop\\_%' ESCAPE '\\' OR name='session_command')"))
        using(var r=q.ExecuteReader())while(r.Read())existing.Add(r.GetString(0));
        if(!ManualTables.All(existing.Contains)||existing.Except(ManualTables).Except(ManualExcluded).Any())
            throw new InvalidDataException("Unclassified campaign save table.");
        return ManualTables.Select(t=>{
            using var q=Cmd(c,tx,"PRAGMA table_info("+Q(t)+")");using var r=q.ExecuteReader();List<string> columns=[];
            while(r.Read())columns.Add(r.GetString(1));
            if(columns.Count==0||columns[0]!="campaign_id")throw new InvalidDataException("Campaign save schema.");
            return columns.ToArray();
        }).ToArray();
    }
    (string Hash,string Profiles) ManualIdentity(SqliteConnection c,SqliteTransaction tx,string id)
    {
        using var q=Cmd(c,tx,"SELECT hash,profile_map FROM bootstrap WHERE campaign_id=$id AND status='checkpoint'",("$id",id));
        using var r=q.ExecuteReader();if(!r.Read())throw new InvalidDataException("Manual save requires bootstrap.");
        return (r.GetString(0),Digest(System.Text.Encoding.UTF8.GetBytes(r.GetString(1))));
    }
    static (long Epoch,long Generation,uint? World,string Hash,byte[] Bytes) ManualRuntime(SqliteConnection c,SqliteTransaction tx,string id)
    {
        using var q=Cmd(c,tx,"SELECT epoch,generation,world,hash,checkpoint,dirty FROM session_runtime WHERE campaign_id=$id",("$id",id));
        using var r=q.ExecuteReader();
        if(!r.Read()||r.GetInt64(5)!=0)throw new InvalidDataException("Manual save requires a committed checkpoint.");
        var bytes=(byte[])r[4];var hash=r.GetString(3);
        if(bytes.Length is <=0 or >16777216||Digest(bytes)!=hash)throw new InvalidDataException("Manual checkpoint integrity.");
        return (r.GetInt64(0),r.GetInt64(1),r.IsDBNull(2)?null:checked((uint)r.GetInt64(2)),hash,bytes);
    }
    void ValidateManualLedgers(SqliteConnection c,SqliteTransaction tx,string id,long generation,string hash,ProfileAssignment[] profiles)
    {
        var wallet=ReadWallet(c,tx,id);CheckWalletCheckpoint(wallet,generation,hash);
        var wallets=ReadWalletAccounts(c,tx,id,wallet);
        if(!wallets.Select(x=>(x.Slot,x.Account)).SequenceEqual(profiles.OrderBy(x=>x.Slot).Select(x=>(x.Slot,x.Account))))
            throw new InvalidDataException("Manual save group mismatch.");
        var recruits=ReadRecruits(c,tx,id);
        if(recruits.Any(x=>!profiles.Any(p=>p.Slot==x.Slot&&p.Account==x.Account)||profiles.Any(p=>p.Profile==x.Profile)))
            throw new InvalidDataException("Manual save ownership mismatch.");
        var rpc=ReadRpcOwners(c,tx,id);if(rpc.Any(x=>!profiles.Any(p=>p.Slot==x.Slot&&p.Account==x.Account)||profiles.Any(p=>p.Profile==x.Profile)||recruits.Any(p=>p.Profile==x.Profile)))throw new InvalidDataException("Manual save RPC owner mismatch.");
        CreditStart(c,tx,id,hash,profiles,recruits);ReadTurnStart(c,tx,id,hash);
    }
    SaveBytes CaptureManual(SqliteConnection c,SqliteTransaction tx,string id,long epoch,long generation,uint world,ProfileAssignment[] profiles)
    {
        if(!datasetValid())throw new InvalidDataException("Dataset changed.");
        var state=ManualRuntime(c,tx,id);
        if(state.Epoch!=epoch||state.Generation!=generation||(state.World is uint committed?committed!=world:generation!=0))throw new InvalidDataException("Stale save checkpoint.");
        ValidateManualLedgers(c,tx,id,generation,state.Hash,profiles);
        var identity=ManualIdentity(c,tx,id);var schema=ManualSchema(c,tx);List<SavedRows> result=[];int count=0;
        for(int i=0;i<ManualTables.Length;i++){
            string table=ManualTables[i];var cols=schema[i];List<JsonElement[]> rows=[];
            using var q=Cmd(c,tx,"SELECT "+string.Join(",",cols.Select(Q))+" FROM "+Q(table)+" WHERE campaign_id=$id",("$id",id));
            using var r=q.ExecuteReader();
            while(r.Read()){
                if(++count>100000)throw new InvalidDataException("Manual save row limit.");
                var row=new JsonElement[cols.Length];
                for(int j=0;j<row.Length;j++){
                    var value=r.GetValue(j);
                    if(value is DBNull)row[j]=JsonSerializer.SerializeToElement<object?>(null,Json);
                    else if(value is string text)row[j]=JsonSerializer.SerializeToElement(text,Json);
                    else if(value is long number)row[j]=JsonSerializer.SerializeToElement(number,Json);
                    else throw new InvalidDataException("Unknown campaign snapshot value.");
                }
                rows.Add(row);
            }
            result.Add(new(table,cols,rows.ToArray()));
        }
        var snapshot=new SavedState(ManualSaveFormat,id,identity.Hash,identity.Profiles,manualEngineHash,datasetVersion,epoch,generation,world,state.Hash,result.ToArray());
        var payload=JsonSerializer.SerializeToUtf8Bytes(snapshot,Json);
        if(payload.Length is <=0 or >33554432)throw new InvalidDataException("Manual save payload limit.");
        return new(snapshot,payload,state.Bytes);
    }
    bool SaveQuota(SqliteConnection c,SqliteTransaction tx,string id,SaveBytes save)
    {
        long bytes=save.Payload.Length+(long)save.Checkpoint.Length;
        using var q=Cmd(c,tx,"SELECT count(*),coalesce(sum(length(payload)+length(checkpoint)),0) FROM coop_manual_save WHERE campaign_id=$id",("$id",id));
        using var r=q.ExecuteReader();r.Read();long n=r.GetInt64(0),total=r.GetInt64(1);r.Close();
        long all=(long)Cmd(c,tx,"SELECT coalesce(sum(length(payload)+length(checkpoint)),0) FROM coop_manual_save").ExecuteScalar()!;
        return n<ManualSaveLimit&&total+bytes<=ManualCampaignQuota&&all+bytes<=ManualTotalQuota;
    }
    void InsertManual(SqliteConnection c,SqliteTransaction tx,string id,string key,string account,string name,string kind,SaveBytes save)
    {
        var s=save.State;
        Cmd(c,tx,"INSERT INTO coop_manual_save VALUES($id,$key,$a,$n,$kind,$e,$g,$w,$h,$ph,$engine,$dataset,$time,$payload,$checkpoint)",
            ("$id",id),("$key",key),("$a",account),("$n",name),("$kind",kind),("$e",s.Epoch),("$g",s.Generation),("$w",(long)s.World),("$h",s.Hash),("$ph",Digest(save.Payload)),
            ("$engine",s.Engine),("$dataset",s.Dataset),("$time",DateTimeOffset.UtcNow.ToUnixTimeSeconds()),("$payload",save.Payload),("$checkpoint",save.Checkpoint)).ExecuteNonQuery();
    }
    SaveBytes ReadManual(SqliteConnection c,SqliteTransaction tx,string id,string saveId)
    {
        using var q=Cmd(c,tx,"SELECT epoch,generation,world,checkpoint_hash,payload_hash,engine,dataset,payload,checkpoint FROM coop_manual_save WHERE campaign_id=$id AND save_id=$s",("$id",id),("$s",saveId));
        using var r=q.ExecuteReader();if(!r.Read())throw new InvalidDataException("Unknown manual save.");
        var bytes=(byte[])r[7];var checkpoint=(byte[])r[8];
        if(bytes.Length is <=0 or >33554432||checkpoint.Length is <=0 or >16777216||Digest(bytes)!=r.GetString(4)||Digest(checkpoint)!=r.GetString(3))
            throw new InvalidDataException("Manual save integrity.");
        var state=JsonSerializer.Deserialize<SavedState>(bytes,Json)??throw new InvalidDataException();
        if(state.Format!=ManualSaveFormat||state.Campaign!=id||state.Epoch!=r.GetInt64(0)||state.Generation!=r.GetInt64(1)||state.World!=r.GetInt64(2)||
           state.Hash!=r.GetString(3)||state.Engine!=r.GetString(5)||state.Dataset!=r.GetString(6)||
           state.Engine!=manualEngineHash||state.Dataset!=datasetVersion||!datasetValid())throw new InvalidDataException("Incompatible manual save.");
        r.Close();var identity=ManualIdentity(c,tx,id);
        if(state.Bootstrap!=identity.Hash||state.ProfileMap!=identity.Profiles)throw new InvalidDataException("Manual save identity mismatch.");
        return new(state,bytes,checkpoint);
    }
    void RestoreManual(SqliteConnection c,SqliteTransaction tx,string id,long epoch,long generation,SaveBytes save,ProfileAssignment[] profiles)
    {
        var schema=ManualSchema(c,tx);var s=save.State;
        if(s.Tables.Length!=ManualTables.Length||s.Generation>generation)throw new InvalidDataException();
        for(int i=0;i<ManualTables.Length;i++)
            if(s.Tables[i].Table!=ManualTables[i]||!s.Tables[i].Columns.SequenceEqual(schema[i]))throw new InvalidDataException("Manual save schema mismatch.");
        for(int i=ManualTables.Length-1;i>=0;i--)
            Cmd(c,tx,"DELETE FROM "+Q(ManualTables[i])+" WHERE campaign_id=$id",("$id",id)).ExecuteNonQuery();
        for(int i=0;i<ManualTables.Length;i++){
            var table=s.Tables[i];var cols=schema[i];var names=Enumerable.Range(0,cols.Length).Select(n=>"$v"+n).ToArray();
            foreach(var row in table.Rows){
                if(row.Length!=cols.Length||row[0].ValueKind!=JsonValueKind.String||row[0].GetString()!=id)throw new InvalidDataException("Cross-campaign save row.");
                var values=row.Select((v,n)=>(names[n],v.ValueKind switch{
                    JsonValueKind.Null=>(object)DBNull.Value,JsonValueKind.String=>v.GetString()!,
                    JsonValueKind.Number=>v.GetInt64(),_=>throw new InvalidDataException("Invalid snapshot cell.")})).ToArray();
                Cmd(c,tx,"INSERT INTO "+Q(table.Table)+"("+string.Join(",",cols.Select(Q))+") VALUES("+string.Join(",",names)+")",values).ExecuteNonQuery();
            }
        }
        long next=checked(generation+1);
        // No old consent is silently reactivated by a load.
        Cmd(c,tx,"UPDATE coop_common_proposal SET status='abandoned',generation=$g WHERE campaign_id=$id AND status IN ('pending','executing')",("$id",id),("$g",next)).ExecuteNonQuery();
        Cmd(c,tx,"UPDATE coop_contract_offer SET status='stale' WHERE campaign_id=$id AND status='pending'",("$id",id)).ExecuteNonQuery();
        Cmd(c,tx,"UPDATE coop_item_offer SET status='cancelled' WHERE campaign_id=$id AND status IN ('pending','executing')",("$id",id)).ExecuteNonQuery();
        Cmd(c,tx,"UPDATE session_command SET result='abandoned' WHERE campaign_id=$id AND result IN ('pending','ready')",("$id",id)).ExecuteNonQuery();
        if(Cmd(c,tx,"UPDATE coop_wallet SET generation=$g WHERE campaign_id=$id AND generation=$source AND hash=$h",("$g",next),("$id",id),("$source",s.Generation),("$h",s.Hash)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        if(Cmd(c,tx,"UPDATE session_runtime SET generation=$g,world=$w,hash=$h,checkpoint=$bytes,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$old AND dirty=0",
            ("$g",next),("$w",(long)s.World),("$h",s.Hash),("$bytes",save.Checkpoint),("$id",id),("$e",epoch),("$old",generation)).ExecuteNonQuery()!=1)throw new InvalidDataException("Stale restore.");
        ValidateManualLedgers(c,tx,id,next,s.Hash,profiles);
    }
    static ManualBallot? Ballot(SqliteConnection c,SqliteTransaction tx,string id,string ballot)
    {
        using var q=Cmd(c,tx,"SELECT save_id,epoch,generation,status,result_generation,author FROM coop_manual_ballot WHERE campaign_id=$id AND ballot_id=$b",("$id",id),("$b",ballot));
        using var r=q.ExecuteReader();if(!r.Read())return null;
        return new(ballot,r.GetString(0),r.GetInt64(1),r.GetInt64(2),r.GetString(3),r.IsDBNull(4)?null:r.GetInt64(4),r.GetString(5));
    }
    IResult ManualRead(HttpContext http,string id)
    {
        var a=Browser(http,true);if(a==null)return Results.StatusCode(403);
        if(!ValidId(id)||SessionProfiles(id,a.Id) is not {} profiles)return Results.NotFound();
        using var c=Open();using var tx=c.BeginTransaction();
        long epoch=0,generation=0;bool dirty=true;
        using(var q=Cmd(c,tx,"SELECT epoch,generation,dirty FROM session_runtime WHERE campaign_id=$id",("$id",id)))
        using(var r=q.ExecuteReader())if(r.Read()){epoch=r.GetInt64(0);generation=r.GetInt64(1);dirty=r.GetInt64(2)!=0;}
        List<object> saves=[];
        using(var q=Cmd(c,tx,"SELECT save_id,name,kind,generation,world,created,engine,dataset FROM coop_manual_save WHERE campaign_id=$id ORDER BY created DESC,generation DESC,save_id",("$id",id)))
        using(var r=q.ExecuteReader())while(r.Read())saves.Add(new {id=r.GetString(0),name=r.GetString(1),kind=r.GetString(2),generation=r.GetInt64(3),world=r.GetInt64(4),created=r.GetInt64(5),compatible=r.GetString(6)==manualEngineHash&&r.GetString(7)==datasetVersion&&datasetValid()});
        List<string> ids=[];
        using(var q=Cmd(c,tx,"SELECT ballot_id FROM coop_manual_ballot WHERE campaign_id=$id ORDER BY generation DESC,rowid DESC LIMIT 20",("$id",id)))
        using(var r=q.ExecuteReader())while(r.Read())ids.Add(r.GetString(0));
        List<object> ballots=[];
        foreach(var b in ids.Select(x=>Ballot(c,tx,id,x)!)){
            var votes=new Dictionary<string,bool>();
            using(var q=Cmd(c,tx,"SELECT account,vote FROM coop_manual_vote WHERE campaign_id=$id AND ballot_id=$b",("$id",id),("$b",b.Id)))
            using(var r=q.ExecuteReader())while(r.Read())votes.Add(r.GetString(0),r.GetInt64(1)==1);
            ballots.Add(new {b.Id,b.SaveId,b.Generation,status=b.Status=="pending"&&(b.Epoch!=epoch||b.Generation!=generation)?"stale":b.Status,b.ResultGeneration,
                author=profiles.Single(p=>p.Account==b.Author).Slot,voters=profiles.Select(p=>new{p.Slot,isYou=p.Account==a.Id,vote=votes.TryGetValue(p.Account,out bool v)?(bool?)v:null})});
        }
        tx.Commit();return Results.Json(new{epoch,generation,dirty,saves,ballots});
    }
    async Task<IResult> ManualWrite(HttpContext http,string id)
    {
        if(!WriteAllowed(http))return Results.StatusCode(403);
        if(!ValidId(id))return Results.NotFound();
        if(!http.Request.HasJsonContentType()||http.Request.ContentLength>1024)return Results.BadRequest();
        var buffer=new byte[1025];int n=await http.Request.Body.ReadAtLeastAsync(buffer,buffer.Length,false,http.RequestAborted);
        if(n>1024)return Results.BadRequest();
        ManualRequest? r;try{r=JsonSerializer.Deserialize<ManualRequest>(buffer.AsSpan(0,n),Json);}catch(JsonException){return Results.BadRequest();}
        if(r==null||!ManualId(r.RequestId)||r.Epoch<=0||r.Generation<0||
           !(r.Action switch{
             "save"=>ValidName(r.Name)&&r.SaveId==null&&r.BallotId==null&&r.Approve==null,
             "propose"=>r.Name==null&&ManualId(r.SaveId)&&r.BallotId==null&&r.Approve==null,
             "vote"=>r.Name==null&&r.SaveId==null&&ManualId(r.BallotId)&&r.Approve!=null,_=>false}))return Results.BadRequest();
        var a=Browser(http,true);if(a==null)return Results.StatusCode(403);
        if(SessionProfiles(id,a.Id)==null)return Results.NotFound();
        var worker=sessionSupervisor!.FindExisting(id);
        if(worker==null)return Results.Conflict();
        var result=worker.SubmitManual(http,a.Id,r);
        return Results.Json(result);
    }
    ManualReply DoManual(SqliteConnection c,SqliteTransaction tx,string id,string account,ManualRequest r,long epoch,long generation,uint world,ProfileAssignment[] profiles)
    {
        var key=r.RequestId!;
        if(!datasetValid())return new("incompatible",generation);
        if(r.Action=="save"){
            using(var q=Cmd(c,tx,"SELECT author,name,epoch,generation FROM coop_manual_save WHERE campaign_id=$id AND save_id=$s",("$id",id),("$s",key)))
            using(var row=q.ExecuteReader())if(row.Read())return row.GetString(0)==account&&row.GetString(1)==r.Name&&row.GetInt64(2)==epoch&&row.GetInt64(3)==generation?new("saved",generation,key):new("conflict",generation);
            var save=CaptureManual(c,tx,id,epoch,generation,world,profiles);
            if(!SaveQuota(c,tx,id,save))return new("limit",generation);
            InsertManual(c,tx,id,key,account,r.Name!,"manual",save);return new("saved",generation,key);
        }
        if(r.Action=="propose"){
            var old=Ballot(c,tx,id,key);if(old!=null)return old.Author==account&&old.SaveId==r.SaveId&&old.Epoch==epoch&&old.Generation==generation?new(old.Status,generation,key):new("conflict",generation);
            if(Cmd(c,tx,"SELECT 1 FROM coop_manual_save WHERE campaign_id=$id AND save_id=$s AND engine=$e AND dataset=$d",("$id",id),("$s",r.SaveId!),("$e",manualEngineHash),("$d",datasetVersion)).ExecuteScalar()==null)return new("unavailable",generation);
            Cmd(c,tx,"UPDATE coop_manual_ballot SET status='stale' WHERE campaign_id=$id AND status='pending' AND (epoch<>$e OR generation<>$g)",("$id",id),("$e",epoch),("$g",generation)).ExecuteNonQuery();
            if(Cmd(c,tx,"SELECT 1 FROM coop_manual_ballot WHERE campaign_id=$id AND status='pending'",("$id",id)).ExecuteScalar()!=null)return new("busy",generation);
            if((long)Cmd(c,tx,"SELECT count(*) FROM coop_manual_ballot WHERE campaign_id=$id",("$id",id)).ExecuteScalar()!>=1024)return new("limit",generation);
            Cmd(c,tx,"INSERT INTO coop_manual_ballot VALUES($id,$b,$s,$a,$e,$g,'pending',NULL)",("$id",id),("$b",key),("$s",r.SaveId!),("$a",account),("$e",epoch),("$g",generation)).ExecuteNonQuery();
            return new("pending",generation,key);
        }
        var ballot=Ballot(c,tx,id,r.BallotId!);
        if(ballot==null||ballot.Epoch!=epoch||ballot.Generation!=generation)return new("stale",generation);
        if(ballot.Status!="pending")return new(ballot.Status,ballot.ResultGeneration??generation,ballot.Id);
        var prior=Cmd(c,tx,"SELECT vote FROM coop_manual_vote WHERE campaign_id=$id AND ballot_id=$b AND account=$a",("$id",id),("$b",ballot.Id),("$a",account)).ExecuteScalar();
        int vote=r.Approve==true?1:0;
        if(prior!=null&&(long)prior!=vote)return new("conflict",generation);
        if(prior==null)Cmd(c,tx,"INSERT INTO coop_manual_vote VALUES($id,$b,$a,$v)",("$id",id),("$b",ballot.Id),("$a",account),("$v",vote)).ExecuteNonQuery();
        if(vote==0){
            Cmd(c,tx,"UPDATE coop_manual_ballot SET status='rejected' WHERE campaign_id=$id AND ballot_id=$b",("$id",id),("$b",ballot.Id)).ExecuteNonQuery();
            return new("rejected",generation,ballot.Id);
        }
        if((long)Cmd(c,tx,"SELECT count(*) FROM coop_manual_vote WHERE campaign_id=$id AND ballot_id=$b AND vote=1",("$id",id),("$b",ballot.Id)).ExecuteScalar()! != profiles.Length)
            return new("pending",generation,ballot.Id);
        var target=ReadManual(c,tx,id,ballot.SaveId);
        var archive=CaptureManual(c,tx,id,epoch,generation,world,profiles);
        if(!SaveQuota(c,tx,id,archive))return new("limit",generation); // caller rolls back final vote
        InsertManual(c,tx,id,Guid.NewGuid().ToString("N"),account,"Antes do restauro "+generation,"archive",archive);
        RestoreManual(c,tx,id,epoch,generation,target,profiles);
        long next=checked(generation+1);
        Cmd(c,tx,"UPDATE coop_manual_ballot SET status='applied',result_generation=$g WHERE campaign_id=$id AND ballot_id=$b AND status='pending'",("$id",id),("$b",ballot.Id),("$g",next)).ExecuteNonQuery();
        return new("applied",next,ballot.Id);
    }
    sealed partial class SessionWorker
    {
        bool restoring;
        bool SafeManualPoint=>owner.manualSavesEnabled&&!restoring&&!failed&&!finished&&!dirty&&!granted&&state.Paused&&state.Phase=="paused"&&state.Save==lastSave&&
            pendingDue==null&&pendingCommand==null&&pendingNpcChoice==null&&pendingHire==null&&pendingContract==null&&pendingCommon==null&&
            pendingCredit==null&&pendingMove==null&&pendingTrade==null&&pendingSquad==null&&pendingSector==null;
        bool ManualVotersPresent=>profiles.All(p=>present.ContainsKey(p.Account));
        public ManualReply SubmitManual(HttpContext http,string account,ManualRequest r)
        {
            lock(gate){
                Prune();
                if(owner.Browser(http,true)?.Id!=account||!present.ContainsKey(account)||!profiles.Any(p=>p.Account==account))return new("forbidden",generation);
                if(r.Epoch!=epoch||r.Generation!=generation)return new("stale",generation);
                if(r.Action=="save"&&!IsActive(account))return new("forbidden",generation);
                // All fixed participants must be present for a rollback vote;
                // normal play still ignores disconnected observers.
                if(r.Action=="save"?!AllActivePresent:profiles.Any(p=>!present.ContainsKey(p.Account)))return new("absent",generation);
                if(!SafeManualPoint)return new("busy",generation);
                using var c=owner.Open();using var tx=c.BeginTransaction(deferred:false);
                try{
                    var result=owner.DoManual(c,tx,id,account,r,epoch,generation,state.World,profiles);
                    if(result.Result=="limit"||result.Result=="conflict"){tx.Rollback();return result;}
                    tx.Commit();
                    if(r.Action=="vote"&&result.Result=="applied"){restoring=true;failed=true;granted=false;foreach(var a in speeds.Keys.ToArray())speeds[a]=0;}
                    return result;
                }catch(InvalidDataException){return new("incompatible",generation);}
            }
        }
    }
}
