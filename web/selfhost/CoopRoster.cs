using System.Globalization;
using System.Text.Json.Serialization;
using Microsoft.Data.Sqlite;

sealed partial class CoopLobby
{
    // Private strategic roster, not a command interface or death finalizer.
    bool rosterEnabled;
    sealed record RosterMember(int Profile,int Slot,string Kind,string State,int Life,int MaxLife,int Agility,
        int X,int Y,int Z,int Assignment,int Group,bool Between,int DestX=0,int DestY=0,int NextX=0,int NextY=0,uint Eta=0,[property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] int? TrainingStat=null,[property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] int? TrainingGain=null);
    sealed record RosterFrame(long Revision,long Save,RosterMember[] Members);
    static RosterFrame ParseRoster(string text)
    {
        if(text.Length>16384)throw new InvalidDataException("Roster size.");
        var rows=text.TrimEnd('\r','\n').Split('\n');
        var h=rows[0].TrimEnd('\r').Split(' ');
        if(h.Length!=3||h[0] is not ("roster-1" or "roster-2")||!long.TryParse(h[1],NumberStyles.None,CultureInfo.InvariantCulture,out var revision)||
            revision<=0||!long.TryParse(h[2],NumberStyles.None,CultureInfo.InvariantCulture,out var save)||save<0||rows.Length is <3 or >201)
            throw new InvalidDataException("Roster header.");
        List<RosterMember> members=[];
        foreach(var row in rows.Skip(1)){
            var x=row.TrimEnd('\r').Split(' ');
            if((h[0]=="roster-2"?x.Length is not (18 or 20):x.Length!=13)||x[2] is not ("imp" or "aim" or "merc" or "rpc")||x[3] is not ("active" or "dead" or "missing")||
                x[12] is not ("0" or "1"))throw new InvalidDataException("Roster member.");
            var m=new RosterMember(IntField(x[0],0,199),IntField(x[1],1,2),x[2],x[3],IntField(x[4],0,100),IntField(x[5],0,100),
                IntField(x[6],0,100),IntField(x[7],-1,17),IntField(x[8],-1,17),IntField(x[9],-1,3),IntField(x[10],-1,127),IntField(x[11],0,255),x[12]=="1");
            if(h[0]=="roster-2"){
                if(!uint.TryParse(x[17],NumberStyles.None,CultureInfo.InvariantCulture,out var eta))throw new InvalidDataException("Route ETA.");
                m=m with{DestX=IntField(x[13],0,16),DestY=IntField(x[14],0,16),NextX=IntField(x[15],0,16),NextY=IntField(x[16],0,16),Eta=eta};
                if(x.Length==20){if(m.State!="active"||m.Assignment is not (26 or 28 or 29))throw new InvalidDataException("Unexpected training stat.");m=m with{TrainingStat=IntField(x[18],0,8),TrainingGain=IntField(x[19],short.MinValue,short.MaxValue)};}
                else if(m.State=="active"&&(m.Assignment is 26 or 28 or 29))throw new InvalidDataException("Original training stat missing.");
                if((m.DestX==0)!=(m.DestY==0)||(m.NextX==0)!=(m.NextY==0)||(m.NextX==0)!=(m.Eta==0)||
                   (m.State!="active"&&(m.DestX!=0||m.NextX!=0)))
                    throw new InvalidDataException("Original route state.");
            }
            if(m.Life>m.MaxLife||(m.State=="active"&&(m.Life<=0||m.MaxLife<=0||m.Assignment<0))||
                (m.State=="missing"&&(m.Life!=0||m.MaxLife!=0||m.Agility!=0||m.X!=-1||m.Y!=-1||m.Z!=-1||m.Assignment!=-1||m.Group!=0||m.Between))||
                (m.State=="dead"&&m.Life!=0))throw new InvalidDataException("Roster life/state.");
            members.Add(m);
        }
        if(members.Select(m=>m.Profile).Distinct().Count()!=members.Count)throw new InvalidDataException("Duplicate roster profile.");
        return new(revision,save,members.OrderBy(m=>m.Profile).ToArray());
    }
    void ValidateRoster(string id,RosterFrame value,ProfileAssignment[] profiles)
    {
        using var c=Open();using var tx=c.BeginTransaction();
        ValidateRoster(c,tx,id,value,profiles);
    }
    static void ValidateRoster(SqliteConnection c,SqliteTransaction tx,string id,RosterFrame value,ProfileAssignment[] profiles)
    {
        var expected=profiles.Select(p=>(p.Profile,p.Slot,Kind:"imp"))
            .Concat(ReadRecruits(c,tx,id).Select(p=>(p.Profile,p.Slot,Kind:"aim")))
            .Concat(ReadCreditOwners(c,tx,id).Where(p=>p.Controlled).Select(p=>(p.Profile,p.Slot,Kind:"merc"))).Concat(ReadRpcOwners(c,tx,id).Select(p=>(p.Profile,p.Slot,Kind:"rpc"))).OrderBy(p=>p.Profile).ToArray();
        if(!expected.SequenceEqual(value.Members.Select(m=>(m.Profile,m.Slot,m.Kind))))throw new InvalidDataException("Roster ownership mismatch.");
    }
    sealed partial class SessionWorker
    {
        bool rosterTracking;
        RosterFrame? currentRoster;
        void ReadRoster(string ipc)
        {
            if(!rosterTracking)return;
            var f=new FileInfo(Path.Combine(ipc,"roster"));
            if(!f.Exists)return;
            if(f.LinkTarget!=null||f.Length is <=0 or >16384)throw new InvalidDataException("Roster file.");
            var text=File.ReadAllText(f.FullName);
            if(moveTracking&&!text.StartsWith("roster-2 ",StringComparison.Ordinal))throw new InvalidDataException("Route snapshot missing.");
            var value=ParseRoster(text);
            // The native publisher can be one checkpoint ahead of the status
            // file. Never disclose a new owner until its checkpoint commits.
            if(value.Save!=lastSave)return;
            if(currentRoster is { } old){
                if(value.Revision<old.Revision)throw new InvalidDataException("Roster revision.");
                if(value.Revision==old.Revision)return;
            }
            owner.ValidateRoster(id,value,profiles);currentRoster=value;
        }
    }
}
