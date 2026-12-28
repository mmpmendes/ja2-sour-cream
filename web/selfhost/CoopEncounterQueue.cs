using System.Globalization;

// The original strategic event list is still the authoritative queue.
// Expose only current original prebattle sector and due friendly groups.
// This first slice does not yet resolve battles or advance the next event.
sealed partial class CoopLobby
{
    bool encounterEnabled,battleEntryEnabled,multiBattleEnabled,groupPlacementEnabled,manualPlacementEnabled;
    sealed record EncounterSector(int Group,int X,int Y,int Z);
    sealed record EncounterWaiting(int Group,int Slot,int X,int Y,int Z,uint Due);
    sealed record EncounterFrame(uint World,long Save,EncounterSector? Active,EncounterWaiting[] Waiting,string Stage="none",int EntrySlot=0,int EntryMask=0,int AutoMask=0,[property:System.Text.Json.Serialization.JsonIgnore]bool DueReady=false);
    static EncounterFrame ParseEncounter(string text)
    {
        if(text.Length>16384)throw new InvalidDataException("Encounter frame too large.");
        var lines=text.TrimEnd('\r','\n').Split('\n');var head=lines[0].TrimEnd('\r').Split(' ');
        var v5=head[0]=="encounter-5";var v4=head[0]=="encounter-4"||v5;var v3=head[0]=="encounter-3"||v4;var v2=head[0]=="encounter-2"||v3;
        if(head.Length<4||head[0] is not ("encounter-1" or "encounter-2" or "encounter-3" or "encounter-4" or "encounter-5")||head.Length!=(head[3]=="0"?4:8)+(v5?4:v4?3:v3?2:v2?1:0)||
           !uint.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out var world)||
           !long.TryParse(head[2],NumberStyles.None,CultureInfo.InvariantCulture,out var save)||save<0||
           head[3] is not ("0" or "1" or "2")||!v2&&head[3]=="2")throw new InvalidDataException("Encounter frame header.");
        EncounterSector? active=head[3]!="0"?new(IntField(head[4],1,255),IntField(head[5],1,16),IntField(head[6],1,16),IntField(head[7],0,3)):null;
        List<EncounterWaiting> waiting=[];
        foreach(var line in lines.Skip(1)){
            var x=line.TrimEnd('\r').Split(' ');
            if(x.Length!=6||!uint.TryParse(x[5],NumberStyles.None,CultureInfo.InvariantCulture,out var due)||due>world)throw new InvalidDataException("Encounter waiting event.");
            waiting.Add(new(IntField(x[0],1,255),IntField(x[1],1,10),IntField(x[2],1,16),IntField(x[3],1,16),IntField(x[4],0,3),due));
        }
        if(waiting.Count>255||waiting.Select(w=>w.Group).Distinct().Count()!=waiting.Count)throw new InvalidDataException("Duplicate encounter event.");
        var entrySlot=v2?IntField(head[v5?head.Length-4:v4?head.Length-3:v3?head.Length-2:head.Length-1],0,10):0;
        var entryMask=v3?IntField(head[v5?head.Length-3:v4?head.Length-2:head.Length-1],0,1023):entrySlot==0?0:1<<(entrySlot-1);
        var autoMask=v4?IntField(head[v5?head.Length-2:head.Length-1],0,1023):0;
        bool dueReady=v5&&IntField(head[^1],0,1)==1;
        if(dueReady&&head[3]!="0"||autoMask!=0&&head[3]!="1"||entryMask!=0&&head[3]!="1"||entrySlot!=0&&entryMask!=(1<<(entrySlot-1))||entrySlot==0&&entryMask!=0&&(entryMask&(entryMask-1))==0)throw new InvalidDataException("Invalid entry owners.");
        return new(world,save,active,waiting.ToArray(),head[3]=="1"?"prebattle":head[3]=="2"?"tactical":"none",entrySlot,entryMask,autoMask,dueReady);
    }
    sealed partial class SessionWorker
    {
        bool encounterTracking,battleEntryTracking,multiBattleTracking;
        int battleReadyMask;
        EncounterFrame? currentEncounter;
        void ReadEncounter(string ipc,NativeState state)
        {
            if(!encounterTracking)return;
            var f=new FileInfo(Path.Combine(ipc,"encounter"));if(!f.Exists)return;
            if(f.LinkTarget!=null||f.Length is <=0 or >16384)throw new InvalidDataException("Encounter snapshot file.");
            var text=File.ReadAllText(f.FullName);
            if(!text.StartsWith(dueTracking?"encounter-5 ":autoResolveTracking?"encounter-4 ":multiBattleTracking?"encounter-3 ":battleEntryTracking?"encounter-2 ":"encounter-1 ",StringComparison.Ordinal))throw new InvalidDataException("Encounter protocol mismatch.");
            var next=ParseEncounter(text);
            if(next.Save!=lastSave||next.World!=state.World)return;
            if(next.Waiting.Any(w=>!profiles.Any(p=>p.Slot==w.Slot))||next.EntrySlot!=0&&!profiles.Any(p=>p.Slot==next.EntrySlot))throw new InvalidDataException("Encounter unknown owner.");
            var known=profiles.Aggregate(0,(mask,p)=>mask|1<<(p.Slot-1));
            if(((next.EntryMask|next.AutoMask)&~known)!=0)throw new InvalidDataException("Encounter unknown owners.");
            if(currentEncounter is {} old&&(old.World!=next.World||old.Save!=next.Save||old.Active!=next.Active||old.EntryMask!=next.EntryMask||old.AutoMask!=next.AutoMask||old.Stage!=next.Stage)){battleReadyMask=0;autoReadyMask=0;}
            currentEncounter=next;
        }
    }
}
