using System.Globalization;
using System.Text;

// A projection only of the original shared, already-visible quest history.
sealed partial class CoopLobby
{
    sealed record QuestHistoryEntry(int Sequence,uint Minute,bool Completed,bool Active,string Location,string Text);
    sealed record QuestHistoryFrame(long Revision,long Save,QuestHistoryEntry[] Entries);
    static string ReadQuestText(string value)
    {
        if(value=="-")return "";
        if(value.Length is <2 or >1024||value.Length%2!=0||!value.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f'))throw new InvalidDataException("Original history text.");
        return new UTF8Encoding(false,true).GetString(Convert.FromHexString(value));
    }
    sealed partial class SessionWorker
    {
        QuestHistoryFrame? currentQuestHistory;
        void ReadQuestHistory(string ipc,uint world)
        {
            if(!npcStoryTracking)return;
            var f=new FileInfo(Path.Combine(ipc,"quest-history"));if(!f.Exists)return;
            if(f.LinkTarget!=null||f.Length is <=0 or >262144)throw new InvalidDataException("Original quest history size.");
            var lines=File.ReadAllText(f.FullName).TrimEnd('\n','\r').Split('\n');var head=lines[0].TrimEnd('\r').Split(' ');
            if(head.Length!=4||head[0]!="quest-history-1"||!long.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out var revision)||revision<=0||revision>9007199254740991||!long.TryParse(head[2],NumberStyles.None,CultureInfo.InvariantCulture,out var save)||save<0||!int.TryParse(head[3],out var count)||count is <0 or >256||lines.Length!=count+1)throw new InvalidDataException("Original quest history header.");
            if(save!=lastSave)return;if(currentQuestHistory?.Revision==revision)return;if(currentQuestHistory is { } prior&&revision<prior.Revision)throw new InvalidDataException("Original quest history revision.");
            List<QuestHistoryEntry> entries=[];int previous=-1;
            foreach(var line in lines.Skip(1)){
                var x=line.TrimEnd('\r').Split(' ');if(x.Length!=6||!uint.TryParse(x[1],NumberStyles.None,CultureInfo.InvariantCulture,out var minute)||minute>world/60)throw new InvalidDataException("Original quest history entry.");
                int sequence=IntField(x[0],0,65535);bool complete=IntField(x[2],0,1)==1,active=IntField(x[3],0,1)==1;if(sequence<=previous||complete&&active)throw new InvalidDataException("Original quest history order.");
                entries.Add(new(sequence,minute,complete,active,ReadQuestText(x[4]),ReadQuestText(x[5])));previous=sequence;
            }
            currentQuestHistory=new(revision,save,entries.ToArray());
        }
    }
}
