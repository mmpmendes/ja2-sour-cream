// Initial explicit singleton ordinary container pickup, peaceful only.
// Native L rows expose only currently observed open-container contents;
// the original autoplace chooses the destination, never the web client.
sealed partial class CoopLobby
{
    sealed record ContainerPickupPlan(InventoryFrame Inventory,GroundFrame Ground,RosterFrame Roster,GroundEntry Item);
    sealed partial class SessionWorker
    {
        ContainerPickupPlan? PlanContainerPickup(CommandRequest r,TacticalFrame view,TacticalActor actor,TacticalPrivate personal,int slot){
            if(!containerPickupTracking||r.Action=="combat-container-pickup"&&(!containerCombatPickupTracking||personal.Ap<3||r.TurnInterrupt!=false)||personal.Condition is not {} condition||!condition.Available||condition.Servicing||actor.Level!=0||view.Sector is not [_,_,0]||
               currentRoster is not {} roster||currentInventory is not {} inv||currentGround is not {} ground||!ground.Available||
               roster.Save!=lastSave||inv.Save!=lastSave||ground.Save!=lastSave||inv.RosterRev!=roster.Revision||ground.RosterRev!=roster.Revision||
               view.Containers?.Any(b=>b.Id==r.Grid&&b.Open)!=true)return null;
            var visible=view.ContainerItems?.SingleOrDefault(x=>x.Id==r.GroundId&&x.Grid==r.Grid);
            var item=ground.Entries.SingleOrDefault(x=>x.Id==r.GroundId);
            if(visible==null||item==null||item.Grid!=visible.Grid||item.Item!=visible.Item||item.Count!=1||item.Level!=0||item.Visible!=1||item.Money!=0||
               Math.Abs(actor.Grid%160-item.Grid%160)>1||Math.Abs(actor.Grid/160-item.Grid/160)>1)return null;
            var own=inv.Entries.Where(x=>x.Profile==r.Actor&&x.Owner==slot).ToArray();
            if(!own.Any(x=>x.Slot>=11&&x.Item==0)||own.Any(x=>x.Item==item.Item))return null;
            return new(inv,ground,roster,item);
        }
        void ValidateContainerPickupCheckpoint(string ipc,long save,PendingCommand p,CombatReceipt r,uint world,LifeCheckpoint? life){
            if(!containerPickupTracking||p.Combat?.ContainerPickup is not {} prior||life==null||p.Combat.TurnBased&&(!containerCombatPickupTracking||p.Request.TurnInterrupt!=false)||r.Outcome!="complete"||r.BeforeGrid!=r.AfterGrid||r.AfterAP!=(p.Combat.TurnBased?r.BeforeAP-3:r.BeforeAP)||r.BeforeHeight!=r.AfterHeight||
                !life.Frame.Members.SequenceEqual(prior.Roster.Members)||life.Departures.Length!=0||life.Arrivals.Length!=0)throw new InvalidDataException("Invalid original pickup scope.");
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.container-pickup"));
            if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >128)throw new InvalidDataException("Missing original pickup receipt.");
            var q=File.ReadAllText(f.FullName).Trim().Split(' ');
            if(q.Length!=8||q[0]!="container-pickup-1"||!long.TryParse(q[1],out var seq)||seq!=p.NativeSeq||IntField(q[2],0,199)!=r.Profile||IntField(q[3],0,25599)!=r.Target||IntField(q[4],0,100000)!=prior.Item.Id||
               q[6]!=prior.Item.Fingerprint||!uint.TryParse(q[7],out var w)||w!=world)throw new InvalidDataException("Original pickup receipt binding.");
            int slot=IntField(q[5],11,18);var inv=ReadInventoryCheckpoint(ipc,save,life.Frame);var ground=ReadGroundCheckpoint(ipc,save);
            var old=prior.Inventory.Entries.Single(x=>x.Profile==r.Profile&&x.Slot==slot);var current=inv.Entries.Single(x=>x.Profile==r.Profile&&x.Slot==slot);
            if(old.Item!=0||old.Owner!=p.Combat.Actor.Owner||current.Owner!=old.Owner||current.Item!=prior.Item.Item||current.Count!=prior.Item.Count||current.Condition!=prior.Item.Condition||current.Fingerprint!=prior.Item.Fingerprint||current.Money!=0||
               !inv.Entries.Where(x=>x.Profile!=r.Profile||x.Slot!=slot).SequenceEqual(prior.Inventory.Entries.Where(x=>x.Profile!=r.Profile||x.Slot!=slot))||!ground.Available||!ground.Entries.SequenceEqual(prior.Ground.Entries.Where(x=>x.Id!=prior.Item.Id)))throw new InvalidDataException("Original pickup conservation failed.");
            var finance=ReadFinanceReceipt(ipc,save);if(finance==null||finance.Entries.Length!=0||finance.Before!=finance.After)throw new InvalidDataException("Original pickup finance changed.");
        }
    }
}
