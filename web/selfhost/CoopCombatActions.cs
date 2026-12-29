using Microsoft.Data.Sqlite;

// Actual native action result (original path/stance and AP), not a client
// simulation. The receipt is bound to the exact original checkpoint.
sealed partial class CoopLobby
{
    bool combatActionsEnabled,realtimeWaitEnabled,doorActionEnabled,containerActionEnabled,containerPickupEnabled,containerCombatPickupEnabled,gameAimEnabled,pathStopEnabled,stealthEnabled,withdrawalEnabled,finalWithdrawalEnabled;
    sealed record WithdrawalPlan(RosterMember[] Group,int X,int Y,int DestX,int DestY,bool Final);
    sealed record CombatPlan(TacticalActor Actor,TacticalPrivate Private,uint World,bool TurnBased,InventoryFrame? BeforeInventory=null,WithdrawalPlan? Withdrawal=null,TacticalDoor? DoorBefore=null,TacticalContainer? ContainerBefore=null,ContainerPickupPlan? ContainerPickup=null);
    sealed record CombatReceipt(int Profile,string Kind,int Target,int BeforeGrid,int BeforeAP,int BeforeHeight,
        int AfterGrid,int AfterAP,int AfterHeight,string Outcome,uint World);
    static bool IsCombatAction(string? action)=>IsContainerAction(action)||IsContainerPickup(action)||action is "look" or "combat-look" or "battle-look" or "combat-walk" or "combat-crouch" or "combat-prone" or "combat-stand" or "battle-walk" or "battle-crouch" or "battle-prone" or "battle-stand" or "battle-wait" or "combat-door-open" or "combat-door-close" or "battle-door-open" or "battle-door-close" or "combat-contact" or "combat-equip" or "battle-equip" or "combat-reload" or "battle-reload" or "combat-aid" or "battle-aid" or "combat-aid-cancel" or "combat-stop-path" or "combat-stealth-on" or "combat-stealth-off" or "battle-stealth-on" or "battle-stealth-off" or "combat-retreat" or "battle-retreat";
    static bool IsContainerPickup(string? action)=>action is "container-pickup" or "combat-container-pickup";
    static bool IsContainerAction(string? action)=>action is "container-open" or "battle-container-open" or "combat-container-open";
    static bool IsDoorAction(string? action)=>action is "combat-door-open" or "combat-door-close" or "battle-door-open" or "battle-door-close";
    static bool DoorDesired(string? action)=>action?.EndsWith("-open",StringComparison.Ordinal)==true;
    static bool IsWithdrawalAction(string? action)=>action is "combat-retreat" or "battle-retreat";
    static bool IsAidAction(string? action)=>action is "combat-aid" or "battle-aid";
    static bool IsAidCancel(string? action)=>action=="combat-aid-cancel";
    static bool IsStealthAction(string? action)=>action is "combat-stealth-on" or "combat-stealth-off" or "battle-stealth-on" or "battle-stealth-off";
    static bool StealthDesired(string? action)=>action is "combat-stealth-on" or "battle-stealth-on";
    static bool IsPathStop(string? action)=>action=="combat-stop-path";
    static bool IsReloadAction(string? action)=>action is "combat-reload" or "battle-reload";
    static bool IsEquipAction(string? action)=>action is "combat-equip" or "battle-equip";
    static bool IsContactAction(string? action)=>action=="combat-contact";
    static bool IsCombatWalk(string? action)=>action is "combat-walk" or "battle-walk";
    static bool IsLookAction(string? action)=>action is "look" or "combat-look" or "battle-look";
    void CreateCombatActionLedger(SqliteConnection c)=>Cmd(c,null,"""
        CREATE TABLE IF NOT EXISTS coop_combat_action(
          campaign_id TEXT NOT NULL,account_id TEXT NOT NULL,request_id TEXT NOT NULL,
          generation INTEGER NOT NULL,checkpoint_hash TEXT NOT NULL,profile INTEGER NOT NULL,kind TEXT NOT NULL,
          target INTEGER NOT NULL,before_grid INTEGER NOT NULL,before_ap INTEGER NOT NULL,before_height INTEGER NOT NULL,
          after_grid INTEGER NOT NULL,after_ap INTEGER NOT NULL,after_height INTEGER NOT NULL,outcome TEXT NOT NULL,world INTEGER NOT NULL,
          PRIMARY KEY(campaign_id,account_id,request_id),
          FOREIGN KEY(campaign_id,account_id,request_id) REFERENCES session_command(campaign_id,account_id,request_id));
        """).ExecuteNonQuery();
    void CommitCombatAction(SqliteConnection c,SqliteTransaction tx,string id,long generation,string hash,PendingCommand p,CombatReceipt? receipt)
    {
        if(p.Combat is null){if(receipt!=null)throw new InvalidDataException("Unexpected combat receipt.");return;}
        if(!combatActionsEnabled||receipt is null)throw new InvalidDataException("Missing combat receipt.");
        Cmd(c,tx,"INSERT INTO coop_combat_action VALUES($id,$a,$r,$g,$h,$p,$k,$t,$bg,$ba,$bh,$ag,$aa,$ah,$o,$w)",
          ("$id",id),("$a",p.Account),("$r",p.Request.RequestId!),("$g",checked(generation+1)),("$h",hash),
          ("$p",receipt.Profile),("$k",receipt.Kind),("$t",receipt.Target),("$bg",receipt.BeforeGrid),("$ba",receipt.BeforeAP),("$bh",receipt.BeforeHeight),
          ("$ag",receipt.AfterGrid),("$aa",receipt.AfterAP),("$ah",receipt.AfterHeight),("$o",receipt.Outcome),("$w",(long)receipt.World)).ExecuteNonQuery();
    }
    sealed partial class SessionWorker
    {
        bool combatActionsTracking,realtimeWaitTracking,doorActionTracking,containerActionTracking,containerPickupTracking,containerCombatPickupTracking,gameAimTracking,pathStopTracking,stealthTracking,withdrawalTracking,finalWithdrawalTracking;
        CombatReceipt? ReadCombatReceipt(string ipc,long save,PendingCommand p,uint world,LifeCheckpoint? life)
        {
            if(p.Combat is not {} plan)return null;
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.action"));
            if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >512)throw new InvalidDataException("Missing combat action receipt.");
            var x=File.ReadAllText(f.FullName).Trim().Split(' ');
            if(x.Length!=13||x[0]!="combat-action-1"||!long.TryParse(x[1],out var seq)||seq!=p.NativeSeq||
               !uint.TryParse(x[12],out var stamp)||stamp!=world||world!=plan.World)throw new InvalidDataException("Invalid combat action receipt.");
            var r=new CombatReceipt(IntField(x[2],0,199),x[3],IntField(x[4],0,25599),IntField(x[5],0,25599),IntField(x[6],-128,127),IntField(x[7],0,15),
                IntField(x[8],-1,25599),IntField(x[9],-128,127),IntField(x[10],-1,15),x[11],stamp);
            int target=IsStealthAction(p.Request.Action)?(StealthDesired(p.Request.Action)?1:0):IsAidCancel(p.Request.Action)||IsPathStop(p.Request.Action)||p.Request.Action=="battle-wait"?0:IsWithdrawalAction(p.Request.Action)?p.Request.Direction!.Value:(IsEquipAction(p.Request.Action)||IsReloadAction(p.Request.Action))?p.Request.Pocket!.Value:(IsContactAction(p.Request.Action)||IsAidAction(p.Request.Action))?p.Request.ContactId!.Value:(IsCombatWalk(p.Request.Action)||IsDoorAction(p.Request.Action)||IsContainerAction(p.Request.Action)||IsContainerPickup(p.Request.Action)||IsLookAction(p.Request.Action))?p.Request.Grid!.Value:p.Request.Action!.EndsWith("prone",StringComparison.Ordinal)?1:p.Request.Action!.EndsWith("crouch",StringComparison.Ordinal)?3:6;
            if(r.Profile!=p.Request.Actor||r.Kind!=p.Request.Action||r.Target!=target||r.BeforeGrid!=plan.Actor.Grid||r.BeforeAP!=plan.Private.Ap||r.BeforeHeight!=plan.Actor.Height||
               r.Outcome is not ("complete" or "stopped" or "interrupted" or "lost" or "withdrawn" or "withdrawn-final" or "confirmation-required"))throw new InvalidDataException("Combat action mismatch.");
            if(IsWithdrawalAction(r.Kind)){
                if(!withdrawalTracking||r.AfterGrid!=-1||r.AfterAP!=-1||r.AfterHeight!=-1||plan.Withdrawal is not {} retreat||life==null||r.Outcome!=(retreat.Final?"withdrawn-final":"withdrawn")||retreat.Final&&!finalWithdrawalTracking)throw new InvalidDataException("Invalid owned withdrawal receipt.");
                var actual=life.Frame.Members;
                foreach(var prior in retreat.Group){
                    var now=actual.SingleOrDefault(m=>m.Profile==prior.Profile);
                    if(now==null||now.Slot!=prior.Slot||now.Group!=prior.Group||now.Assignment!=prior.Assignment||now.State!="active"||now.Z!=0||
                       (now.Between?(now.X!=retreat.X||now.Y!=retreat.Y||now.NextX!=retreat.DestX||now.NextY!=retreat.DestY||now.Eta<=world/60):(now.X!=retreat.DestX||now.Y!=retreat.DestY)))throw new InvalidDataException("Original squad did not withdraw to the requested adjacent sector.");
                }
                if(actual.Any(m=>m.Group!=retreat.Group[0].Group&&m.State=="active"&&!m.Between&&m.X==retreat.X&&m.Y==retreat.Y&&m.Z==0)==retreat.Final)throw new InvalidDataException("Unexpected remaining groups after withdrawal.");
                return r;
            }
            if(r.Outcome is "withdrawn" or "withdrawn-final")throw new InvalidDataException("Unexpected withdrawal outcome.");
            if(r.Kind=="look"&&(r.Outcome!="complete"||plan.TurnBased||r.AfterGrid!=r.BeforeGrid||r.AfterAP!=r.BeforeAP||r.AfterHeight!=r.BeforeHeight))throw new InvalidDataException("Peaceful original look changed actor or failed.");
            if(r.Outcome=="confirmation-required"&&(!gameAimTracking||!IsContactAction(r.Kind)||r.BeforeGrid!=r.AfterGrid||r.BeforeAP!=r.AfterAP||r.BeforeHeight!=r.AfterHeight))
                throw new InvalidDataException("Invalid original game warning receipt.");
            if(r.Outcome=="lost"){
                if(r.AfterGrid!=-1||r.AfterHeight!=-1||r.AfterAP!=-1||life?.Frame.Members.Any(m=>m.Profile==r.Profile&&m.State=="active")!=false)throw new InvalidDataException("Unreconciled lost actor.");
            }else{
                if(r.AfterGrid<0||r.AfterHeight<0||life?.Frame.Members.Any(m=>m.Profile==r.Profile&&m.Slot==plan.Actor.Owner&&m.State=="active")!=true)throw new InvalidDataException("Unreconciled combat actor.");
                if(r.Outcome=="complete"&&(!IsContactAction(r.Kind)&&!IsEquipAction(r.Kind)&&!IsAidAction(r.Kind)&&!IsAidCancel(r.Kind)&&!IsPathStop(r.Kind)&&!IsStealthAction(r.Kind)&&!IsReloadAction(r.Kind)&&!IsDoorAction(r.Kind)&&!IsContainerAction(r.Kind)&&!IsContainerPickup(r.Kind)&&!IsLookAction(r.Kind)&&r.Kind!="battle-wait"&&(IsCombatWalk(r.Kind)?r.AfterGrid!=target:r.AfterHeight!=target)))throw new InvalidDataException("Original action did not reach target.");
                if(IsLookAction(r.Kind)&&r.Outcome=="complete"&&(r.AfterGrid!=r.BeforeGrid||r.AfterHeight!=r.BeforeHeight||r.AfterAP>r.BeforeAP))throw new InvalidDataException("Original look action changed position or gained AP.");
                if(IsAidAction(r.Kind)&&r.Outcome=="complete"&&(r.AfterGrid!=r.BeforeGrid||plan.TurnBased&&r.AfterAP>r.BeforeAP))throw new InvalidDataException("Original adjacent aid moved or gained AP.");
                if(IsAidCancel(r.Kind)&&r.Outcome=="complete"&&(r.AfterGrid!=r.BeforeGrid||r.AfterAP!=r.BeforeAP))throw new InvalidDataException("Original aid cancellation changed grid or AP.");
                if(plan.TurnBased&&!IsEquipAction(r.Kind)&&!IsAidAction(r.Kind)&&!IsAidCancel(r.Kind)&&!IsPathStop(r.Kind)&&!IsStealthAction(r.Kind)&&r.Outcome=="complete"&&r.AfterAP>=r.BeforeAP)throw new InvalidDataException("Original action consumed no AP.");
            }
            if(IsStealthAction(r.Kind)&&(!stealthTracking||plan.Private.Condition?.Stealth is not bool priorStealth||priorStealth==StealthDesired(r.Kind)||r.Outcome!="complete"||r.BeforeGrid!=r.AfterGrid||r.BeforeAP!=r.AfterAP||r.BeforeHeight!=r.AfterHeight))
                throw new InvalidDataException("Invalid original stealth receipt.");
            if(r.Kind=="battle-wait"&&(!realtimeWaitTracking||plan.TurnBased||r.Outcome is not ("complete" or "interrupted" or "lost")))throw new InvalidDataException("Invalid original realtime wait receipt.");
            if(IsDoorAction(r.Kind)){
                if(!doorActionTracking||plan.DoorBefore is not {} prior||prior.Id!=r.Target||prior.Open==DoorDesired(r.Kind))throw new InvalidDataException("Invalid door action plan.");
                var file=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.door-action"));
                if(!file.Exists||file.LinkTarget!=null||file.Length is <=0 or >128)throw new InvalidDataException("Original door action receipt missing.");
                var q=File.ReadAllText(file.FullName).Trim().Split(' ');
                if(q.Length!=7||q[0]!="door-action-1"||!long.TryParse(q[1],out var serial)||serial!=p.NativeSeq||
                   IntField(q[2],0,199)!=r.Profile||IntField(q[3],0,25599)!=r.Target||IntField(q[4],0,1)!=(prior.Open?1:0)||
                   !uint.TryParse(q[6],out var dw)||dw!=world)throw new InvalidDataException("Original door action mismatch.");
                int after=IntField(q[5],-1,1);
                if(r.Outcome=="complete"&&(after!=(DoorDesired(r.Kind)?1:0)||r.AfterGrid!=r.BeforeGrid||plan.TurnBased&&r.AfterAP>=r.BeforeAP))
                    throw new InvalidDataException("Original door did not change as requested.");
                if(r.Outcome=="stopped"&&after==(DoorDesired(r.Kind)?1:0))throw new InvalidDataException("Inconsistent original door result.");
            }
            if(IsContainerAction(r.Kind)){
                if(!containerActionTracking||plan.ContainerBefore is not {} prior||prior.Id!=r.Target||prior.Open)throw new InvalidDataException("Invalid container action plan.");
                var f2=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.container-action"));
                if(!f2.Exists||f2.LinkTarget!=null||f2.Length is <=0 or >128)throw new InvalidDataException("Original container receipt missing.");
                ValidateContainerReceipt(File.ReadAllText(f2.FullName),p.NativeSeq,r.Profile,r.Target,world,r.Outcome,r.BeforeGrid,r.AfterGrid,r.BeforeAP,r.AfterAP,plan.TurnBased);
            }
            if(IsContainerPickup(r.Kind))ValidateContainerPickupCheckpoint(ipc,save,p,r,world,life);
            if(IsPathStop(r.Kind)&&(!pathStopTracking||!plan.TurnBased||plan.Private.Condition?.PausedMove!=true||r.Outcome!="complete"||r.BeforeGrid!=r.AfterGrid||r.BeforeAP!=r.AfterAP||r.BeforeHeight!=r.AfterHeight))
                throw new InvalidDataException("Invalid original paused path cancellation receipt.");
            if(p.Request.GameAim is int clicked){
                if(!gameAimTracking||r.Kind!="combat-contact")throw new InvalidDataException("Unexpected original game UI choice.");
                var aim=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.game-aim"));
                if(!aim.Exists||aim.LinkTarget!=null||aim.Length is <=0 or >128)throw new InvalidDataException("Original game action option receipt missing.");
                var q=File.ReadAllText(aim.FullName).Trim().Split(' ');
                if(q.Length!=7||q[0]!="game-aim-1"||!long.TryParse(q[1],out var serial)||serial!=p.NativeSeq||
                   IntField(q[2],0,199)!=r.Profile||IntField(q[3],1000,1200)!=r.Target||IntField(q[4],0,4)!=clicked||
                   IntField(q[5],1,127)>r.BeforeAP||!uint.TryParse(q[6],out var aw)||aw!=world)throw new InvalidDataException("Original game action option mismatch.");
            }
            if(r.Kind=="battle-aid"&&r.Outcome=="complete"&&(life?.Aid==null||!life.Aid.Any(a=>a.Giver==r.Profile&&a.Target==target&&a.GiverSlot==plan.Actor.Owner)))
                throw new InvalidDataException("Missing original realtime aid effect.");
            if(IsReloadAction(r.Kind)){
                if(r.Outcome!="complete"||r.AfterGrid!=r.BeforeGrid||plan.BeforeInventory is not {} priorReload||plan.Private.Condition is not {} condition||condition.GameRounds!=0||condition.ReloadPocket!=target||condition.ReloadCost<=0||
                   r.AfterAP!=(plan.TurnBased?r.BeforeAP-condition.ReloadCost:r.BeforeAP)||life==null)throw new InvalidDataException("Invalid original game reload receipt.");
                var receiptFile=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.reload"));if(!receiptFile.Exists||receiptFile.LinkTarget!=null||receiptFile.Length is <=0 or >128)throw new InvalidDataException("Missing original game reload conservation.");
                var q=File.ReadAllText(receiptFile.FullName).Trim().Split(' ');if(q.Length!=8||q[0]!="reload-1"||!long.TryParse(q[1],out var rs)||rs!=p.NativeSeq||IntField(q[2],0,199)!=r.Profile||IntField(q[3],0,18)!=target||!uint.TryParse(q[7],out var reloadWorld)||reloadWorld!=world)throw new InvalidDataException("Invalid original game reload conservation.");
                int loaded=IntField(q[4],1,255),sourceBefore=IntField(q[5],1,2040),sourceAfter=IntField(q[6],0,2040);if(loaded+sourceAfter!=sourceBefore)throw new InvalidDataException("Original game ammo not conserved.");
                var actual=ReadInventoryCheckpoint(ipc,save,life.Frame).Entries;
                bool Other(InventoryEntry e)=>e.Profile!=r.Profile||(e.Slot!=5&&e.Slot!=target);
                if(!priorReload.Entries.Where(Other).SequenceEqual(actual.Where(Other)))throw new InvalidDataException("Reload changed unrelated inventory.");
                var handBefore=priorReload.Entries.Single(e=>e.Profile==r.Profile&&e.Slot==5);var handAfter=actual.Single(e=>e.Profile==r.Profile&&e.Slot==5);var sourcePrior=priorReload.Entries.Single(e=>e.Profile==r.Profile&&e.Slot==target);var sourceNow=actual.Single(e=>e.Profile==r.Profile&&e.Slot==target);
                if(handBefore.Item!=handAfter.Item||handBefore.Count!=handAfter.Count||sourceNow.Owner!=sourcePrior.Owner||sourceNow.Item!=0&&sourceNow.Item!=sourcePrior.Item)throw new InvalidDataException("Original reload item changed ownership.");
            }
            if(IsEquipAction(r.Kind)){
                if(r.Outcome!="complete"||r.BeforeAP!=r.AfterAP||r.BeforeGrid!=r.AfterGrid||r.BeforeHeight!=r.AfterHeight||plan.BeforeInventory is not {} prior||life==null)throw new InvalidDataException("Invalid own inventory swap.");
                var actual=ReadInventoryCheckpoint(ipc,save,life.Frame).Entries;
                var expected=prior.Entries.Select(e=>e.Profile==r.Profile&&e.Slot==5?e with {Slot=target}:e.Profile==r.Profile&&e.Slot==target?e with {Slot=5}:e).OrderBy(e=>e.Profile).ThenBy(e=>e.Slot);
                if(!actual.SequenceEqual(expected))throw new InvalidDataException("Own inventory swap did not conserve exact objects.");
            }
            return r;
        }
    }
}
