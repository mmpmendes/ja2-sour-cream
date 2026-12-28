using System.Globalization;

sealed partial class CoopLobby
{
    bool inventoryEnabled;
    sealed record InventoryEntry(int Profile,int Owner,int Slot,int Item,int Count,int Condition,string Fingerprint,int Money=0);
    sealed record InventoryFrame(long Revision,long Save,long RosterRev,InventoryEntry[] Entries);
    static InventoryFrame ParseInventory(string text)
    {
        if(text.Length>65536)throw new InvalidDataException("Inventory size.");
        var rows=text.TrimEnd('\r','\n').Split('\n');var head=rows[0].TrimEnd('\r').Split(' ');
        if(head.Length!=4||head[0] is not ("inventory-1" or "inventory-2")||!long.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out var revision)||revision<=0||
            !long.TryParse(head[2],NumberStyles.None,CultureInfo.InvariantCulture,out var save)||save<0||
            !long.TryParse(head[3],NumberStyles.None,CultureInfo.InvariantCulture,out var rosterRev)||rosterRev<=0||rows.Length>343)
            throw new InvalidDataException("Inventory header.");
        List<InventoryEntry> entries=[];
        foreach(var row in rows.Skip(1)){
            var x=row.TrimEnd('\r').Split(' ');
            if(x.Length!=(head[0]=="inventory-2"?8:7)||x[6].Length!=16||!x[6].All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f'))throw new InvalidDataException("Inventory entry.");
            var e=new InventoryEntry(IntField(x[0],0,199),IntField(x[1],1,2),IntField(x[2],0,18),IntField(x[3],0,65535),
                IntField(x[4],0,8),IntField(x[5],-128,127),x[6],head[0]=="inventory-2"?IntField(x[7],0,int.MaxValue):0);
            if(head[0]=="inventory-2"&&(e.Item==219?(e.Count!=1||e.Money<=0):e.Money!=0))throw new InvalidDataException("Cash inventory amount.");
            if((e.Item==0)!=(e.Count==0)||(e.Item==0&&(e.Condition!=0||e.Fingerprint!="0000000000000000")))throw new InvalidDataException("Inventory object.");
            entries.Add(e);
        }
        if(entries.Select(x=>(x.Profile,x.Slot)).Distinct().Count()!=entries.Count)throw new InvalidDataException("Duplicate inventory slot.");
        return new(revision,save,rosterRev,entries.OrderBy(x=>x.Profile).ThenBy(x=>x.Slot).ToArray());
    }
    static void CheckInventory(RosterFrame roster,InventoryFrame value)
    {
        var expected=roster.Members.Where(m=>m.State=="active").SelectMany(m=>Enumerable.Range(0,19).Select(slot=>(m.Profile,Owner:m.Slot,Slot:slot)))
            .OrderBy(x=>x.Profile).ThenBy(x=>x.Slot).ToArray();
        if(!expected.SequenceEqual(value.Entries.Select(x=>(x.Profile,x.Owner,x.Slot))))throw new InvalidDataException("Inventory ownership mismatch.");
    }
    sealed partial class SessionWorker
    {
        bool inventoryTracking;
        InventoryFrame? currentInventory;
        InventoryFrame ReadInventoryCheckpoint(string ipc,long save,RosterFrame roster)
        {
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.inventory"));
            if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >65536)throw new InvalidDataException("Missing inventory checkpoint.");
            var text=File.ReadAllText(f.FullName);
            if(!text.StartsWith(moneyTracking?"inventory-2 ":"inventory-1 ",StringComparison.Ordinal))throw new InvalidDataException("Inventory protocol mismatch.");
            var v=ParseInventory(text);
            if(v.Save!=save||v.Revision!=1||v.RosterRev!=roster.Revision||roster.Save!=save)throw new InvalidDataException("Inventory checkpoint generation.");
            CheckInventory(roster,v);return v;
        }
        void ReadInventory(string ipc)
        {
            if(!inventoryTracking||currentRoster==null)return;
            var f=new FileInfo(Path.Combine(ipc,"inventory"));
            if(!f.Exists)return;
            if(f.LinkTarget!=null||f.Length is <=0 or >65536)throw new InvalidDataException("Inventory file.");
            var text=File.ReadAllText(f.FullName);
            if(!text.StartsWith(moneyTracking?"inventory-2 ":"inventory-1 ",StringComparison.Ordinal))throw new InvalidDataException("Inventory protocol mismatch.");
            var v=ParseInventory(text);
            // Atomic roster and inventory files can be one publication
            // apart; withhold until they agree rather than exposing stale
            // inventory to a former contract holder.
            if(v.Save!=lastSave||v.RosterRev!=currentRoster.Revision||currentRoster.Save!=lastSave)return;
            if(currentInventory is { } old){
                if(v.Revision<old.Revision)throw new InvalidDataException("Inventory revision.");
                if(v.Revision==old.Revision)return;
            }
            CheckInventory(currentRoster,v);currentInventory=v;
        }
    }
}
