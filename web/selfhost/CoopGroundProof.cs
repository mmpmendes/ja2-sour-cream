using System.Globalization;

sealed partial class CoopLobby
{
    bool lootEnabled,moneyEnabled;
    sealed record GroundEntry(int Id,int Grid,int Level,int Item,int Count,int Condition,int Visible,int Flags,int RenderHeight,int NonExist,string Fingerprint,int Money=0);
    sealed record GroundFrame(long Revision,long Save,long RosterRev,bool Available,GroundEntry[] Entries);
    sealed record LootPlan(InventoryFrame Inventory,GroundFrame Ground,RosterFrame Roster,InventoryEntry Pocket,GroundEntry? Item,int ActorGrid,string Fingerprint);
    static GroundFrame ParseGround(string text)
    {
        if(text.Length>1048576)throw new InvalidDataException("Ground snapshot size.");
        var rows=text.TrimEnd('\r','\n').Split('\n');var head=rows[0].TrimEnd('\r').Split(' ');
        if(head.Length!=4||head[0] is not ("ground-1" or "ground-2")||!long.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out var rev)||rev<=0||
           !long.TryParse(head[2],NumberStyles.None,CultureInfo.InvariantCulture,out var save)||save<0||
           !long.TryParse(head[3],NumberStyles.None,CultureInfo.InvariantCulture,out var rosterRev)||rosterRev<=0)throw new InvalidDataException("Ground snapshot header.");
        if(rows.Length==2&&rows[1]=="none")return new(rev,save,rosterRev,false,[]);
        List<GroundEntry> entries=[];
        foreach(var row in rows.Skip(1)){
            var x=row.TrimEnd('\r').Split(' ');
            if(x.Length!=(head[0]=="ground-2"?12:11)||x[10].Length!=16||!x[10].All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f'))throw new InvalidDataException("Ground entry.");
            var entry=new GroundEntry(IntField(x[0],0,100000),IntField(x[1],-1,32767),IntField(x[2],0,1),IntField(x[3],1,65535),
                IntField(x[4],1,8),IntField(x[5],-128,127),IntField(x[6],-128,127),IntField(x[7],0,65535),IntField(x[8],-128,127),IntField(x[9],0,255),x[10],head[0]=="ground-2"?IntField(x[11],0,int.MaxValue):0);
            if(head[0]=="ground-2"&&(entry.Item==219?(entry.Count!=1||entry.Money<=0):entry.Money!=0))throw new InvalidDataException("Ground cash amount.");
            entries.Add(entry);
        }
        if(entries.Select(x=>x.Id).Distinct().Count()!=entries.Count)throw new InvalidDataException("Duplicate ground index.");
        return new(rev,save,rosterRev,true,entries.OrderBy(x=>x.Id).ToArray());
    }
    sealed partial class SessionWorker
    {
        bool lootTracking,moneyTracking;
        GroundFrame? currentGround;
        void ReadGround(string ipc)
        {
            if(!lootTracking||currentRoster==null)return;
            var f=new FileInfo(Path.Combine(ipc,"ground"));if(!f.Exists)return;
            if(f.LinkTarget!=null||f.Length is <=0 or >1048576)throw new InvalidDataException("Ground snapshot file.");
            var text=File.ReadAllText(f.FullName);
            if(!text.StartsWith(moneyTracking?"ground-2 ":"ground-1 ",StringComparison.Ordinal))throw new InvalidDataException("Ground protocol mismatch.");
            var v=ParseGround(text);
            if(v.Save!=lastSave||v.RosterRev!=currentRoster.Revision||currentRoster.Save!=lastSave)return;
            if(currentGround is { } old){if(v.Revision<old.Revision)throw new InvalidDataException("Ground revision rollback.");if(v.Revision==old.Revision)return;}
            currentGround=v;
        }
        GroundFrame ReadGroundCheckpoint(string ipc,long save)
        {
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.ground"));
            if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >1048576)throw new InvalidDataException("Missing ground checkpoint.");
            var text=File.ReadAllText(f.FullName);
            if(!text.StartsWith(moneyTracking?"ground-2 ":"ground-1 ",StringComparison.Ordinal))throw new InvalidDataException("Ground protocol mismatch.");
            var v=ParseGround(text);
            if(v.Save!=save||v.Revision!=1||v.RosterRev!=1)throw new InvalidDataException("Ground checkpoint generation.");
            return v;
        }
        LootPlan? PlanLoot(CommandRequest r,TacticalFrame frame,int slot)
        {
            if(currentRoster==null||currentInventory==null||currentGround==null||!currentGround.Available||
               currentRoster.Save!=lastSave||currentInventory.Save!=lastSave||currentGround.Save!=lastSave||
               currentInventory.RosterRev!=currentRoster.Revision||currentGround.RosterRev!=currentRoster.Revision)return null;
            var actor=frame.Actors.SingleOrDefault(x=>x.Id==r.Actor&&x.Owner==slot);
            var pocket=currentInventory.Entries.SingleOrDefault(x=>x.Profile==r.Actor&&x.Owner==slot&&x.Slot==r.Pocket);
            if(actor==null||pocket==null)return null;
            if(r.Action is "drop" or "deposit"){
                if(pocket.Item==0||r.Action=="deposit"&&(!moneyTracking||pocket.Item!=219||pocket.Money<=0))return null;
                return new(currentInventory,currentGround,currentRoster,pocket,null,actor.Grid,pocket.Fingerprint);
            }
            if(pocket.Item!=0)return null;
            var visible=frame.Ground.SingleOrDefault(x=>x.Id==r.GroundId&&x.Grid==actor.Grid&&x.Level==actor.Level);
            var item=currentGround.Entries.SingleOrDefault(x=>x.Id==r.GroundId);
            if(item is {Money:>0}&&(r.Pocket>=11?item.Money>10000:item.Money>20000))return null;
            if(visible==null||item==null||item.Grid!=actor.Grid||item.Level!=actor.Level||item.Visible!=1||
               item.Item!=visible.Item||item.Count!=visible.Count)return null;
            return new(currentInventory,currentGround,currentRoster,pocket,item,actor.Grid,item.Fingerprint);
        }
        void ValidateLootCheckpoint(string ipc,long save,PendingCommand p)
        {
            if(p.Loot is not { } l)return;
            var life=ReadLifecycle(ipc,save)??throw new InvalidDataException("Missing loot lifecycle.");
            if(!life.Frame.Members.SequenceEqual(l.Roster.Members)||life.Departures.Length!=0||life.Arrivals.Length!=0)throw new InvalidDataException("Loot roster changed.");
            var inv=ReadInventoryCheckpoint(ipc,save,life.Frame);var ground=ReadGroundCheckpoint(ipc,save);
            if(!ground.Available)throw new InvalidDataException("Loot checkpoint not tactical.");
            var r=p.Request;
            var prior=l.Pocket;var p2=inv.Entries.Single(x=>x.Profile==prior.Profile&&x.Slot==prior.Slot);
            if(!inv.Entries.Where(x=>x.Profile!=prior.Profile||x.Slot!=prior.Slot).SequenceEqual(l.Inventory.Entries.Where(x=>x.Profile!=prior.Profile||x.Slot!=prior.Slot)))throw new InvalidDataException("Unrelated inventory changed.");
            if(r.Action=="deposit"){
                if(prior.Item!=219||prior.Money<=0||p2.Item!=0||p2.Count!=0||p2.Money!=0||p2.Fingerprint!="0000000000000000"||
                    !ground.Entries.SequenceEqual(l.Ground.Entries))throw new InvalidDataException("Deposited cash source mismatch.");
            }else if(r.Action=="drop"){
                if(p2.Item!=0||p2.Count!=0||p2.Fingerprint!="0000000000000000")throw new InvalidDataException("Dropped source not empty.");
                var added=ground.Entries.Where(x=>!l.Ground.Entries.Any(g=>g.Id==x.Id)).ToArray();
                if(added.Length!=1||!ground.Entries.Where(x=>x.Id!=added[0].Id).SequenceEqual(l.Ground.Entries))throw new InvalidDataException("Unrelated ground changed.");
                var g=added[0];
                if(g.Grid!=l.ActorGrid||g.Level!=0||g.Visible!=1||g.Item!=prior.Item||g.Count!=prior.Count||g.Condition!=prior.Condition||g.Money!=prior.Money||g.Fingerprint!=prior.Fingerprint)throw new InvalidDataException("Dropped object mismatch.");
            }else{
                var g=l.Item??throw new InvalidDataException();
                if(p2.Item!=g.Item||p2.Count!=g.Count||p2.Condition!=g.Condition||p2.Money!=g.Money||p2.Fingerprint!=g.Fingerprint||
                   !ground.Entries.SequenceEqual(l.Ground.Entries.Where(x=>x.Id!=g.Id)))throw new InvalidDataException("Picked object mismatch.");
            }
            var receipt=ReadFinanceReceipt(ipc,save);
            if(r.Action=="deposit"){
                if(receipt==null||receipt.Entries.Length!=1||receipt.Entries[0] is not {Code:27} e||e.Second!=prior.Profile||e.Amount!=prior.Money||receipt.After-receipt.Before!=prior.Money)throw new InvalidDataException("Cash deposit receipt mismatch.");
            }else if(receipt==null||receipt.Entries.Length!=0||receipt.Before!=receipt.After)throw new InvalidDataException("Loot changed finances.");
        }
    }
}
