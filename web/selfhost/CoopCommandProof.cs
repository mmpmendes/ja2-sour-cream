using System.Globalization;
using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

// Restricted M1b.4d proof: posture only, no combat, no client authority.
// A command is committed with its immutable native checkpoint or abandoned.
// All request IDs remain scoped to the authenticated campaign member.
sealed partial class CoopLobby
{
    bool commandEnabled;
    sealed record CommandRequest(long Epoch,string? RequestId,long Rev,int Actor,string? Action,int? Grid=null,int? Pocket=null,int? GroundId=null,int? BattleGroup=null,uint? TurnEncounter=null,uint? TurnRound=null,uint? TurnIndex=null,long? TurnGeneration=null,bool? TurnInterrupt=null,int? ContactId=null,int? Direction=null,int? GameAim=null);
    sealed record CommandReply(string? RequestId,string Result,long Generation,[property:System.Text.Json.Serialization.JsonIgnore(Condition=System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]string? Outcome=null);
    sealed record PendingCommand(string Account,CommandRequest Request,long NativeSeq,long Started,bool Sent,LootPlan? Loot=null,int BattleMask=0,CombatPlan? Combat=null,AutoPlan? Auto=null,NpcPlan? Npc=null,ExitPlan? Exit=null);
    static bool ValidCommand(CommandRequest r)
    {
        if(!ValidId(r.RequestId)||r.RequestId!=r.RequestId!.ToLowerInvariant()||r.Epoch<=0||r.Rev<=0||r.Actor is <0 or >=200)return false;
        if(r.GameAim is int aim&&(!IsContactAction(r.Action)||aim is <0 or >4))return false;
        if(r.Action=="exit-grid")return r.Grid is >=0 and <=25599&&r.ContactId==null&&r.Direction==null&&r.Pocket==null&&r.GroundId==null&&r.BattleGroup==null&&r.TurnEncounter==null&&r.TurnRound==null&&r.TurnIndex==null&&r.TurnGeneration is >=0&&r.TurnInterrupt==null;
        if(IsNpcAction(r.Action))return (r.Action=="npc-wait"&&r.Grid==null&&r.ContactId==null||r.Grid is >=0 and <=25599&&r.ContactId is >=1000 and <=1200)&&r.Direction==null&&r.GroundId==null&&r.BattleGroup==null&&r.TurnEncounter==null&&r.TurnRound==null&&r.TurnIndex==null&&r.TurnGeneration is >=0&&r.TurnInterrupt==null&&(r.Action=="npc-letter"?r.Pocket is >=0 and <=18:r.Pocket==null);
        if(IsWithdrawalAction(r.Action))return r.Direction is >=0 and <=3&&r.Grid==null&&r.Pocket==null&&r.GroundId==null&&r.BattleGroup==null&&r.ContactId==null&&r.TurnGeneration is >=0&&(r.Action=="combat-retreat"?r.TurnEncounter is >0&&r.TurnRound is >0&&r.TurnIndex is <=14&&r.TurnInterrupt==false:r.TurnEncounter==null&&r.TurnRound==null&&r.TurnIndex==null&&r.TurnInterrupt==null);
        if(r.Direction!=null)return false;
        bool noItems=r.Pocket==null&&r.GroundId==null&&r.BattleGroup==null;
        bool key=r.TurnEncounter is >0&&r.TurnRound is >0&&r.TurnIndex is <=14&&r.TurnGeneration is >=0&&r.TurnInterrupt!=null;
        bool noTurn=r.TurnEncounter==null&&r.TurnRound==null&&r.TurnIndex==null&&r.TurnGeneration==null&&r.TurnInterrupt==null;
        if(IsReloadAction(r.Action))return (r.Action=="combat-reload"?key:r.TurnEncounter==null&&r.TurnRound==null&&r.TurnIndex==null&&r.TurnGeneration is >=0&&r.TurnInterrupt==null)&&r.Pocket is >=6 and <=18&&r.Grid==null&&r.GroundId==null&&r.BattleGroup==null&&r.ContactId==null;
        if(IsEquipAction(r.Action))return (r.Action=="combat-equip"?key:r.TurnEncounter==null&&r.TurnRound==null&&r.TurnIndex==null&&r.TurnGeneration is >=0&&r.TurnInterrupt==null)&&r.Pocket is >=6 and <=18&&r.Grid==null&&r.GroundId==null&&r.BattleGroup==null&&r.ContactId==null;
        if(r.Action=="end-turn")return key&&noItems&&r.Grid==null&&r.ContactId==null;
        if(IsPathStop(r.Action))return key&&r.TurnInterrupt==false&&noItems&&r.Grid==null&&r.ContactId==null;
        if(IsContainerPickup(r.Action))return r.Grid is >=0 and <=25599&&r.GroundId is >=0 and <=100000&&r.Pocket==null&&r.BattleGroup==null&&r.ContactId==null&&(r.Action=="combat-container-pickup"?key&&r.TurnInterrupt==false:r.TurnEncounter==null&&r.TurnRound==null&&r.TurnIndex==null&&r.TurnGeneration is >=0&&r.TurnInterrupt==null);
        if(IsCombatAction(r.Action)){
            bool validKey=r.Action!.StartsWith("combat-",StringComparison.Ordinal)?key:r.TurnEncounter==null&&r.TurnRound==null&&r.TurnIndex==null&&r.TurnGeneration is >=0&&r.TurnInterrupt==null;
            return validKey&&noItems&&(IsAidAction(r.Action)?r.Grid is >=0 and <=25599&&r.ContactId is >=0 and <200:IsContactAction(r.Action)?r.Grid is >=0 and <=25599&&r.ContactId is >=1000 and <=1200:r.ContactId==null&&((IsRoofClimb(r.Action)||IsCombatWalk(r.Action)||IsDoorAction(r.Action)||IsContainerAction(r.Action)||IsLookAction(r.Action))?r.Grid is >=0 and <=25599:r.Grid==null));
        }
        if(!noTurn||r.ContactId!=null)return false;
        if(r.Action is "battle-enter" or "battle-auto")return r.BattleGroup is >=1 and <=255&&r.Grid==null&&r.Pocket==null&&r.GroundId==null;
        if(r.BattleGroup!=null)return false;
        return r.Action switch{
            "crouch" or "prone" or "stand"=>r.Grid==null&&r.Pocket==null&&r.GroundId==null,
            "walk"=>r.Grid is >=0 and <=25599&&r.Pocket==null&&r.GroundId==null,
            "drop" or "deposit"=>r.Grid==null&&r.Pocket is >=7 and <=18&&r.GroundId==null,
            "pickup"=>r.Grid==null&&r.Pocket is >=7 and <=18&&r.GroundId is >=0 and <=100000,
            _=>false};
    }
    static string CommandKey(CommandRequest r)=>r.Action switch{
        "exit-grid"=>FormattableString.Invariant($"{r.Action}:{r.Grid}:{r.TurnGeneration}"),
        "npc-talk" or "npc-letter" or "npc-wait"=>FormattableString.Invariant($"{r.Action}:{r.Grid}:{r.ContactId}:{r.Pocket}:{r.TurnGeneration}"),
        "combat-retreat" or "battle-retreat"=>FormattableString.Invariant($"{r.Action}:{r.Direction}:{r.TurnEncounter}:{r.TurnRound}:{r.TurnIndex}:{r.TurnGeneration}:{r.TurnInterrupt}"),
        "combat-equip" or "battle-equip" or "combat-reload" or "battle-reload"=>FormattableString.Invariant($"{r.Action}:{r.Pocket}:{r.TurnEncounter}:{r.TurnRound}:{r.TurnIndex}:{r.TurnGeneration}:{r.TurnInterrupt}"),
         "combat-contact"=>FormattableString.Invariant($"{r.Action}:{r.Grid}:{r.ContactId}:{r.TurnEncounter}:{r.TurnRound}:{r.TurnIndex}:{r.TurnGeneration}:{r.TurnInterrupt}")+(r.GameAim is int aim?FormattableString.Invariant($":game-aim:{aim}"):""),
        "combat-aid" or "battle-aid"=>FormattableString.Invariant($"{r.Action}:{r.Grid}:{r.ContactId}:{r.TurnEncounter}:{r.TurnRound}:{r.TurnIndex}:{r.TurnGeneration}:{r.TurnInterrupt}"),
        "container-pickup" or "combat-container-pickup"=>FormattableString.Invariant($"{r.Action}:{r.Grid}:{r.GroundId}:{r.TurnEncounter}:{r.TurnRound}:{r.TurnIndex}:{r.TurnGeneration}:{r.TurnInterrupt}"),
        "roof-walk" or "roof-climb" or "battle-roof-climb" or "combat-roof-climb" or "container-open" or "battle-container-open" or "combat-container-open" or "look" or "combat-look" or "battle-look" or "combat-walk" or "combat-crouch" or "combat-prone" or "combat-stand" or "battle-walk" or "battle-crouch" or "battle-prone" or "battle-stand" or "battle-wait" or "combat-door-open" or "combat-door-close" or "battle-door-open" or "battle-door-close" or "combat-aid-cancel" or "combat-stop-path" or "combat-stealth-on" or "combat-stealth-off" or "battle-stealth-on" or "battle-stealth-off"=>FormattableString.Invariant($"{r.Action}:{r.Grid}:{r.TurnEncounter}:{r.TurnRound}:{r.TurnIndex}:{r.TurnGeneration}:{r.TurnInterrupt}"),
        "end-turn"=>FormattableString.Invariant($"end-turn:{r.TurnEncounter}:{r.TurnRound}:{r.TurnIndex}:{r.TurnGeneration}:{(r.TurnInterrupt==true?1:0)}"),
        "battle-enter" or "battle-auto"=>FormattableString.Invariant($"{r.Action}:{r.BattleGroup}"),
        "walk"=>FormattableString.Invariant($"walk:{r.Grid}"),
        "drop"=>FormattableString.Invariant($"drop:{r.Pocket}"),
        "deposit"=>FormattableString.Invariant($"deposit:{r.Pocket}"),
        "pickup"=>FormattableString.Invariant($"pickup:{r.GroundId}:{r.Pocket}"),_=>r.Action!};
    void CreateCommandLedger(SqliteConnection c)=>Cmd(c,null,"""
        CREATE TABLE IF NOT EXISTS session_command(
          campaign_id TEXT NOT NULL REFERENCES campaign(id),account_id TEXT NOT NULL,
          request_id TEXT NOT NULL,epoch INTEGER NOT NULL,revision INTEGER NOT NULL,
          actor INTEGER NOT NULL,action TEXT NOT NULL,result TEXT NOT NULL,generation INTEGER NOT NULL,
          PRIMARY KEY(campaign_id,account_id,request_id));
        """).ExecuteNonQuery();
    CommandReply? FindCommand(string id,string account,CommandRequest r)
    {
        using var c=Open();
        var combatSql="(SELECT outcome FROM coop_combat_action x WHERE x.campaign_id=session_command.campaign_id AND x.account_id=session_command.account_id AND x.request_id=session_command.request_id)";
        var autoSql="(SELECT outcome FROM coop_auto_result x WHERE x.campaign_id=session_command.campaign_id AND x.account_id=session_command.account_id AND x.request_id=session_command.request_id)";
        var outcome=combatActionsEnabled?(autoResolveEnabled?",COALESCE("+combatSql+","+autoSql+")":","+combatSql):"";
        using var q=Cmd(c,null,"SELECT epoch,revision,actor,action,result,generation"+outcome+" FROM session_command WHERE campaign_id=$id AND account_id=$a AND request_id=$r",
            ("$id",id),("$a",account),("$r",r.RequestId!));
        using var row=q.ExecuteReader();if(!row.Read())return null;
        bool match=row.GetInt64(0)==r.Epoch&&row.GetInt64(1)==r.Rev&&row.GetInt32(2)==r.Actor&&row.GetString(3)==CommandKey(r);
        return new(r.RequestId,match?row.GetString(4):"conflict",row.GetInt64(5),match&&combatActionsEnabled&&!row.IsDBNull(6)?row.GetString(6):null);
    }
    bool BeginCommand(string id,string account,CommandRequest r,long generation,bool alreadyDirty=false,bool readyOnly=false,bool replaceReady=false)
    {
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        if(Convert.ToInt64(Cmd(c,tx,"SELECT count(*) FROM session_command WHERE campaign_id=$id",("$id",id)).ExecuteScalar(),CultureInfo.InvariantCulture)>=4096)return false;
        if(Cmd(c,tx,"UPDATE session_runtime SET dirty=1 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=$d",
            ("$id",id),("$e",r.Epoch),("$g",generation),("$d",alreadyDirty?1:0)).ExecuteNonQuery()!=1)return false;
        if(replaceReady)Cmd(c,tx,"UPDATE session_command SET result='cancelled' WHERE campaign_id=$id AND account_id=$a AND epoch=$e AND generation=$g AND result='ready' AND (action LIKE 'battle-enter:%' OR action LIKE 'battle-auto:%')",("$id",id),("$a",account),("$e",r.Epoch),("$g",generation)).ExecuteNonQuery();
        Cmd(c,tx,"INSERT INTO session_command VALUES($id,$a,$r,$e,$rev,$actor,$op,$result,$g)",
            ("$id",id),("$a",account),("$r",r.RequestId!),("$e",r.Epoch),("$rev",r.Rev),("$actor",r.Actor),("$op",CommandKey(r)),("$result",readyOnly?"ready":"pending"),("$g",generation)).ExecuteNonQuery();
        tx.Commit();return true;
    }
    long FinishCommand(string id,PendingCommand p,long generation,string result,uint world,byte[]? checkpoint,CoopFinanceReceipt? receipt,CreditSnapshot? credit,LifeCheckpoint? life,CombatReceipt? combat=null,AutoReceipt? auto=null,NpcReceipt? npc=null,ExitReceipt? exit=null)
    {
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        var epoch=p.Request.Epoch;
        if(checkpoint is not null){var digest=Convert.ToHexStringLower(SHA256.HashData(checkpoint));CommitRpc(c,tx,id,generation,digest,p,npc);CommitEconomy(c,tx,id,generation,digest,receipt,life,p.Request.Action=="deposit"&&p.Loot is {} l?new CashDeposit(p.Account,l.Pocket.Profile,l.Pocket.Money):null);CommitCredit(c,tx,id,generation,digest,credit);CommitLifecycle(c,tx,id,generation,digest,receipt,life);CommitCombatAction(c,tx,id,generation,digest,p,combat);CommitAutoResolve(c,tx,id,generation,digest,p,auto);CommitNpc(c,tx,id,generation,digest,p,npc);CommitExitGrid(c,tx,id,generation,digest,p,exit);}
        else if(receipt!=null||credit!=null||life!=null)throw new InvalidDataException();
        var count=checkpoint is null?
            Cmd(c,tx,"UPDATE session_runtime SET dirty=$d WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",
                ("$id",id),("$e",epoch),("$g",generation),("$d",p.Request.Action is "battle-enter" or "battle-auto"?1:0)).ExecuteNonQuery():
            Cmd(c,tx,"UPDATE session_runtime SET generation=generation+1,world=$w,hash=$h,checkpoint=$b,dirty=0 WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=1",
                ("$id",id),("$e",epoch),("$g",generation),("$w",(long)world),("$h",Convert.ToHexStringLower(SHA256.HashData(checkpoint))),("$b",checkpoint)).ExecuteNonQuery();
        if(count!=1)throw new IOException("Stale command checkpoint.");
        var committed=checkpoint is null?generation:checked(generation+1);
        if(Cmd(c,tx,"UPDATE session_command SET result=$v,generation=$g WHERE campaign_id=$id AND account_id=$a AND request_id=$r AND epoch=$e AND result='pending'",
            ("$v",result),("$g",committed),("$id",id),("$a",p.Account),("$r",p.Request.RequestId!),("$e",epoch)).ExecuteNonQuery()!=1)
            throw new IOException("Missing pending command.");
        tx.Commit();return committed;
    }
    sealed partial class SessionWorker
    {
        bool financeTracking;
        CoopFinanceReceipt? ReadFinanceReceipt(string ipc,long save)=>financeTracking?
            CoopFinanceReceipt.Read(Path.Combine(ipc,$"checkpoint-{save}.finance")):null;
        PendingCommand? pendingCommand;
        long nativeCommandSeq;
        public CommandReply? CommandStatus(string account,CommandRequest r)
        {
            lock(gate)return owner.FindCommand(id,account,r);
        }
        public CommandReply Submit(string account,CommandRequest request)
        {
            lock(gate){
                if(!ValidCommand(request)||(request.Action=="walk"&&!motionTracking)||(request.Action is "drop" or "pickup"&&!lootTracking)||(request.Action=="deposit"&&!moneyTracking)||(request.Action=="battle-enter"&&!battleEntryTracking)||(request.Action=="battle-auto"&&!autoResolveTracking)||(request.Action=="end-turn"&&!initiativeTracking)||(IsCombatAction(request.Action)&&!combatActionsTracking)||((IsRoofClimb(request.Action)||request.Action=="roof-walk")&&!roofTracking)||(request.Action=="battle-wait"&&!realtimeWaitTracking)||(IsDoorAction(request.Action)&&!doorActionTracking)||(IsContainerAction(request.Action)&&!containerActionTracking)||(IsContainerPickup(request.Action)&&!containerPickupTracking)||(request.Action=="combat-container-pickup"&&!containerCombatPickupTracking)||(request.GameAim!=null&&!gameAimTracking)||(IsPathStop(request.Action)&&!pathStopTracking)||(IsStealthAction(request.Action)&&!stealthTracking)||(request.Action=="battle-aid"&&!realtimeAidTracking)||((IsAidAction(request.Action)||IsAidCancel(request.Action))&&!aidTracking)||(IsWithdrawalAction(request.Action)&&!withdrawalTracking)||(request.Action=="battle-retreat"&&!finalWithdrawalTracking)||(IsNpcAction(request.Action)&&!npcTracking)||(request.Action=="exit-grid"&&!undergroundTracking))return new(request.RequestId,"invalid",generation);
                var existing=owner.FindCommand(id,account,request);
                if(existing is not null)return existing;
                Prune();
                var player=profiles.Single(p=>p.Account==account);
                if(IsCombatAction(request.Action)){
                    var current=currentRound;
                    var turnBased=request.Action!.StartsWith("combat-",StringComparison.Ordinal);
                    bool peaceful=request.Action is "container-open" or "container-pickup" or "look" or "roof-climb" or "roof-walk";
                    if(request.Epoch!=epoch)return new(request.RequestId,"stale-epoch",generation);
                    if(!IsActive(account)||!peaceful&&(current==null||turnBased&&current.Owner!=player.Slot))return new(request.RequestId,"forbidden",generation);
                    if(!AllActivePresent)return new(request.RequestId,"absent",generation);
                    if(pendingCommand!=null||pendingHire!=null||pendingContract!=null||pendingCommon!=null||pendingCredit!=null||pendingMove!=null||pendingTrade!=null||pendingSquad!=null||pendingSector!=null||dirty||granted||failed||finished||!state.Paused||state.Phase!="paused")return new(request.RequestId,"busy",generation);
                    if(request.TurnGeneration!=generation||peaceful&&(state.Scene!=2||currentEncounter?.Stage is "tactical" or "prebattle"||current?.Schedule.Order.Length>0)||!peaceful&&(current==null||current.World!=state.World||current.Save!=lastSave||currentEncounter?.Stage!="tactical"||
                       turnBased&&(current.Schedule.Encounter!=request.TurnEncounter||current.Schedule.Round!=request.TurnRound||current.Schedule.Index!=request.TurnIndex||current.Interrupt!=request.TurnInterrupt)||
                       !turnBased&&current.Schedule.Order.Length!=0))return new(request.RequestId,"stale-view",generation);
                    if(!tacticalViews.TryGetValue(account,out var combatView)||combatView.Sector==null||request.Rev!=combatView.Rev||combatView.Save!=lastSave||combatView.RosterRev!=currentRoster?.Revision)return new(request.RequestId,"stale-view",generation);
                    var actor=combatView.Actors.SingleOrDefault(x=>x.Id==request.Actor&&x.Owner==player.Slot);var personal=combatView.Privates?.SingleOrDefault(x=>x.Profile==request.Actor);
                    if(actor==null||personal==null)return new(request.RequestId,"forbidden",generation);
                    if(actor.Level!=0&&(!roofTracking||actor.Level!=1||!AllowedRoofActorAction(request.Action)))return new(request.RequestId,"unavailable",generation);
                    if(request.Action=="roof-walk"&&(actor.Level!=1||combatView.Sector is not [_,_,0]||personal.Condition is not {} roofMotion||roofMotion.Servicing||roofMotion.Collapsed))return new(request.RequestId,"unavailable",generation);
                    if(IsRoofClimb(request.Action)&&(!roofTracking||combatView.Sector is not [_,_,0]||request.TurnInterrupt==true||personal.Condition is not {} roof||!roof.Available||roof.Servicing||roof.RoofGrid!=request.Grid||roof.RoofCost is not >0||personal.Ap<roof.RoofCost))return new(request.RequestId,"unavailable",generation);
                    // The original MakeSoldierTurn treats its present
                    // direction as a no-op; reject before starting a worker
                    // command, without consuming AP or creating a checkpoint.
                    if(IsLookAction(request.Action)&&(request.Grid is not int lookTarget||lookTarget==actor.Grid||OriginalLookDirection(actor.Grid,lookTarget)==actor.Direction))return new(request.RequestId,"unavailable",generation);
                    if(request.Action=="look"&&(personal.Condition is not {} lookActor||!lookActor.Available||lookActor.Servicing||actor.Level!=0||combatView.Sector is not [_,_,0]||request.Grid is not int lookGrid||Math.Max(Math.Abs(lookGrid%160-actor.Grid%160),Math.Abs(lookGrid/160-actor.Grid/160))!=1))return new(request.RequestId,"unavailable",generation);
                    if(request.Action=="battle-wait"&&(turnBased||personal.Condition is not {} waitActor||!waitActor.Available||waitActor.Servicing))return new(request.RequestId,"unavailable",generation);
                    TacticalDoor? priorDoor=null;
                    TacticalContainer? priorContainer=null;
                    ContainerPickupPlan? pickup=null;
                    if(IsContainerPickup(request.Action)){
                        if(combatView.ContainerItems?.Any(x=>x.Id==request.GroundId&&x.Grid==request.Grid)!=true)return new(request.RequestId,"forbidden",generation);
                        pickup=PlanContainerPickup(request,combatView,actor,personal,player.Slot);if(pickup==null)return new(request.RequestId,"unavailable",generation);
                    }

                    if(IsContainerAction(request.Action)){
                        priorContainer=combatView.Containers?.SingleOrDefault(b=>b.Id==request.Grid);
                        if(priorContainer==null)return new(request.RequestId,"forbidden",generation);
                        if(priorContainer.Open||personal.Condition is not {} ca||!ca.Available||ca.Servicing||actor.Level!=0||combatView.Sector is not [_,_,0]||turnBased&&personal.Ap<3)return new(request.RequestId,"unavailable",generation);
                    }
                    if(IsDoorAction(request.Action)){
                        priorDoor=combatView.Doors?.SingleOrDefault(d=>d.Id==request.Grid);
                        if(priorDoor==null)return new(request.RequestId,"forbidden",generation);
                        if(priorDoor.Open==DoorDesired(request.Action)||personal.Condition is not {} doorActor||!doorActor.Available||doorActor.Servicing)return new(request.RequestId,"unavailable",generation);
                    }
                    if(IsAidCancel(request.Action)&&personal.Condition?.Servicing!=true)return new(request.RequestId,"unavailable",generation);
                    if(IsStealthAction(request.Action)&&(personal.Condition is not {} stealth||!stealth.Available||stealth.Servicing||stealth.Stealth is not bool prior||prior==StealthDesired(request.Action)))return new(request.RequestId,"unavailable",generation);
                    if(IsPathStop(request.Action)&&personal.Condition?.PausedMove!=true)return new(request.RequestId,"unavailable",generation);
                    if(IsContactAction(request.Action)&&!combatView.Actors.Any(t=>t.Id==request.ContactId&&t.Grid==request.Grid&&t.Owner==0&&t.Team!=0&&t.Team!=3&&t.Level==0))return new(request.RequestId,"forbidden",generation);
                    if(IsAidAction(request.Action)&&!combatView.Actors.Any(t=>t.Id==request.ContactId&&t.Grid==request.Grid&&t.Owner>0&&t.Team==0&&t.Level==0))return new(request.RequestId,"forbidden",generation);
                    InventoryFrame? equip=null;
                    if(IsReloadAction(request.Action)){
                        if(personal.Condition is not {} cd||cd.GameRounds!=0||cd.ReloadPocket!=request.Pocket||cd.ReloadCost<=0)return new(request.RequestId,"unavailable",generation);
                        equip=currentInventory;if(equip==null||equip.Save!=lastSave||equip.RosterRev!=currentRoster?.Revision)return new(request.RequestId,"stale-view",generation);
                    }
                    if(IsEquipAction(request.Action)){
                        equip=currentInventory;if(equip==null||equip.Save!=lastSave||equip.RosterRev!=currentRoster?.Revision)return new(request.RequestId,"stale-view",generation);
                        var hand=equip.Entries.SingleOrDefault(e=>e.Profile==request.Actor&&e.Owner==player.Slot&&e.Slot==5);var pocket=equip.Entries.SingleOrDefault(e=>e.Profile==request.Actor&&e.Owner==player.Slot&&e.Slot==request.Pocket);
                        if(hand==null||pocket==null||hand.Count>1||pocket.Count>1||hand.Count+pocket.Count==0)return new(request.RequestId,"unavailable",generation);
                    }
                    WithdrawalPlan? withdrawal=null;
                    if(IsWithdrawalAction(request.Action)){
                        if(currentRoster is not {} roster||currentEncounter?.Active is not {} site||site.Z!=0)return new(request.RequestId,"unavailable",generation);
                        var member=roster.Members.SingleOrDefault(m=>m.Profile==request.Actor&&m.Slot==player.Slot&&m.State=="active"&&!m.Between&&m.X==site.X&&m.Y==site.Y&&m.Z==site.Z&&m.Group>0&&m.Assignment<20);
                        if(member==null)return new(request.RequestId,"unavailable",generation);
                        var group=roster.Members.Where(m=>m.Group==member.Group&&m.State=="active").ToArray();
                        if(group.Length==0||group.Any(m=>m.Slot!=player.Slot||m.Between||m.X!=site.X||m.Y!=site.Y||m.Z!=site.Z||m.Assignment!=member.Assignment||m.Life<15))return new(request.RequestId,"unavailable",generation);
                        bool final=!roster.Members.Any(m=>m.Group!=member.Group&&m.State=="active"&&!m.Between&&m.X==site.X&&m.Y==site.Y&&m.Z==site.Z);
                        if(final&&!finalWithdrawalTracking)return new(request.RequestId,"unavailable",generation);
                        var delta=request.Direction!.Value switch{0=>(0,-1),1=>(1,0),2=>(0,1),_=>(-1,0)};int dx=site.X+delta.Item1,dy=site.Y+delta.Item2;
                        if(dx is <1 or >16||dy is <1 or >16)return new(request.RequestId,"unavailable",generation);
                        withdrawal=new(group,site.X,site.Y,dx,dy,final);
                    }
                    if(!owner.BeginCommand(id,account,request,generation))return new(request.RequestId,"busy",generation);
                    dirty=true;pendingCommand=new(account,request,++nativeCommandSeq,clock.ElapsedMilliseconds,false,Combat:new CombatPlan(actor,personal,state.World,turnBased,equip,withdrawal,priorDoor,priorContainer,pickup));
                    return new(request.RequestId,"pending",generation);
                }
                if(request.Action=="end-turn"){
                    var current=currentRound;
                    var actor=currentRoster?.Members.SingleOrDefault(m=>m.Profile==request.Actor&&m.Slot==player.Slot&&m.State=="active");
                    if(request.Epoch!=epoch)return new(request.RequestId,"stale-epoch",generation);
                    if(!IsActive(account)||actor==null||current==null||current.Owner!=player.Slot)return new(request.RequestId,"forbidden",generation);
                    if(!AllActivePresent)return new(request.RequestId,"absent",generation);
                    if(pendingCommand!=null||pendingHire!=null||pendingContract!=null||pendingCommon!=null||pendingCredit!=null||pendingMove!=null||pendingTrade!=null||pendingSquad!=null||pendingSector!=null||dirty||granted||failed||finished||!state.Paused||state.Phase!="paused")return new(request.RequestId,"busy",generation);
                    if(current.Save!=lastSave||current.World!=state.World||request.Rev!=state.World||
                       current.Schedule.Encounter!=request.TurnEncounter||current.Schedule.Round!=request.TurnRound||current.Schedule.Index!=request.TurnIndex||current.Interrupt!=request.TurnInterrupt||request.TurnGeneration!=generation||
                       currentEncounter?.Stage!="tactical"||currentEncounter.Active is not {} active||actor.Between||actor.X!=active.X||actor.Y!=active.Y||actor.Z!=active.Z)
                       return new(request.RequestId,"stale-view",generation);
                    if(!owner.BeginCommand(id,account,request,generation))return new(request.RequestId,"busy",generation);
                    dirty=true;pendingCommand=new(account,request,++nativeCommandSeq,clock.ElapsedMilliseconds,false);
                    return new(request.RequestId,"pending",generation);
                }
                if(request.Action is "battle-enter" or "battle-auto"){
                    bool auto=request.Action=="battle-auto";
                    var encounter=currentEncounter;
                    var actor=currentRoster?.Members.SingleOrDefault(m=>m.Profile==request.Actor&&m.Slot==player.Slot&&m.State=="active");
                    if(request.Epoch!=epoch)return new(request.RequestId,"stale-epoch",generation);
                    var ownerBit=1<<(player.Slot-1);
                    if(!IsActive(account)||actor==null||encounter==null||((auto?encounter.AutoMask:encounter.EntryMask)&ownerBit)==0)return new(request.RequestId,"forbidden",generation);
                    if(!AllActivePresent)return new(request.RequestId,"absent",generation);
                    if(pendingCommand!=null||pendingHire!=null||pendingContract!=null||pendingCommon!=null||pendingCredit!=null||pendingMove!=null||pendingTrade!=null||pendingSquad!=null||pendingSector!=null||granted||failed||finished||!state.Paused)return new(request.RequestId,"busy",generation);
                    if(encounter.Stage!="prebattle"||encounter.Save!=lastSave||encounter.World!=state.World||request.Rev!=state.World||encounter.Active is not {} active||active.Group!=request.BattleGroup||
                       actor.Between||actor.X!=active.X||actor.Y!=active.Y||actor.Z!=active.Z)return new(request.RequestId,"stale-view",generation);
                    var targetMask=auto?encounter.AutoMask:encounter.EntryMask;
                    if(multiBattleTracking){
                        int priorMask=auto?autoReadyMask:battleReadyMask;
                        if((priorMask&ownerBit)!=0)return new(request.RequestId,"ready",generation);
                        int nextMask=priorMask|ownerBit;
                        if(nextMask!=targetMask){
                            if(!owner.BeginCommand(id,account,request,generation,dirty,readyOnly:true,replaceReady:autoResolveTracking))return new(request.RequestId,"busy",generation);
                            dirty=true;if(auto){autoReadyMask=nextMask;battleReadyMask&=~ownerBit;}else{battleReadyMask=nextMask;autoReadyMask&=~ownerBit;}
                            return new(request.RequestId,"ready",generation);
                        }
                    }
                    if(!owner.BeginCommand(id,account,request,generation,dirty,replaceReady:autoResolveTracking))return new(request.RequestId,"busy",generation);
                    dirty=true;if(auto){autoReadyMask=targetMask;battleReadyMask=0;}else{battleReadyMask=targetMask;autoReadyMask=0;}
                    pendingCommand=new(account,request,++nativeCommandSeq,clock.ElapsedMilliseconds,false,BattleMask:targetMask,Auto:auto?new AutoPlan(state.World,active,targetMask):null);
                    return new(request.RequestId,"pending",generation);
                }
                string? rejected=request.Epoch!=epoch?"stale-epoch":(multiTracking?currentRoster==null||!currentRoster.Members.Any(m=>m.Profile==request.Actor&&m.Slot==player.Slot&&m.State=="active"):request.Actor!=player.Profile)?"forbidden":
                    !IsActive(account)?"forbidden":!AllActivePresent?"absent":pendingCommand is not null||pendingHire is not null||pendingContract is not null||pendingCommon is not null||pendingCredit is not null||pendingMove is not null||pendingTrade is not null||pendingSquad is not null||pendingSector is not null||dirty||granted||failed||finished||!state.Paused||state.Phase!="paused"?"busy":
                    !tacticalViews.TryGetValue(account,out var view)||view.Sector is null||request.Rev!=view.Rev||(multiTracking&&(view.Privates==null||!view.Privates.Any(x=>x.Profile==request.Actor)||view.Save!=lastSave||view.RosterRev!=currentRoster?.Revision))?"stale-view":null;
                if(rejected is not null)return new(request.RequestId,rejected,generation);
                if(request.Action=="exit-grid"){
                    if(request.TurnGeneration!=generation||currentEncounter?.Stage=="tactical"||currentRound?.Schedule.Order.Length>0)return new(request.RequestId,"unavailable",generation);
                    var exit=PlanExitGrid(account,request,tacticalViews[account],player.Slot);if(exit==null)return new(request.RequestId,"unavailable",generation);
                    if(!owner.BeginCommand(id,account,request,generation))return new(request.RequestId,"busy",generation);
                    dirty=true;pendingCommand=new(account,request,++nativeCommandSeq,clock.ElapsedMilliseconds,false,Exit:exit);return new(request.RequestId,"pending",generation);
                }
                // A pending original rebel-guide script owns the first
                // hideout transition. Its own normal walk may trigger that
                // script, so admit it with the same durable NPC scope rather
                // than with the ordinary motion-only checkpoint.
                var local=tacticalViews[account];
                if(npcStoryTracking&&local.Sector is [10,1,0]&&(request.Action=="walk"||IsNpcAction(request.Action))&&
                   owner.PendingRebelGuide(id) is {} guide&&currentRoster?.Members.SingleOrDefault(m=>m.Profile==guide.Profile&&m.State=="active"&&m.Life>=15) is {} guideMember){
                    var acting=currentRoster.Members.SingleOrDefault(m=>m.Profile==request.Actor&&m.Slot==player.Slot&&m.State=="active");
                    if(account!=guide.Account||acting==null||acting.Group!=guideMember.Group||guideMember.Slot!=player.Slot)return new(request.RequestId,"guide-wait",generation);
                    if(request.Action=="walk"){
                        if(currentRound?.Schedule.Order.Length>0||currentEncounter?.Stage=="tactical")return new(request.RequestId,"unavailable",generation);
                        var scoped=PlanNpcWalk(request,local,player.Slot);if(scoped==null)return new(request.RequestId,"unavailable",generation);
                        if(!owner.BeginCommand(id,account,request,generation))return new(request.RequestId,"busy",generation);
                        FinishNpcAction();dirty=true;pendingCommand=new(account,request,++nativeCommandSeq,clock.ElapsedMilliseconds,false,Npc:scoped);return new(request.RequestId,"pending",generation);
                    }
                }
                if(IsNpcAction(request.Action)){
                    if(request.TurnGeneration!=generation||currentRound?.Schedule.Order.Length>0||
                       currentEncounter?.Stage=="tactical"&&(!realtimeNpcTracking||request.Action=="npc-wait"))return new(request.RequestId,"unavailable",generation);
                    var npc=PlanNpc(request,tacticalViews[account],player.Slot);if(npc==null)return new(request.RequestId,"unavailable",generation);
                    if(!owner.BeginCommand(id,account,request,generation))return new(request.RequestId,"busy",generation);
                    FinishNpcAction();dirty=true;pendingCommand=new(account,request,++nativeCommandSeq,clock.ElapsedMilliseconds,false,Npc:npc);return new(request.RequestId,"pending",generation);
                }
                LootPlan? loot=null;
                if(request.Action is "drop" or "pickup" or "deposit"){
                    loot=PlanLoot(request,tacticalViews[account],player.Slot);
                    if(loot==null)return new(request.RequestId,"rejected",generation);
                }
                if(!owner.BeginCommand(id,account,request,generation))return new(request.RequestId,"busy",generation);
                dirty=true;
                pendingCommand=new(account,request,++nativeCommandSeq,clock.ElapsedMilliseconds,false,loot);
                return new(request.RequestId,"pending",generation);
            }
        }
        void DispatchCommand(string ipc)
        {
            if(pendingCommand is not { } p)return;
            if((p.Request.Action is "battle-enter" or "battle-auto" or "end-turn" or "walk"||p.Combat!=null||p.Npc!=null||p.Exit!=null)&&!AllActivePresent){pendingCommand=p with {Started=clock.ElapsedMilliseconds};return;}
            if(surrenderOffer!=null||placementOffer!=null){pendingCommand=p with {Started=clock.ElapsedMilliseconds};return;}
            if(clock.ElapsedMilliseconds-p.Started>(p.Request.Action is "end-turn" or "battle-auto"||p.Combat!=null||p.Npc!=null||p.Exit!=null?125000:p.Request.Action=="battle-enter"?60000:p.Request.Action=="walk"?100000:8000))throw new IOException("Command timed out.");
            if(p.Sent)return;
            var slot=profiles.Single(x=>x.Account==p.Account).Slot;
            var temp=Path.Combine(ipc,"command.new");
            var suffix=p.Npc is {} npc?FormattableString.Invariant($" {p.Request.Grid??-1} {p.Request.ContactId??-1}")+(npc.Letter is {} letter?FormattableString.Invariant($" {letter.Slot} {npc.Inventory.Revision} {letter.Fingerprint}\n"):"\n"):
                p.Loot is { } loot?FormattableString.Invariant($" {p.Request.Pocket} {p.Request.GroundId??-1} {loot.Inventory.Revision} {loot.Ground.Revision} {loot.Fingerprint}\n"):
                p.Combat is {} action?(IsContainerPickup(p.Request.Action)?FormattableString.Invariant($" {p.Request.Grid} {p.Request.GroundId}"):IsWithdrawalAction(p.Request.Action)?FormattableString.Invariant($" {p.Request.Direction}"):(IsEquipAction(p.Request.Action)||IsReloadAction(p.Request.Action))?FormattableString.Invariant($" {p.Request.Pocket}"):(IsContactAction(p.Request.Action)||IsAidAction(p.Request.Action))?FormattableString.Invariant($" {p.Request.Grid} {p.Request.ContactId}"):(IsRoofClimb(p.Request.Action)||IsCombatWalk(p.Request.Action)||IsDoorAction(p.Request.Action)||IsContainerAction(p.Request.Action)||IsLookAction(p.Request.Action))?FormattableString.Invariant($" {p.Request.Grid}"):"")+(action.TurnBased?FormattableString.Invariant($" {p.Request.TurnEncounter} {p.Request.TurnRound} {p.Request.TurnIndex} {(p.Request.TurnInterrupt==true?1:0)}"):"")+(gameAimTracking&&IsContactAction(p.Request.Action)?FormattableString.Invariant($" {p.Request.GameAim??-1}"):"")+"\n":
                p.Request.TurnEncounter is uint encounter?FormattableString.Invariant($" {encounter} {p.Request.TurnRound} {p.Request.TurnIndex} {(p.Request.TurnInterrupt==true?1:0)}\n"):
                p.Request.BattleGroup is int bg?(multiBattleTracking?FormattableString.Invariant($" {bg} {p.BattleMask}\n"):FormattableString.Invariant($" {bg}\n")):
                p.Request.Grid is int grid?FormattableString.Invariant($" {grid}\n"):"\n";
            var nativeAction=p.Npc!=null&&p.Request.Action=="walk"?"npc-walk":p.Request.Action;
            File.WriteAllText(temp,FormattableString.Invariant($"{p.NativeSeq} {slot} {p.Request.Actor} {p.Request.Rev} {nativeAction}")+suffix);
            File.Move(temp,Path.Combine(ipc,"command"),true);
            pendingCommand=p with {Sent=true};
        }
        bool ReadCommandResult(string ipc,long save)
        {
            var p=pendingCommand!;
            var f=new FileInfo(Path.Combine(ipc,"command-result"));
            if(!f.Exists)return false;
            if(f.Length>128||f.LinkTarget is not null)throw new InvalidDataException();
            var parts=File.ReadAllText(f.FullName).Trim().Split(' ');
            if(parts.Length!=3||!long.TryParse(parts[0],NumberStyles.None,CultureInfo.InvariantCulture,out var seq)||
               !long.TryParse(parts[2],NumberStyles.None,CultureInfo.InvariantCulture,out var n))throw new InvalidDataException();
            if(seq<p.NativeSeq)return false;
            if(seq!=p.NativeSeq||parts[1] is not ("applied" or "unchanged" or "rejected")||n!=lastSave+(parts[1]=="applied"?1:0))throw new InvalidDataException();
            if(save<n)return false;
            if(save!=n)throw new InvalidDataException();
            byte[]? data=null;uint world=0;
            if(parts[1]=="applied"){
                var checkpoint=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.sav"));
                if(!checkpoint.Exists||checkpoint.LinkTarget is not null||checkpoint.Length is <=0 or >16777216)throw new InvalidDataException();
                data=File.ReadAllBytes(checkpoint.FullName);
                ValidateLootCheckpoint(ipc,n,p);
                var meta=new FileInfo(Path.Combine(ipc,$"checkpoint-{n}.world"));
                if(!meta.Exists||meta.LinkTarget is not null||meta.Length>32||
                   !uint.TryParse(File.ReadAllText(meta.FullName).Trim(),NumberStyles.None,CultureInfo.InvariantCulture,out world))throw new InvalidDataException();
            }
            var life=data is null?null:ReadLifecycle(ipc,n);
            var combat=data is null?null:ReadCombatReceipt(ipc,n,p,world,life);
            var auto=data is null?null:ReadAutoReceipt(ipc,n,p,world);
            var npc=data is null?null:ReadNpcReceipt(ipc,n,p,world,life);
            var exit=data is null?null:ReadExitReceipt(ipc,n,p,world,life);
            generation=owner.FinishCommand(id,p,generation,parts[1],world,data,data is null?null:ReadFinanceReceipt(ipc,n),data is null?null:ReadCreditSnapshot(ipc,n),life,combat,auto,npc,exit);
            if(p.Npc!=null)FinishNpcAction();
            ClearSurrender();
            if(auto!=null)lastAutoResult=auto;
            RefreshActiveAccounts();dirty=(p.Request.Action is "battle-enter" or "battle-auto")&&data==null;if(p.Request.Action is "battle-enter" or "battle-auto"){if(data==null){battleReadyMask=0;autoReadyMask=0;}foreach(var key in speeds.Keys.ToArray())speeds[key]=0;granted=false;}lastSave=n;pendingCommand=null;return true;
        }
    }
}
