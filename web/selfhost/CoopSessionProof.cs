using System.Diagnostics;
using System.Globalization;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;

// M1b.4b opt-in presence and persistent native checkpoint supervisor. Not a
// gameplay command protocol. The one live engine owns the clock and saves.
sealed partial class CoopLobby
{
    SessionSupervisor? sessionSupervisor;
    bool clockEnabled,multiEnabled,doorViewEnabled,roomViewEnabled,groundViewEnabled,containerViewEnabled,motionEnabled,sectorEnabled;
    sealed record SessionMessage(string? Account,string? Op,bool? Run,CommandRequest? Command,TransferRequest? Transfer,HireRequest? Hire,ContractRequest? Contract,CommonRequest? Common,CreditRequest? Credit,MoveRequest? Move,int? ClockSpeed,TradeRequest? Trade,SquadRequest? Squad,SectorRequest? Sector,NpcChoiceRequest? NpcChoice=null,PlacementChoiceRequest? PlacementChoice=null);
    sealed record InitialSession(long Epoch,long Generation,byte[] Checkpoint,ProfileAssignment[] Profiles,bool Recovered,int? EconomyBalance,OwnedRecruit[] Recruits,CreditState? Credit,string? Turns,RpcOwner[] Rpcs);
    sealed record NativeState(string Phase,long Seq,uint World,long Save,bool Paused,int Compression=0,int HoldReason=0,int Scene=0,int StrategicNotice=0);
    sealed record OwnProjection(bool Present,int Life,int MaxLife,int Agility,int Assignment);

    void MapSessionProof(WebApplication app,string engine,string game)
    {
        if(!OperatingSystem.IsLinux())throw new InvalidDataException("Session proof requires Linux.");
        using var c=Open();
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS session_runtime(
              campaign_id TEXT PRIMARY KEY REFERENCES campaign(id),
              epoch INTEGER NOT NULL, generation INTEGER NOT NULL,
              world INTEGER, hash TEXT NOT NULL, checkpoint BLOB NOT NULL, dirty INTEGER NOT NULL DEFAULT 0);
            """).ExecuteNonQuery();
        CoopCampaignContextPublication.Create(c);
        if(Environment.GetEnvironmentVariable("SOURCREAM_COOP_COMMAND_PROOF")=="1"&&
           Environment.GetEnvironmentVariable("SOURCREAM_COOP_PROJECTION_PROOF")=="1"){
            commandEnabled=true;CreateCommandLedger(c);
        }
        recruitEnabled=liveEconomyEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_RECRUIT_PROOF")=="1";
        if(recruitEnabled){CreateRecruitLedger(c);app.MapGet("/api/coop/campaigns/{id}/recruits",RecruitsRead);app.MapGet("/api/coop/campaigns/{id}/contract-offers",ContractOffersRead);}
        commonEnabled=recruitEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_COMMON_PROOF")=="1";
        if(commonEnabled){CreateCommonLedger(c);app.MapGet("/api/coop/campaigns/{id}/common-proposals",CommonProposalsRead);}
        creditEnabled=recruitEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_CREDIT_PROOF")=="1";
        if(recruitEnabled)CreateCreditLedger(c);
        if(creditEnabled)app.MapGet("/api/coop/campaigns/{id}/credit-account",CreditAccountRead);
        rosterEnabled=recruitEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_ROSTER_PROOF")=="1";
        lifecycleEnabled=rosterEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_LIFECYCLE_PROOF")=="1";
        if(lifecycleEnabled)CreateLifecycleLedger(c);
        groupsEnabled=lifecycleEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_GROUPS_PROOF")=="1";
        if(groupsEnabled)CreateArrivalLedger(c);
        moveEnabled=groupsEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_MOVE_PROOF")=="1";
        if(moveEnabled)CreateMoveLedger(c);
        clockEnabled=groupsEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_CLOCK_PROOF")=="1";
        encounterEnabled=clockEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_ENCOUNTER_QUEUE")=="1";
        battleEntryEnabled=encounterEnabled&&commandEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_BATTLE_ENTRY_PROOF")=="1";
        multiBattleEnabled=battleEntryEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_MULTI_ENTRY_PROOF")=="1";
        manualPlacementEnabled=multiBattleEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_MANUAL_PLACEMENT_PROOF")=="1";
        groupPlacementEnabled=multiBattleEnabled&&!manualPlacementEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_GROUP_PLACEMENT_PROOF")=="1";
        initiativeEnabled=multiBattleEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_INITIATIVE_PROOF")=="1";
        if(initiativeEnabled)CreateRoundLedger(c);
        inventoryEnabled=groupsEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_INVENTORY_PROOF")=="1";
        tradeEnabled=inventoryEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_TRADE_PROOF")=="1";
        if(tradeEnabled)CreateTradeLedger(c);
        squadEnabled=moveEnabled&&inventoryEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_SQUADS_PROOF")=="1";
        if(squadEnabled)CreateSquadLedger(c);
        multiEnabled=inventoryEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_PROJECTION_PROOF")=="1"&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_MULTI_PROOF")=="1";
        doorViewEnabled=multiEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_DOOR_VIEW_PROOF")=="1";
        roomViewEnabled=doorViewEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_ROOM_VIEW_PROOF")=="1";
        groundViewEnabled=roomViewEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_VISIBLE_LOOT_PROOF")=="1";
        // Single-context experimental presentation only; no gameplay command yet.
        containerViewEnabled=groundViewEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_CONTAINER_VIEW_PROOF")=="1"&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_PARALLEL_SECTORS")!="1";
        motionEnabled=multiEnabled&&commandEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_MOTION_PROOF")=="1";
        lootEnabled=motionEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_LOOT_PROOF")=="1";
        moneyEnabled=lootEnabled&&liveEconomyEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_MONEY_PROOF")=="1";
        sectorEnabled=multiEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_SECTOR_PROOF")=="1";
        sectorEntryEnabled=sectorEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_SECTOR_ENTRY_PROOF")=="1";
        if(sectorEntryEnabled)CreateSectorLedger(c);
        combatActionsEnabled=initiativeEnabled&&motionEnabled&&sectorEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_ACTIONS_PROOF")=="1";
        if(combatActionsEnabled)CreateCombatActionLedger(c);
        doorActionEnabled=combatActionsEnabled&&doorViewEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_DOOR_ACTION_PROOF")=="1";
        containerActionEnabled=combatActionsEnabled&&containerViewEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_CONTAINER_ACTION_PROOF")=="1";
        containerPickupEnabled=containerActionEnabled&&lootEnabled&&liveEconomyEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_CONTAINER_PICKUP_PROOF")=="1";
        containerCombatPickupEnabled=containerPickupEnabled&&combatActionsEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_CONTAINER_COMBAT_PICKUP_PROOF")=="1";
        realtimeWaitEnabled=combatActionsEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_REALTIME_WAIT_PROOF")=="1";
        gameAimEnabled=combatActionsEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_GAME_AIM_PROOF")=="1";
        aidEnabled=combatActionsEnabled&&lifecycleEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_AID_PROOF")=="1";
        roofEnabled=aidEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_ROOF_PROOF")=="1";
        if(aidEnabled)CreateAidLedger(c);
        pathStopEnabled=aidEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_PATH_STOP_PROOF")=="1";
        stealthEnabled=aidEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_STEALTH_PROOF")=="1";
        realtimeAidEnabled=aidEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_REALTIME_AID_PROOF")=="1";
        npcEnabled=sectorEnabled&&inventoryEnabled&&motionEnabled&&lifecycleEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_NPC_PROOF")=="1";
        if(npcEnabled)CreateNpcLedger(c);
        realtimeNpcEnabled=npcEnabled&&combatActionsEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_REALTIME_NPC_PROOF")=="1";
        undergroundEnabled=sectorEntryEnabled&&motionEnabled&&lifecycleEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_UNDERGROUND_PROOF")=="1";
        if(undergroundEnabled)CreateExitLedger(c);
        npcStoryEnabled=npcEnabled&&undergroundEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_NPC_STORY_PROOF")=="1";
        if(npcStoryEnabled)CreateNpcStoryLedger(c);
        CreateRpcLedger(c);rpcEnabled=npcStoryEnabled&&groupsEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_RPC_PROOF")=="1";
        rpcSalaryEnabled=rpcEnabled&&liveEconomyEnabled&&clockEnabled&&encounterEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_RPC_PAYROLL_PROOF")=="1";
        if(npcStoryEnabled&&clockEnabled&&encounterEnabled)CreateNarrativeLedger(c);
        withdrawalEnabled=combatActionsEnabled&&lifecycleEnabled&&moveEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_WITHDRAWAL_PROOF")=="1";
        finalWithdrawalEnabled=withdrawalEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_FINAL_WITHDRAWAL_PROOF")=="1";
        autoResolveEnabled=combatActionsEnabled&&multiBattleEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_AUTORESOLVE_PROOF")=="1";
        if(autoResolveEnabled)CreateAutoResolveLedger(c);
        dueEnabled=autoResolveEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_DUE_PROOF")=="1";
        sessionSupervisor=new(this,engine,game,app.Lifetime.ApplicationStopping);
        MapVehicleReservations(app,c);
        MapManualSaves(app,c,engine);
        observationEnabled=initiativeEnabled&&multiEnabled&&sectorEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_OBSERVATION_PROOF")=="1";
        if(observationEnabled)app.MapGet("/api/coop/campaigns/{id}/observe/{slot:int}",ObserveRead);
        sightViewEnabled=roomViewEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_SIGHT_VIEW_PROOF")=="1";
        if(sightViewEnabled)app.MapGet("/api/coop/campaigns/{id}/sight/{actor:int}",SightRead);
        coverViewEnabled=sightViewEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M3_COVER_VIEW_PROOF")=="1";
        parallelLiveEnabled=Environment.GetEnvironmentVariable("SOURCREAM_COOP_PARALLEL_SECTORS")=="1";
        if(parallelLiveEnabled)parallelLive=new(this,engine,game,app.Lifetime.ApplicationStopping);
        app.MapGet("/api/coop/campaigns/{id}/session",SessionSocket);
        if(Environment.GetEnvironmentVariable("SOURCREAM_COOP_PROJECTION_PROOF")=="1")MapProjectionProof(app);
        app.Lifetime.ApplicationStopped.Register(()=>sessionSupervisor.StopAll());
    }

    ProfileAssignment[]? SessionProfiles(string id,string account)
    {
        using var c=Open();using var tx=c.BeginTransaction();
        var v=View(c,tx,id,account);if(v is null||!v.Locked)return null;
        var raw=Cmd(c,tx,"SELECT profile_map FROM bootstrap WHERE campaign_id=$id AND status='checkpoint'",("$id",id)).ExecuteScalar() as string;
        if(raw is null)return null;
        try{
            var map=JsonSerializer.Deserialize<ProfileAssignment[]>(raw,Json);
            if(map is null||map.Length!=2||map.Select(p=>p.Account).Distinct().Count()!=2||
               map.Select(p=>p.Profile).Distinct().Count()!=2||map.Any(p=>p.Profile is <0 or >=200)||!map.Any(p=>p.Account==account))return null;
            return map;
        }catch(JsonException){return null;}
    }
    InitialSession BeginWorker(string id,ProfileAssignment[] profiles)
    {
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        if(CoopCampaignContextPublication.ReadStage(c,tx,id)!=null)throw new InvalidDataException("Durable parallel context requires recovery before normal session");
        byte[] bytes;string hash;long epoch=1,generation=0;bool existing=false,recovered=false;
        using(var q=Cmd(c,tx,"SELECT epoch,generation,checkpoint,hash,dirty FROM session_runtime WHERE campaign_id=$id",("$id",id)))
        using(var r=q.ExecuteReader())
        {
            if(r.Read()){existing=true;epoch=checked(r.GetInt64(0)+1);generation=r.GetInt64(1);bytes=(byte[])r[2];hash=r.GetString(3);recovered=r.GetInt64(4)!=0;}
            else{bytes=[];hash="";}
        }
        if(!existing)
        {
            using var q=Cmd(c,tx,"SELECT checkpoint,hash FROM bootstrap WHERE campaign_id=$id AND status='checkpoint'",("$id",id));
            using var r=q.ExecuteReader();if(!r.Read())throw new InvalidDataException();
            bytes=(byte[])r[0];hash=r.GetString(1);
        }
        if(bytes.Length is <=0 or >16777216||!string.Equals(Convert.ToHexStringLower(SHA256.HashData(bytes)),hash,StringComparison.Ordinal))throw new InvalidDataException("Checkpoint integrity failure.");
        var economyBalance=EconomyStart(c,tx,id,generation,hash);
        Cmd(c,tx,"""
            INSERT INTO session_runtime(campaign_id,epoch,generation,hash,checkpoint)
            VALUES($id,$epoch,$gen,$hash,$b)
            ON CONFLICT(campaign_id) DO UPDATE SET epoch=excluded.epoch,dirty=0
            """,("$id",id),("$epoch",epoch),("$gen",generation),("$hash",hash),("$b",bytes)).ExecuteNonQuery();
        if(sectorEntryEnabled)Cmd(c,tx,"UPDATE coop_sector_visit SET result='abandoned',generation=$g WHERE campaign_id=$id AND result='pending'",("$g",generation),("$id",id)).ExecuteNonQuery();
        if(squadEnabled)Cmd(c,tx,"UPDATE coop_squad_intent SET result='abandoned',generation=$g WHERE campaign_id=$id AND result='pending'",("$g",generation),("$id",id)).ExecuteNonQuery();
        if(tradeEnabled){
            Cmd(c,tx,"UPDATE coop_item_intent SET result='abandoned',generation=$g WHERE campaign_id=$id AND result='pending'",("$g",generation),("$id",id)).ExecuteNonQuery();
            Cmd(c,tx,"UPDATE coop_item_offer SET status='abandoned' WHERE campaign_id=$id AND status='executing'",("$id",id)).ExecuteNonQuery();
        }
        if(moveEnabled)Cmd(c,tx,"UPDATE coop_group_move SET result='abandoned',generation=$g WHERE campaign_id=$id AND result='pending'",("$g",generation),("$id",id)).ExecuteNonQuery();
        if(commandEnabled)Cmd(c,tx,"UPDATE session_command SET result='abandoned',generation=$g WHERE campaign_id=$id AND result='pending'",
            ("$g",generation),("$id",id)).ExecuteNonQuery();
        if(multiBattleEnabled)Cmd(c,tx,"UPDATE session_command SET result='abandoned' WHERE campaign_id=$id AND result='ready' AND generation=$g AND (action LIKE 'battle-enter:%' OR action LIKE 'battle-auto:%')",("$id",id),("$g",generation)).ExecuteNonQuery();
        var recruits=recruitEnabled?ReadRecruits(c,tx,id):[];
        if(recruitEnabled){
            if(recruits.Any(x=>!profiles.Any(p=>p.Slot==x.Slot&&p.Account==x.Account)||profiles.Any(p=>p.Profile==x.Profile)))throw new InvalidDataException();
            Cmd(c,tx,"UPDATE coop_hire_intent SET result='abandoned',generation=$g WHERE campaign_id=$id AND result='pending'",("$g",generation),("$id",id)).ExecuteNonQuery();
            Cmd(c,tx,"UPDATE coop_contract_intent SET result='abandoned',generation=$g WHERE campaign_id=$id AND result='pending'",("$g",generation),("$id",id)).ExecuteNonQuery();
        }
        if(commonEnabled){
            Cmd(c,tx,"UPDATE coop_common_proposal SET status='abandoned',generation=$g WHERE campaign_id=$id AND status='executing'",("$g",generation),("$id",id)).ExecuteNonQuery();
            Cmd(c,tx,"UPDATE coop_common_intent SET result='abandoned',generation=$g WHERE campaign_id=$id AND result='pending'",("$g",generation),("$id",id)).ExecuteNonQuery();
        }
        var credit=CreditStart(c,tx,id,hash,profiles,recruits);
        if(creditEnabled)Cmd(c,tx,"UPDATE coop_credit_intent SET result='abandoned',generation=$g WHERE campaign_id=$id AND result='pending'",("$g",generation),("$id",id)).ExecuteNonQuery();
        var rpcs=ReadRpcOwners(c,tx,id);
        if(rpcs.Length>0&&!rpcEnabled||rpcs.Any(r=>!IsFreeRebel(r.Profile)&&!rpcSalaryEnabled||!profiles.Any(p=>p.Slot==r.Slot&&p.Account==r.Account)||profiles.Any(p=>p.Profile==r.Profile)||recruits.Any(p=>p.Profile==r.Profile)))throw new InvalidDataException("RPC ownership on restore.");
        var turns=ReadTurnStart(c,tx,id,hash);tx.Commit();return new(epoch,generation,bytes,profiles,recovered,economyBalance,recruits,credit,turns,rpcs);
    }
    void MarkWorkerDirty(string id,long epoch)
    {
        using var c=Open();
        if(Cmd(c,null,"UPDATE session_runtime SET dirty=1 WHERE campaign_id=$id AND epoch=$e",("$id",id),("$e",epoch)).ExecuteNonQuery()!=1)
            throw new IOException("Stale worker epoch.");
    }
    long CommitWorkerCheckpoint(string id,long epoch,long generation,uint world,bool remainsDirty,byte[] bytes,CoopFinanceReceipt? receipt,CreditSnapshot? credit,LifeCheckpoint? life,NarrativeReceipt? narrative=null,CoopCampaignContextPublication.Staged? stagedContext=null)
    {
        if(bytes.Length is <=0 or >16777216)throw new InvalidDataException();
        var hash=Convert.ToHexStringLower(SHA256.HashData(bytes));
        using var c=Open();
        if(stagedContext is not null)
        {
            if(remainsDirty)throw new InvalidDataException("Context publication requires a closed barrier");
            return CoopCampaignContextPublication.Publish(c,id,epoch,generation,world,bytes,stagedContext,(tx,nextHash)=>{
                CommitEconomy(c,tx,id,generation,nextHash,receipt,life);
                CommitCredit(c,tx,id,generation,nextHash,credit);CommitLifecycle(c,tx,id,generation,nextHash,receipt,life);CommitNarrative(c,tx,id,generation,nextHash,narrative);
            });
        }
        using var tx=c.BeginTransaction(deferred:false);
        CommitEconomy(c,tx,id,generation,hash,receipt,life);
        CommitCredit(c,tx,id,generation,hash,credit);CommitLifecycle(c,tx,id,generation,hash,receipt,life);CommitNarrative(c,tx,id,generation,hash,narrative);
        if(Cmd(c,tx,"UPDATE session_runtime SET generation=generation+1,world=$w,hash=$h,checkpoint=$b,dirty=$d WHERE campaign_id=$id AND epoch=$e AND generation=$g",
          ("$w",(long)world),("$h",hash),("$b",bytes),("$d",remainsDirty?1:0),("$id",id),("$e",epoch),("$g",generation)).ExecuteNonQuery()!=1)throw new IOException("Stale worker generation.");
        tx.Commit();return checked(generation+1);
    }

    async Task SessionSocket(HttpContext http,string id)
    {
        var a=Browser(http,false);
        if(a is null||!accounts.AllowSocketOrigin(http.Request)){http.Response.StatusCode=403;return;}
        if(!ValidId(id)||SessionProfiles(id,a.Id) is not { } profiles){http.Response.StatusCode=404;return;}
        if(!http.WebSockets.IsWebSocketRequest){http.Response.StatusCode=400;return;}
        if(http.Request.Query["parallel"]=="1"){
            if(!parallelLiveEnabled){http.Response.StatusCode=404;return;}
            if(sessionSupervisor?.FindExisting(id)!=null){http.Response.StatusCode=409;return;}
            await ParallelLiveSocket(http,id,a.Id,profiles);return;
        }
        if(parallelLive?.FindExisting(id)!=null){http.Response.StatusCode=409;return;}
        using(var db=Open())if(CoopCampaignContextPublication.ReadStage(db,null,id)!=null){http.Response.StatusCode=409;return;}
        using var socket=await http.WebSockets.AcceptWebSocketAsync();
        SessionWorker? worker=null;string? connectionId=null;TacticalFrame? previous=null;long previousAim=0,previousMilitia=0,previousCredit=0,previousRoster=0,previousInventory=0,previousQuestHistory=0,previousNarrative=0;
        try
        {
            var hello=await ReadSocket(socket,http.RequestAborted);
            if(hello?.Op!="join"||hello.Account!=a.Id||hello.Run is not null||hello.Command is not null||hello.Transfer is not null||hello.Hire is not null||hello.Contract is not null||hello.Common is not null||hello.Credit is not null||hello.Move is not null||hello.ClockSpeed is not null||hello.Trade is not null||hello.Squad is not null||hello.Sector is not null||hello.NpcChoice is not null||Browser(http,false)?.Id!=a.Id)return;
            worker=sessionSupervisor!.Get(id,profiles);
            if(worker is null)return;
            connectionId=worker.Join(a.Id);
            if(connectionId is null)return;
            await SendSocket(socket,worker.Snapshot(a.Id,ref previous,ref previousAim,ref previousMilitia,ref previousCredit,ref previousRoster,ref previousInventory,ref previousQuestHistory,ref previousNarrative),http.RequestAborted);
            while(socket.State==WebSocketState.Open&&!worker.Finished)
            {
                var msg=await ReadSocket(socket,http.RequestAborted);
                if(msg is null||msg.Account!=a.Id||Browser(http,false)?.Id!=a.Id||(msg.Op!="npc-choice"&&msg.NpcChoice!=null)||(msg.Op!="placement-choice"&&msg.PlacementChoice!=null))break;
                CommandReply? reply=null;TransferReply? transfer=null;HireReply? hire=null;ContractReply? contract=null;CommonReply? common=null;CreditReply? creditReply=null;MoveReply? moveReply=null;TradeReply? tradeReply=null;SquadReply? squadReply=null;SectorReply? sectorReply=null;NpcChoiceReply? npcChoiceReply=null;PlacementChoiceReply? placementReply=null;
                if(manualPlacementEnabled&&msg.Op=="placement-choice"&&msg.PlacementChoice is {} placement&&msg.Run==null&&msg.Command==null&&msg.Transfer==null&&msg.Hire==null&&msg.Contract==null&&msg.Common==null&&msg.Credit==null&&msg.Move==null&&msg.ClockSpeed==null&&msg.Trade==null&&msg.Squad==null&&msg.Sector==null&&msg.NpcChoice==null){if(!worker.Touch(a.Id,connectionId,null))break;placementReply=worker.SubmitPlacement(a.Id,placement);}
                else if((npcEnabled||battleEntryEnabled)&&msg.Op=="npc-choice"&&msg.NpcChoice is {} choice&&msg.Run==null&&msg.Command==null&&msg.Transfer==null&&msg.Hire==null&&msg.Contract==null&&msg.Common==null&&msg.Credit==null&&msg.Move==null&&msg.ClockSpeed==null&&msg.Trade==null&&msg.Squad==null&&msg.Sector==null){if(!worker.Touch(a.Id,connectionId,null))break;npcChoiceReply=worker.SubmitNpcChoice(a.Id,choice);}
                else if(parallelLiveEnabled&&(msg.Op is "parallel-mode" or "parallel-cancel")&&msg.Run is null&&msg.Command is null&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is null&&msg.Common is null&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is null&&msg.Sector is null&&msg.NpcChoice is null){if(!worker.Touch(a.Id,connectionId,null))break;worker.VoteParallel(a.Id,msg.Op=="parallel-mode");}
                else if(msg.Op=="heartbeat"&&msg.Run is null&&msg.Command is null&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is null&&msg.Common is null&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is null&&msg.Sector is null){if(!worker.Touch(a.Id,connectionId,null))break;}
                else if(msg.Op=="speed"&&msg.Run is bool run&&msg.Command is null&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is null&&msg.Common is null&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is null&&msg.Sector is null){if(!worker.Touch(a.Id,connectionId,run))break;}
                else if(clockEnabled&&msg.Op=="clock-speed"&&msg.Run is null&&msg.Command is null&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is null&&msg.Common is null&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is (0 or 2 or 3 or 4)&&msg.Trade is null&&msg.Squad is null&&msg.Sector is null){
                    if(!worker.Touch(a.Id,connectionId,null,msg.ClockSpeed))break;
                }
                else if(msg.Op=="resync"&&msg.Run is null&&msg.Command is null&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is null&&msg.Common is null&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is null&&msg.Sector is null){if(!worker.Touch(a.Id,connectionId,null))break;previous=null;}
                else if(commandEnabled&&msg.Op=="command"&&msg.Run is null&&msg.Command is { } command&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is null&&msg.Common is null&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is null&&msg.Sector is null){
                    if(!worker.Touch(a.Id,connectionId,null))break;
                    reply=worker.Submit(a.Id,command);
                }
                else if(liveEconomyEnabled&&msg.Op=="wallet-transfer"&&msg.Run is null&&msg.Command is null&&msg.Transfer is { } requestTransfer&&msg.Hire is null&&msg.Contract is null&&msg.Common is null&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is null&&msg.Sector is null){
                    if(!worker.Touch(a.Id,connectionId,null))break;
                    transfer=worker.SubmitTransfer(a.Id,requestTransfer);
                }
                else if(recruitEnabled&&msg.Op=="aim-hire"&&msg.Run is null&&msg.Command is null&&msg.Transfer is null&&msg.Hire is { } hireRequest&&msg.Contract is null&&msg.Common is null&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is null&&msg.Sector is null){
                    if(!worker.Touch(a.Id,connectionId,null))break;
                    hire=worker.SubmitHire(a.Id,hireRequest);
                }
                else if(recruitEnabled&&msg.Op=="aim-contract"&&msg.Run is null&&msg.Command is null&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is { } contractRequest&&msg.Common is null&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is null&&msg.Sector is null){
                    if(!worker.Touch(a.Id,connectionId,null))break;
                    contract=worker.SubmitContract(a.Id,contractRequest);
                }
                else if(commonEnabled&&msg.Op=="common-militia"&&msg.Run is null&&msg.Command is null&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is null&&msg.Common is { } commonRequest&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is null&&msg.Sector is null){
                    if(!worker.Touch(a.Id,connectionId,null))break;
                    common=worker.SubmitCommon(a.Id,commonRequest);
                }
                else if(creditEnabled&&msg.Op=="merc-credit"&&msg.Run is null&&msg.Command is null&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is null&&msg.Common is null&&msg.Credit is { } creditRequest&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is null&&msg.Sector is null){
                    if(!worker.Touch(a.Id,connectionId,null))break;
                    creditReply=worker.SubmitCredit(a.Id,creditRequest);
                }
                else if(moveEnabled&&msg.Op=="group-move"&&msg.Run is null&&msg.Command is null&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is null&&msg.Common is null&&msg.Credit is null&&msg.Move is { } moveRequest&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is null&&msg.Sector is null){
                    if(!worker.Touch(a.Id,connectionId,null))break;
                    moveReply=worker.SubmitMove(a.Id,moveRequest);
                }
                else if(tradeEnabled&&msg.Op=="item-trade"&&msg.Run is null&&msg.Command is null&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is null&&msg.Common is null&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is { } tradeRequest&&msg.Squad is null&&msg.Sector is null){
                    if(!worker.Touch(a.Id,connectionId,null))break;
                    tradeReply=worker.SubmitTrade(a.Id,tradeRequest);
                }
                else if(squadEnabled&&msg.Op=="squad-assign"&&msg.Run is null&&msg.Command is null&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is null&&msg.Common is null&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is { } squadRequest&&msg.Sector is null){
                    if(!worker.Touch(a.Id,connectionId,null))break;
                    squadReply=worker.SubmitSquad(a.Id,squadRequest);
                }
                else if(sectorEntryEnabled&&msg.Op=="sector-visit"&&msg.Run is null&&msg.Command is null&&msg.Transfer is null&&msg.Hire is null&&msg.Contract is null&&msg.Common is null&&msg.Credit is null&&msg.Move is null&&msg.ClockSpeed is null&&msg.Trade is null&&msg.Squad is null&&msg.Sector is { } sectorRequest){
                    if(!worker.Touch(a.Id,connectionId,null))break;
                    sectorReply=worker.SubmitSector(a.Id,sectorRequest);
                }
                else break;
                await Task.Delay(650,http.RequestAborted);
                if(reply?.Result=="pending"&&msg.Command is { } request)
                    reply=worker.CommandStatus(a.Id,request)??reply;
                if(hire?.Result=="pending"&&msg.Hire is { } requestHire)
                    hire=worker.HireStatus(a.Id,requestHire)??hire;
                if(contract?.Result=="pending"&&msg.Contract is { } requestContract)
                    contract=worker.ContractStatus(a.Id,requestContract)??contract;
                if(common?.Result=="pending"&&msg.Common is { } requestCommon)
                    common=worker.CommonStatus(a.Id,requestCommon)??common;
                if(creditReply?.Result=="pending"&&msg.Credit is { } requestCredit)
                    creditReply=worker.CreditStatus(a.Id,requestCredit)??creditReply;
                if(moveReply?.Result=="pending"&&msg.Move is { } requestMove)
                    moveReply=worker.MoveStatus(a.Id,requestMove)??moveReply;
                if(tradeReply?.Result=="pending"&&msg.Trade is { } requestTrade)
                    tradeReply=worker.TradeStatus(a.Id,requestTrade)??tradeReply;
                if(squadReply?.Result=="pending"&&msg.Squad is { } requestSquad)
                    squadReply=worker.SquadStatus(a.Id,requestSquad)??squadReply;
                if(sectorReply?.Result=="pending"&&msg.Sector is { } requestSector)
                    sectorReply=worker.SectorStatus(a.Id,requestSector)??sectorReply;
                await SendSocket(socket,worker.Snapshot(a.Id,ref previous,ref previousAim,ref previousMilitia,ref previousCredit,ref previousRoster,ref previousInventory,ref previousQuestHistory,ref previousNarrative,reply,transfer,hire,contract,common,creditReply,moveReply,tradeReply,squadReply,sectorReply,npcChoiceReply,placementReply),http.RequestAborted);
            }
        }
        catch(OperationCanceledException){}
        catch(WebSocketException){}
        catch(IOException){}
        catch(JsonException){}
        finally
        {
            if(worker?.ParallelHandoff==true&&connectionId!=null&&socket.State==WebSocketState.Open){
                // The new authority cannot be invited until the old original
                // motor has stopped and released the campaign host lease.
                try{await worker.Completion.WaitAsync(TimeSpan.FromSeconds(8),http.RequestAborted);if(Browser(http,false)?.Id==a.Id)await SendSocket(socket,new{modeSwitch="parallel",campaign=id},http.RequestAborted);}catch{}
            }
            if(worker is not null&&connectionId is not null)worker.Leave(a.Id,connectionId);
            // Do not wait for an unresponsive peer to reciprocate a close.
            if(socket.State==WebSocketState.Open||socket.State==WebSocketState.CloseReceived)
            {
                try{using var timeout=new CancellationTokenSource(500);await socket.CloseOutputAsync(WebSocketCloseStatus.NormalClosure,"session closed",timeout.Token);}catch{}
            }
        }
    }
    static async Task<SessionMessage?> ReadSocket(WebSocket socket,CancellationToken cancel)
    {
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(cancel);timeout.CancelAfter(TimeSpan.FromSeconds(4));
        var b=new byte[512];int length=0;
        while(true){
            if(length==b.Length)return null;
            var r=await socket.ReceiveAsync(b.AsMemory(length),timeout.Token);
            if(r.MessageType!=WebSocketMessageType.Text)return null;
            length+=r.Count;
            if(r.EndOfMessage)return JsonSerializer.Deserialize<SessionMessage>(b.AsSpan(0,length),Json);
        }
    }
    static async Task SendSocket(WebSocket socket,object view,CancellationToken cancel)
    {
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(cancel);timeout.CancelAfter(1000);
        await socket.SendAsync(JsonSerializer.SerializeToUtf8Bytes(view,Json),WebSocketMessageType.Text,true,timeout.Token);
    }

    sealed class SessionSupervisor(CoopLobby owner,string engine,string game,CancellationToken shutdown)
    {
        readonly object gate=new();
        readonly Dictionary<string,SessionWorker> workers=[];
        public SessionWorker? Get(string id,ProfileAssignment[] profiles)
        {
            lock(gate)
            {
                foreach(var k in workers.Where(x=>x.Value.Finished).Select(x=>x.Key).ToArray())workers.Remove(k);
                if(workers.TryGetValue(id,out var worker))return worker;
                if(workers.Count>=2||shutdown.IsCancellationRequested)return null;
                worker=new SessionWorker(owner,id,profiles,engine,game,shutdown);workers.Add(id,worker);return worker;
            }
        }
        public SessionWorker? FindExisting(string id)
        {
            lock(gate)return workers.TryGetValue(id,out var worker)&&!worker.Finished?worker:null;
        }
        public void StopAll()
        {
            Task[] pending;
            lock(gate)pending=workers.Values.Select(w=>w.Completion).ToArray();
            try{Task.WaitAll(pending,5000);}catch{}
        }
    }
    sealed partial class SessionWorker
    {
        readonly CoopLobby owner;
        readonly string id,engine,game;
        readonly ProfileAssignment[] profiles;
        readonly CancellationToken shutdown;
        readonly object gate=new();
        readonly Dictionary<string,Presence> present=[];
        readonly Dictionary<string,int> speeds=[];
        bool clockTracking,multiTracking,doorViewTracking,roomViewTracking,groundViewTracking,containerViewTracking,motionTracking,sectorTracking;
        int EffectiveSpeed=>granted&&ActiveRequired>0?speeds.Where(x=>IsActive(x.Key)).Min(x=>x.Value):0;
        readonly Dictionary<string,OwnProjection> ownViews=[];
        readonly Dictionary<string,TacticalFrame> tacticalViews=[];
        readonly Task loop;
        readonly Stopwatch clock=Stopwatch.StartNew();
        long epoch,generation,lastSave,permitSeq;
        long emptySince;
        NativeState state=new("starting",0,0,0,true);
        bool failed,finished,granted,dirty,recovered;
        sealed record Presence(string Connection,long Seen);
        public bool Finished { get { lock(gate)return finished; } }
        public Task Completion=>loop;
        public SessionWorker(CoopLobby owner,string id,ProfileAssignment[] profiles,string engine,string game,CancellationToken shutdown)
        {
            this.owner=owner;this.id=id;this.profiles=profiles;this.engine=engine;this.game=game;this.shutdown=shutdown;
            foreach(var p in profiles)speeds.Add(p.Account,0);
            loop=Task.Run(Run);
        }
        void Prune()
        {
            foreach(var a in present.Where(x=>clock.ElapsedMilliseconds-x.Value.Seen>3000).Select(x=>x.Key).ToArray())present.Remove(a);
        }
        public string? Join(string account)
        {
            lock(gate){Prune();if(finished||restoring||!speeds.ContainsKey(account)||present.ContainsKey(account))return null;
                var s=Guid.NewGuid().ToString("N");present.Add(account,new(s,clock.ElapsedMilliseconds));return s;}
        }
        public bool Touch(string account,string token,bool? run,int? compression=null)
        {
            lock(gate){Prune();if(finished||restoring||!present.TryGetValue(account,out var p)||p.Connection!=token)return false;
                present[account]=p with{Seen=clock.ElapsedMilliseconds};if(IsActive(account)){if(compression is int speed)speeds[account]=speed;else if(run is bool value)speeds[account]=value?2:0;}return true;}
        }
        public void Leave(string account,string token)
        {
            lock(gate)if(present.TryGetValue(account,out var p)&&p.Connection==token)present.Remove(account);
        }
        public object Snapshot(string account,ref TacticalFrame? previous,ref long previousAim,ref long previousMilitia,ref long previousCredit,ref long previousRoster,ref long previousInventory,ref long previousQuestHistory,ref long previousNarrative,CommandReply? command=null,TransferReply? transfer=null,HireReply? hire=null,ContractReply? contract=null,CommonReply? common=null,CreditReply? creditReply=null,MoveReply? moveReply=null,TradeReply? tradeReply=null,SquadReply? squadReply=null,SectorReply? sectorReply=null,NpcChoiceReply? npcChoiceReply=null,PlacementChoiceReply? placementReply=null)
        {
            lock(gate){Prune();RefreshParallelVotes();object? projection=null;
                if(owner.projectionEnabled&&tacticalViews.TryGetValue(account,out var current)){
                    if(multiTracking&&(current.Privates==null||current.Save!=lastSave||currentRoster==null||current.RosterRev!=currentRoster.Revision||currentRoster.Save!=lastSave)){
                        if(previous!=null){projection=new{v=2,kind="clear",view=previous.View,rev=previous.Rev};previous=null;}
                    }else{projection=ProjectionMessage(previous,current);previous=current;}
                }
                AimCatalogue? catalogue=null;
                if(recruitTracking&&aimCatalogue is { } currentAim&&currentAim.Revision!=previousAim){catalogue=currentAim;previousAim=currentAim.Revision;}
                MilitiaCatalogue? militia=null;
                if(commonTracking&&militiaCatalogue is { } currentMilitia&&currentMilitia.Revision!=previousMilitia){
                    int slot=profiles.Single(p=>p.Account==account).Slot;
                    militia=new(currentMilitia.Revision,currentMilitia.Offers.Where(x=>x.Slot==slot).ToArray());previousMilitia=currentMilitia.Revision;
                }
                CreditCatalogue? merc=null;
                if(creditTracking&&creditCatalogue is { } currentCredit&&currentCredit.Revision!=previousCredit){merc=currentCredit;previousCredit=currentCredit.Revision;}
                RosterMember[]? roster=null;object? alliedLocations=null;
                bool rosterPending=rosterTracking&&(currentRoster is null||currentRoster.Save!=lastSave);
                if(rosterTracking&&!rosterPending&&currentRoster!.Revision!=previousRoster){
                    int slot=profiles.Single(p=>p.Account==account).Slot;
                    // The original map shows POW location and health as unknown.
                    // Keep the authoritative roster intact; redact only the
                    // client projection and all shared allied coordinates.
                    roster=currentRoster.Members.Where(x=>x.Slot==slot).Select(x=>x.Assignment==32?x with{Life=-1,MaxLife=-1,X=-1,Y=-1,Z=-1,Group=0,Between=false,DestX=0,DestY=0,NextX=0,NextY=0,Eta=0}:x).ToArray();
                    // Strategic allied locations are shared by agreement.
                    // Never include profiles, health, agility, inventory or
                    // tactical contacts from the other player's view.
                    if(groupsTracking)alliedLocations=currentRoster.Members.Where(x=>x.Slot!=slot&&x.State=="active"&&x.Assignment!=32&&x.X>0&&x.Y>0)
                        .GroupBy(x=>(x.Slot,x.Group,x.X,x.Y,x.Z,x.Between,x.DestX,x.DestY,x.NextX,x.NextY,x.Eta))
                        .Select(g=>new{g.Key.Slot,g.Key.Group,g.Key.X,g.Key.Y,g.Key.Z,g.Key.Between,g.Key.DestX,g.Key.DestY,g.Key.NextX,g.Key.NextY,g.Key.Eta,units=g.Count()}).ToArray();
                    previousRoster=currentRoster.Revision;
                }
                InventoryEntry[]? inventory=null;
                bool inventoryPending=inventoryTracking&&(currentInventory==null||currentRoster==null||currentInventory.Save!=lastSave||currentInventory.RosterRev!=currentRoster.Revision);
                if(inventoryTracking&&!inventoryPending&&currentInventory!.Revision!=previousInventory){
                    int slot=profiles.Single(p=>p.Account==account).Slot;
                    inventory=currentInventory.Entries.Where(x=>x.Owner==slot&&currentRoster!.Members.Any(m=>m.Profile==x.Profile&&m.Slot==slot&&m.Assignment!=32)).ToArray();previousInventory=currentInventory.Revision;
                }
                QuestHistoryFrame? questHistory=null;if(currentQuestHistory is {} history&&history.Save==lastSave&&history.Revision!=previousQuestHistory){questHistory=history;previousQuestHistory=history.Revision;}
                EnsureNarrativeLoaded();NarrativeFrame? narrative=null;if(currentNarrative is {} seen&&seen.Revision!=previousNarrative){narrative=seen;previousNarrative=seen.Revision;}
                var own=ownViews.GetValueOrDefault(account);if(own?.Assignment==32)own=own with{Life=-1,MaxLife=-1};
                return new{epoch,generation,parallelEligible=ParallelPoint,parallelVotes=parallelVotes.Count,parallelVoted=parallelVotes.Contains(account),phase=restoring?"restoring":failed?"failed":state.Phase,world=state.World,
                manualSavesEnabled=owner.manualSavesEnabled,manualReady=SafeManualPoint,manualVotersPresent=ManualVotersPresent,paused=state.Paused,permit=granted,online=ActiveOnline,required=ActiveRequired,observer=!IsActive(account),
                ready=IsActive(account)&&speeds[account]>0,clockEnabled=clockTracking,selectedSpeed=IsActive(account)?speeds[account]:0,effectiveSpeed=EffectiveSpeed,actualSpeed=state.Compression,clockHoldReason=state.HoldReason,strategicNoticeCode=state.StrategicNotice,recovered,profile=profiles.Single(p=>p.Account==account).Profile,own,projection,questHistory,questHistoryEnabled=npcStoryTracking,narrative,narrativeEnabled=npcStoryTracking&&clockTracking&&encounterTracking,commandEnabled=owner.commandEnabled,motionEnabled=motionTracking,communicationsEnabled=owner.communicationsEnabled,encounterEnabled=encounterTracking,battleEntryEnabled=battleEntryTracking,multiBattleEnabled=multiBattleTracking,groupPlacementEnabled=multiBattleTracking&&owner.groupPlacementEnabled,manualPlacementEnabled=multiBattleTracking&&owner.manualPlacementEnabled,placement=PublicPlacement(account),placementReply,battleReadyMask,autoResolveEnabled=autoResolveTracking,autoReadyMask,autoResult=lastAutoResult,initiativeEnabled=initiativeTracking,combatActionsEnabled=combatActionsTracking,realtimeWaitEnabled=realtimeWaitTracking,doorActionEnabled=doorActionTracking,containerActionEnabled=containerActionTracking,containerPickupEnabled=containerPickupTracking,containerCombatPickupEnabled=containerCombatPickupTracking,roomViewEnabled=roomViewTracking,sightViewEnabled=owner.sightViewEnabled&&roomViewTracking,coverViewEnabled=owner.coverViewEnabled&&roomViewTracking,gameAimEnabled=gameAimTracking,pathStopEnabled=pathStopTracking,stealthEnabled=stealthTracking,aidEnabled=aidTracking,realtimeAidEnabled=realtimeAidTracking,npcEnabled=npcTracking,realtimeNpcEnabled=realtimeNpcTracking,npcStoryEnabled=npcStoryTracking,rpcEnabled=rpcTracking,rpcSalaryEnabled=rpcSalaryTracking,npc=PublicNpc(account),surrender=PublicSurrender(account),npcBusy=pendingCommand?.Npc!=null,commandBusy=pendingCommand!=null,npcChoice=npcChoiceReply,undergroundEnabled=undergroundTracking,exitOffers=PublicExitOffers(account),withdrawalEnabled=withdrawalTracking,observationSlots=owner.observationEnabled?profiles.Where(p=>p.Account!=account).Select(p=>p.Slot).ToArray():Array.Empty<int>(),round=PublicRound(state),encounter=currentEncounter is {} enc&&enc.World==state.World&&enc.Save==lastSave?enc:null,lootEnabled=lootTracking,moneyEnabled=moneyTracking,command,financeEnabled=financeTracking,transfer,recruitEnabled=recruitTracking,catalogue,hire,contract,commonEnabled=commonTracking,militia,common,creditEnabled=creditTracking,merc,creditReply,rosterEnabled=rosterTracking,rosterPending,roster,rosterRevision=currentRoster?.Revision??0,moveEnabled=moveTracking,move=moveReply,vehicleReservationEnabled=vehicleReservationTracking,vehicles=PublicVehicles(account),alliedLocations,inventoryEnabled=inventoryTracking,inventoryPending,inventoryRevision=currentInventory?.Revision??0,inventory,tradeEnabled=tradeTracking,trade=tradeReply,tradeOffers=tradeTracking?owner.TradeOffers(id,account):null,squadEnabled=squadTracking,squad=squadReply,sectorEntryEnabled=sectorEntryTracking,scene=state.Scene,sectorView=sectorEntryTracking&&tacticalViews.TryGetValue(account,out var sectorFrame)&&sectorFrame.Save==lastSave&&sectorFrame.RosterRev==currentRoster?.Revision?sectorFrame.Sector:null,sectorVisit=sectorReply};}
        }
        bool ShouldRun()
        {
            lock(gate){Prune();RefreshParallelVotes();
                if(present.Count==0){if(emptySince==0)emptySince=clock.ElapsedMilliseconds;}
                else emptySince=0;
                granted=!ShouldHoldDue()&&!(battleEntryTracking&&(currentEncounter?.Stage is "prebattle" or "tactical"))&&pendingCommand is null&&pendingHire is null&&pendingContract is null&&pendingCommon is null&&pendingCredit is null&&pendingMove is null&&pendingTrade is null&&pendingSquad is null&&pendingSector is null&&AllActivePresent&&speeds.Where(x=>IsActive(x.Key)).All(x=>x.Value>0);
                return granted;
            }
        }
        bool IdleTooLong(){lock(gate)return emptySince!=0&&clock.ElapsedMilliseconds-emptySince>15000&&!dirty&&!granted&&state.Phase=="paused"&&state.Paused;}
        long payrollWalletGeneration=-1;string payrollWallet="";
        string PayrollWallet(){
            if(!rpcSalaryTracking)return "";
            if(payrollWalletGeneration==generation)return payrollWallet;
            using var c=owner.Open();using var tx=c.BeginTransaction();
            var wallet=ReadWallet(c,tx,id);
            var expected=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND generation=$g AND epoch=$e",("$id",id),("$g",generation),("$e",epoch)).ExecuteScalar() as string;
            if(expected==null)throw new InvalidDataException("RPC payroll wallet generation.");
            CheckWalletCheckpoint(wallet,generation,expected);
            var accounts=ReadWalletAccounts(c,tx,id,wallet);if(accounts.Length!=2||accounts[0].Slot!=1||accounts[1].Slot!=2)throw new InvalidDataException("RPC payroll wallet slots.");
            int mask=(accounts[0].Active?1:0)|(accounts[1].Active?2:0);
            payrollWallet=FormattableString.Invariant($" {generation} {wallet.Aggregate} {wallet.Treasury} {wallet.Percent} {mask} {accounts[0].Balance} {accounts[1].Balance}");
            payrollWalletGeneration=generation;tx.Commit();return payrollWallet;
        }
        void Pulse(string ipc,bool run)
        {
            var temp=Path.Combine(ipc,"permit.new");var path=Path.Combine(ipc,"permit");
            var budget=PayrollWallet();
            var deadline=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+1500;
            File.WriteAllText(temp,clockTracking&&encounterTracking?FormattableString.Invariant($"{++permitSeq} {(run?1:0)} {(AllActivePresent?1:0)} {deadline} {(run?EffectiveSpeed:0)} {lastSave}{budget}\n"):clockTracking?FormattableString.Invariant($"{++permitSeq} {(run?1:0)} {(AllActivePresent?1:0)} {deadline} {(run?EffectiveSpeed:0)}\n"):(owner.commandEnabled||owner.recruitEnabled)?
                FormattableString.Invariant($"{++permitSeq} {(run?1:0)} {(AllActivePresent?1:0)} {deadline}\n"):
                FormattableString.Invariant($"{++permitSeq} {(run?1:0)} {deadline}\n"));
            File.Move(temp,path,true);
        }
        // Original in-flight movement/dialogue animation may be presented
        // without granting any new command or committing uncommitted state.
        // Never project a changed roster/sector identity against old ownership.
        void ReadTransientProjection(string ipc,uint world,long save){
            if(!multiTracking||!owner.projectionEnabled||world!=state.World||save!=lastSave||currentRoster is not {} roster||roster.Save!=lastSave||pendingCommand is not {} p||
               !(p.Npc!=null||p.Combat!=null||p.Request.Action=="walk")||p.Request.Action=="look")return;
            foreach(var profile in profiles){
                var f=new FileInfo(Path.Combine(ipc,$"tactical-{profile.Slot}"));if(!f.Exists)continue;
                if(f.LinkTarget!=null||f.Length is <=0 or >65536)throw new InvalidDataException("Transient tactical projection size.");
                var frame=ParseTacticalMultiRoof(File.ReadAllText(f.FullName),profile,roster,lastSave,sectorTracking,undergroundTracking,npcStoryTracking,aidTracking,pathStopTracking,rpcSalaryTracking,stealthTracking,doorViewTracking,roomViewTracking,groundViewTracking,containerViewTracking,containerPickupTracking,roofTracking);
                if(frame==null||frame.Sector==null)continue;
                if(!tacticalViews.TryGetValue(profile.Account,out var prior)||prior.Sector==null||!frame.Sector.SequenceEqual(prior.Sector))continue;
                if(frame.Rev<prior.Rev)throw new InvalidDataException("Transient projection rollback.");
                if(frame.Rev>prior.Rev)tacticalViews[profile.Account]=frame;
            }
        }
        void ReadWorker(string ipc)
        {
            lock(gate){
            var path=Path.Combine(ipc,"status");
            if(!File.Exists(path))return;
            if(new FileInfo(path).Length>128)throw new InvalidDataException();
            var t=File.ReadAllText(path).Trim().Split(' ');
            int baseLength=(clockTracking?7:5)+(sectorEntryTracking?1:0);
            if((t.Length!=baseLength&&(!clockTracking||t.Length!=baseLength+1))||t[0] is not ("paused" or "running" or "native-hold" or "checkpoint-pending")||
               !long.TryParse(t[1],NumberStyles.None,CultureInfo.InvariantCulture,out var seq)||seq>permitSeq||
               !uint.TryParse(t[2],NumberStyles.None,CultureInfo.InvariantCulture,out var world)||
               !long.TryParse(t[3],NumberStyles.None,CultureInfo.InvariantCulture,out var save)||save<lastSave||t[4] is not ("0" or "1"))throw new InvalidDataException();
            int compression=0,holdReason=0;
            if(clockTracking&&(!int.TryParse(t[5],NumberStyles.None,CultureInfo.InvariantCulture,out compression)||compression is <0 or >4||!int.TryParse(t[6],NumberStyles.None,CultureInfo.InvariantCulture,out holdReason)||holdReason is <0 or >255))throw new InvalidDataException("Original clock mode.");
            int scene=0;
            if(sectorEntryTracking&&(!int.TryParse(t[baseLength-1],NumberStyles.None,CultureInfo.InvariantCulture,out scene)||scene is <0 or >2))throw new InvalidDataException("Invalid sector scene.");
            int strategicNotice=0;
            if(t.Length==baseLength+1&&(!int.TryParse(t[baseLength],NumberStyles.None,CultureInfo.InvariantCulture,out strategicNotice)||strategicNotice is <0 or >5))throw new InvalidDataException("Invalid strategic notice.");
            var next=new NativeState(t[0],seq,world,save,t[4]=="1",compression,holdReason,scene,strategicNotice);
            if(pendingDue is not null&&!ReadDueResult(ipc,next))return;
            ReadNpcView(ipc,world);ReadSurrenderView(ipc,world);ReadPlacementView(ipc,world);
            if(pendingCommand is not null&&!ReadCommandResult(ipc,save)){ReadTransientProjection(ipc,world,save);return;}
            if(pendingHire is not null&&!ReadHireResult(ipc,save))return;
            if(pendingContract is not null&&!ReadContractResult(ipc,save))return;
            if(pendingCommon is not null&&!ReadCommonResult(ipc,save))return;
            if(pendingCredit is not null&&!ReadCreditResult(ipc,save))return;
            if(pendingMove is not null&&!ReadMoveResult(ipc,save))return;
            if(pendingTrade is not null&&!ReadTradeResult(ipc,save))return;
            if(pendingSquad is not null&&!ReadSquadResult(ipc,save))return;
            if(pendingSector is not null&&!ReadSectorResult(ipc,save,scene))return;
            ReadCreditCatalogue(ipc);
            ReadMilitia(ipc);
            ReadAim(ipc);
            // Native publishes immutable generations before publishing status.
            // Every generation advances the durable ledger once, never on a retry.
            for(var n=lastSave+1;n<=save;n++){
                var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.sav"));
                if(!f.Exists||f.LinkTarget is not null||f.Length is <=0 or >16777216)throw new InvalidDataException();
                var bytes=File.ReadAllBytes(f.FullName);
                var meta=Path.Combine(ipc,$"checkpoint-{n}.world");
                if(new FileInfo(meta).Length>32||!uint.TryParse(File.ReadAllText(meta).Trim(),NumberStyles.None,CultureInfo.InvariantCulture,out var stamp))throw new InvalidDataException();
                var life=ReadLifecycle(ipc,n);bool arrival=life is { Arrivals.Length:>0 };
                var narrative=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.meanwhile"));bool meanwhile=narrative.Exists;NarrativeReceipt? narrativeReceipt=null;
                if(meanwhile){
                    if(!clockTracking||!encounterTracking||narrative.LinkTarget!=null||narrative.Length is <=0 or >80)throw new InvalidDataException("Invalid original meanwhile receipt.");
                    var words=File.ReadAllText(narrative.FullName).Trim().Split(' ');
                    if(words.Length!=3||words[0]!="meanwhile-1"||!uint.TryParse(words[1],out var narrativeWorld)||narrativeWorld!=stamp||!int.TryParse(words[2],out var narrativeId)||narrativeId is <0 or >16)throw new InvalidDataException("Invalid original meanwhile outcome.");
                    narrativeReceipt=ReadNarrativeCheckpoint(ipc,n,stamp,narrativeId);
                }
                var notice=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.strategic-notice"));bool noticeHold=notice.Exists;
                if(noticeHold){
                    if(!clockTracking||!next.Paused||notice.LinkTarget!=null||notice.Length is <=0 or >80)throw new InvalidDataException("Invalid original strategic notice receipt.");
                    var words=File.ReadAllText(notice.FullName).Trim().Split(' ');
                    if(words.Length!=3||words[0]!="strategic-notice-1"||!uint.TryParse(words[1],out var noticeWorld)||noticeWorld!=stamp||!int.TryParse(words[2],out var noticeReason)||noticeReason is <1 or >5||(n==save&&next.StrategicNotice!=noticeReason))throw new InvalidDataException("Invalid original strategic notice outcome.");
                }
                bool originalHold=arrival||meanwhile||noticeHold;
                if(originalHold&&!next.Paused)throw new InvalidDataException("Original transition did not hold at the checkpoint.");
                var remainsDirty=originalHold?n<save:granted||!next.Paused||n<save;
                var g=owner.CommitWorkerCheckpoint(id,epoch,generation,stamp,remainsDirty,bytes,ReadFinanceReceipt(ipc,n),ReadCreditSnapshot(ipc,n),life,narrativeReceipt);
                lock(gate){generation=g;dirty=remainsDirty;}
                lastSave=n;RefreshActiveAccounts();
                if(narrativeReceipt!=null){narrativeLoaded=true;currentNarrative=new(++narrativeRevision,narrativeReceipt.World,narrativeReceipt.Id,false,narrativeReceipt.Lines);}
                if(originalHold){foreach(var k in speeds.Keys.ToArray())speeds[k]=0;granted=false;}
            }
            ReadRoster(ipc);ReadVehicleCatalogue(ipc);ReadInventory(ipc);ReadGround(ipc);ReadEncounter(ipc,next);ReadRound(ipc,next);ReadQuestHistory(ipc,world);ReadNarrativeView(ipc,world);
            foreach(var profile in profiles)
            {
                var f=new FileInfo(Path.Combine(ipc,$"view-{profile.Slot}"));
                if(!f.Exists)continue;
                if(f.Length>128||f.LinkTarget is not null)throw new InvalidDataException();
                var v=File.ReadAllText(f.FullName).Trim().Split(' ').Select(x=>int.Parse(x,CultureInfo.InvariantCulture)).ToArray();
                if(v.Length!=6||v[0]!=profile.Profile||v[1] is <0 or >1||v[2] is <0 or >100||v[3] is <0 or >100||v[4] is <0 or >100||v[5] is <-1 or >127)throw new InvalidDataException();
                lock(gate)ownViews[profile.Account]=new(v[1]==1,v[2],v[3],v[4],v[5]);
                if(owner.projectionEnabled)
                {
                    var projectionPath=new FileInfo(Path.Combine(ipc,$"tactical-{profile.Slot}"));
                    if(projectionPath.Exists)
                    {
                        if(projectionPath.Length>65536||projectionPath.LinkTarget is not null)throw new InvalidDataException();
                        var text=File.ReadAllText(projectionPath.FullName);
                        var frame=multiTracking?ParseTacticalMultiRoof(text,profile,currentRoster,lastSave,sectorTracking,undergroundTracking,npcStoryTracking,aidTracking,pathStopTracking,rpcSalaryTracking,stealthTracking,doorViewTracking,roomViewTracking,groundViewTracking,containerViewTracking,containerPickupTracking,roofTracking):ParseTactical(text,profile,profiles);
                        if(frame==null)continue;
                        lock(gate)
                        {
                            if(tacticalViews.TryGetValue(profile.Account,out var old)&&frame.Rev<old.Rev)throw new InvalidDataException();
                            if(old is null||frame.Rev>old.Rev)tacticalViews[profile.Account]=frame;
                        }
                    }
                }
            }
            ReadExitOffers(ipc);
            lock(gate){state=next;ScheduleDue();}
            }
        }
        async Task Run()
        {
            FileStream? hostLease=null;Process? p=null;string? scratch=null,ipc=null;
            try
            {
                var locks=Directory.CreateDirectory(Path.Combine(owner.statePath,"session-locks")).FullName;
                var hostLock=Path.Combine(locks,id+".host");
                if(File.Exists(hostLock)&&new FileInfo(hostLock).LinkTarget is not null)throw new IOException();
                hostLease=new FileStream(hostLock,FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.ReadWrite);
                if(!OperatingSystem.IsLinux())throw new IOException();
                hostLease.Lock(0,1); // OS releases on parent death; native has its own independent lock.
                var initial=owner.BeginWorker(id,profiles);
                lock(gate){epoch=initial.Epoch;generation=initial.Generation;recovered=initial.Recovered;}
                scratch=Directory.CreateDirectory(Path.Combine(owner.statePath,"session-proof-"+id+"-"+Guid.NewGuid().ToString("N"))).FullName;
                ipc=Directory.CreateDirectory(Path.Combine(scratch,"ipc")).FullName;
                var home=Directory.CreateDirectory(Path.Combine(scratch,"home",".ja2","SavedGames")).FullName;
                File.WriteAllBytes(Path.Combine(home,"CoopSession.sav"),initial.Checkpoint);
                File.WriteAllLines(Path.Combine(ipc,"profiles"),profiles.OrderBy(x=>x.Slot).Select(x=>FormattableString.Invariant($"{x.Slot} {x.Profile}")));
                var psi=new ProcessStartInfo(engine){WorkingDirectory=Path.GetDirectoryName(engine)!,UseShellExecute=false};
                foreach(var arg in new[]{"-gamedir",game,"-window","-nosound"})psi.ArgumentList.Add(arg);
                psi.Environment.Clear();
                psi.Environment["PATH"]="/usr/bin:/bin";
                psi.Environment["HOME"]=Path.Combine(scratch,"home");
                psi.Environment["SC13_SESSION_DIR"]=ipc;
                if(initial.EconomyBalance is int expected){
                    File.WriteAllText(Path.Combine(ipc,"finance-start"),expected.ToString(CultureInfo.InvariantCulture)+"\n");
                    psi.Environment["SC13_SESSION_FINANCE"]="1";financeTracking=true;
                    if(owner.recruitEnabled){
                        File.WriteAllLines(Path.Combine(ipc,"recruits"),initial.Recruits.Select(x=>FormattableString.Invariant($"{x.Profile} {x.Slot} {x.Days} {x.End}")));
                        psi.Environment["SC13_SESSION_RECRUIT"]="1";recruitTracking=true;
                        if(owner.rosterEnabled){psi.Environment["SC13_SESSION_ROSTER"]="1";rosterTracking=true;}
                        if(owner.lifecycleEnabled){psi.Environment["SC13_SESSION_LIFECYCLE"]="1";lifecycleTracking=true;RefreshActiveAccounts();}
                        if(owner.groupsEnabled){psi.Environment["SC13_SESSION_GROUPS"]="1";groupsTracking=true;}
                        if(owner.moveEnabled){psi.Environment["SC13_SESSION_MOVE"]="1";moveTracking=true;}
                        if(owner.clockEnabled){psi.Environment["SC13_SESSION_CLOCK"]="1";clockTracking=true;}
                        if(owner.encounterEnabled){psi.Environment["SC13_SESSION_ENCOUNTER_QUEUE"]="1";encounterTracking=true;}
                        if(owner.battleEntryEnabled){psi.Environment["SC13_SESSION_BATTLE_ENTRY"]="1";battleEntryTracking=true;}
                        if(owner.multiBattleEnabled){psi.Environment["SC13_SESSION_MULTI_ENTRY"]="1";multiBattleTracking=true;}
                        if(owner.groupPlacementEnabled)psi.Environment["SC13_SESSION_GROUP_PLACEMENT_PROOF"]="1";
                        if(owner.manualPlacementEnabled)psi.Environment["SC13_SESSION_MANUAL_PLACEMENT_PROOF"]="1";
                        if(owner.initiativeEnabled){
                            psi.Environment["SC13_SESSION_INITIATIVE"]="1";initiativeTracking=true;
                            File.WriteAllText(Path.Combine(ipc,"initiative-start"),initial.Turns??throw new InvalidDataException("Missing initial initiative."));
                            File.WriteAllText(Path.Combine(ipc,"initiative-seed"),CampaignSeed(id).ToString(CultureInfo.InvariantCulture));
                        }
                        if(owner.inventoryEnabled){psi.Environment["SC13_SESSION_INVENTORY"]="1";inventoryTracking=true;}
                        if(owner.tradeEnabled){psi.Environment["SC13_SESSION_TRADE"]="1";tradeTracking=true;}
                        if(owner.squadEnabled){psi.Environment["SC13_SESSION_SQUADS"]="1";squadTracking=true;}
                        if(owner.vehicleReservationEnabled){psi.Environment["SC13_SESSION_VEHICLE_RESERVATION"]="1";vehicleReservationTracking=true;}
                        if(owner.multiEnabled){psi.Environment["SC13_SESSION_MULTI"]="1";multiTracking=true;}
                        if(owner.doorViewEnabled){psi.Environment["SC13_SESSION_DOOR_VIEW_PROOF"]="1";doorViewTracking=true;}
                        if(owner.roomViewEnabled){psi.Environment["SC13_SESSION_ROOM_VIEW_PROOF"]="1";roomViewTracking=true;}
                        if(owner.sightViewEnabled)psi.Environment["SC13_SESSION_SIGHT_VIEW"]="1";
                        if(owner.groundViewEnabled){psi.Environment["SC13_SESSION_VISIBLE_LOOT_PROOF"]="1";groundViewTracking=true;}
                        if(owner.containerViewEnabled){psi.Environment["SC13_SESSION_CONTAINER_VIEW_PROOF"]="1";containerViewTracking=true;}
                        else psi.Environment.Remove("SC13_SESSION_CONTAINER_VIEW_PROOF");
                        if(owner.motionEnabled){psi.Environment["SC13_SESSION_MOTION"]="1";motionTracking=true;}
                        if(owner.lootEnabled){psi.Environment["SC13_SESSION_LOOT"]="1";lootTracking=true;}
                        if(owner.moneyEnabled){psi.Environment["SC13_SESSION_MONEY"]="1";moneyTracking=true;}
                        if(owner.sectorEnabled){psi.Environment["SC13_SESSION_SECTOR"]="1";sectorTracking=true;}
                        if(owner.sectorEntryEnabled){psi.Environment["SC13_SESSION_SECTOR_ENTRY"]="1";sectorEntryTracking=true;}
                        if(owner.undergroundEnabled){psi.Environment["SC13_SESSION_UNDERGROUND_PROOF"]="1";undergroundTracking=true;}
                        if(owner.combatActionsEnabled){psi.Environment["SC13_SESSION_COMBAT_ACTIONS"]="1";combatActionsTracking=true;}
                        if(owner.roofEnabled){psi.Environment["SC13_SESSION_ROOF_PROOF"]="1";roofTracking=true;}
                        if(owner.doorActionEnabled){psi.Environment["SC13_SESSION_DOOR_ACTION_PROOF"]="1";doorActionTracking=true;}
                        if(owner.containerActionEnabled){psi.Environment["SC13_SESSION_CONTAINER_ACTION_PROOF"]="1";containerActionTracking=true;}
                        else psi.Environment.Remove("SC13_SESSION_CONTAINER_ACTION_PROOF");
                        if(owner.containerPickupEnabled){psi.Environment["SC13_SESSION_CONTAINER_PICKUP_PROOF"]="1";containerPickupTracking=true;}
                        else psi.Environment.Remove("SC13_SESSION_CONTAINER_PICKUP_PROOF");
                        if(owner.containerCombatPickupEnabled){psi.Environment["SC13_SESSION_CONTAINER_COMBAT_PICKUP_PROOF"]="1";containerCombatPickupTracking=true;}
                        else psi.Environment.Remove("SC13_SESSION_CONTAINER_COMBAT_PICKUP_PROOF");
                        if(owner.realtimeWaitEnabled){psi.Environment["SC13_SESSION_REALTIME_WAIT_PROOF"]="1";realtimeWaitTracking=true;}
                        if(owner.gameAimEnabled){psi.Environment["SC13_SESSION_GAME_AIM_PROOF"]="1";gameAimTracking=true;}
                        if(owner.aidEnabled){psi.Environment["SC13_SESSION_AID_PROOF"]="1";aidTracking=true;}
                        if(owner.pathStopEnabled){psi.Environment["SC13_SESSION_PATH_STOP_PROOF"]="1";pathStopTracking=true;}
                        if(owner.stealthEnabled){psi.Environment["SC13_SESSION_STEALTH_PROOF"]="1";stealthTracking=true;}
                        if(owner.realtimeAidEnabled){psi.Environment["SC13_SESSION_REALTIME_AID_PROOF"]="1";realtimeAidTracking=true;}
                        if(owner.npcEnabled){psi.Environment["SC13_SESSION_NPC_PROOF"]="1";npcTracking=true;}
                        if(owner.realtimeNpcEnabled){psi.Environment["SC13_SESSION_REALTIME_NPC_PROOF"]="1";realtimeNpcTracking=true;}
                        if(owner.npcStoryEnabled){psi.Environment["SC13_SESSION_NPC_STORY_PROOF"]="1";npcStoryTracking=true;}
                        if(owner.rpcEnabled){
                            File.WriteAllLines(Path.Combine(ipc,"rpc-owners"),initial.Rpcs.Select(r=>FormattableString.Invariant($"{r.Profile} {r.Slot} {r.Salary}")));
                            psi.Environment["SC13_SESSION_RPC_PROOF"]="1";rpcTracking=true;
                            if(owner.rpcSalaryEnabled){psi.Environment["SC13_SESSION_RPC_PAYROLL"]="1";rpcSalaryTracking=true;}
                        }
                        if(owner.withdrawalEnabled){psi.Environment["SC13_SESSION_WITHDRAWAL_PROOF"]="1";withdrawalTracking=true;}
                        if(owner.finalWithdrawalEnabled){psi.Environment["SC13_SESSION_FINAL_WITHDRAWAL_PROOF"]="1";finalWithdrawalTracking=true;}
                        if(owner.autoResolveEnabled){psi.Environment["SC13_SESSION_AUTORESOLVE"]="1";autoResolveTracking=true;lastAutoResult=owner.LatestAutoResult(id); }
                        if(owner.dueEnabled){psi.Environment["SC13_SESSION_DUE"]="1";dueTracking=true;}
                        if(owner.commonEnabled){psi.Environment["SC13_SESSION_MILITIA"]="1";commonTracking=true;}
                        if(initial.Credit is { } creditState){
                            File.WriteAllText(Path.Combine(ipc,"credit-account-start"),FormattableString.Invariant($"{creditState.Status} {(creditState.Site?1:0)}\n"));
                            File.WriteAllLines(Path.Combine(ipc,"credit-recruits"),creditState.Owners.Select(x=>FormattableString.Invariant($"{x.Profile} {x.Slot} {x.Days} {x.Rate}")+(lifecycleTracking?(x.Controlled?" 1":" 0"):"")));
                            psi.Environment["SC13_SESSION_CREDIT"]="1";creditTracking=true;
                        }
                    }
                }
                psi.Environment["SC13_SESSION_LOCK"]=Path.Combine(locks,id+".native");
                psi.Environment["SDL_VIDEODRIVER"]="dummy";psi.Environment["SDL_RENDER_DRIVER"]="software";psi.Environment["SDL_AUDIODRIVER"]="dummy";
                Pulse(ipc,false);
                p=Process.Start(psi)??throw new IOException();
                while(!shutdown.IsCancellationRequested&&!IdleTooLong())
                {
                    if(p.HasExited||File.Exists(Path.Combine(ipc,"error"))){
                        var failure=new FileInfo(Path.Combine(ipc,"error"));
                        string detail=failure.Exists&&failure.LinkTarget==null&&failure.Length is >0 and <=512?File.ReadAllText(failure.FullName).Trim():"no native reason";
                        throw new IOException("Native worker exited: "+detail);
                    }
                    lock(gate){if(restoring)break;var allow=ShouldRun();
                    if(allow&&!dirty){owner.MarkWorkerDirty(id,epoch);lock(gate)dirty=true;}
                    Pulse(ipc,allow);DispatchDue(ipc);DispatchCommand(ipc);DispatchNpcChoice(ipc);DispatchSurrenderChoice(ipc);DispatchPlacementChoice(ipc);DispatchHire(ipc);DispatchContract(ipc);DispatchCommon(ipc);DispatchCredit(ipc);DispatchMove(ipc);DispatchTrade(ipc);DispatchSquad(ipc);DispatchSector(ipc);ReadWorker(ipc);ServiceSight(ipc);}
                    if(clock.ElapsedMilliseconds>75000&&state.Phase=="starting")throw new IOException("Native startup timeout.");
                    await Task.Delay(150,shutdown);
                }
            }
            catch(OperationCanceledException) when(shutdown.IsCancellationRequested){}
            catch(Exception ex){Console.Error.WriteLine("Cooperative QA worker stopped: "+ex.GetType().Name+": "+ex.Message);lock(gate)failed=true;}
            finally
            {
                lock(gate)granted=false;
                if(p is not null)
                {
                    if(!p.HasExited&&ipc is not null&&!restoring){
                        try{
                            // Revoke first, permit safe checkpoint to become durable.
                            // If native is in a transition, keep its previous committed checkpoint.
                            for(var i=0;i<10&&!p.HasExited;i++){lock(gate){present.Clear();Pulse(ipc,false);}await Task.Delay(150);ReadWorker(ipc);}
                        }catch{}
                        if(!p.HasExited)try{p.Kill(true);}catch{}
                    }
                    if(restoring&&!p.HasExited)try{p.Kill(true);}catch{}
                    try{await p.WaitForExitAsync();}catch{}p.Dispose();
                }
                hostLease?.Dispose();
                // Scratch is private and disposable, not the database or lease files.
                if(scratch is not null)try{Directory.Delete(scratch,true);}catch{}
                lock(gate){finished=true;present.Clear();}
            }
        }
    }
}
