using Microsoft.Data.Sqlite;
using System.Globalization;

sealed partial class CoopLobby
{
    bool groupsEnabled;
    sealed record NativeArrival(int Profile,int Slot,int Days,int OldEnd,int NewEnd,int Group,int Assignment);
    void CreateArrivalLedger(SqliteConnection c)
    {
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS coop_arrival(
              campaign_id TEXT NOT NULL REFERENCES coop_wallet(campaign_id),profile INTEGER NOT NULL,
              slot INTEGER NOT NULL,kind TEXT NOT NULL,days INTEGER NOT NULL,old_end INTEGER NOT NULL,new_end INTEGER NOT NULL,
              group_id INTEGER NOT NULL,assignment INTEGER NOT NULL,generation INTEGER NOT NULL,hash TEXT NOT NULL,
              PRIMARY KEY(campaign_id,profile,generation));
            """).ExecuteNonQuery();
    }
    static NativeArrival[] ParseArrivals(string text)
    {
        if(text.Length>16384)throw new InvalidDataException("Arrival size.");
        var rows=text.TrimEnd('\r','\n').Split('\n');var head=rows[0].TrimEnd('\r').Split(' ');
        if(head.Length!=2||head[0]!="arrivals-1"||!int.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out int count)||count<0||count>200||rows.Length!=count+1)
            throw new InvalidDataException("Arrival header.");
        List<NativeArrival> result=[];
        foreach(var row in rows.Skip(1)){
            var x=row.TrimEnd('\r').Split(' ');
            if(x.Length!=7)throw new InvalidDataException("Arrival entry.");
            result.Add(new(IntField(x[0],0,199),IntField(x[1],1,2),IntField(x[2],-1,32767),
                IntField(x[3],0,int.MaxValue),IntField(x[4],0,int.MaxValue),IntField(x[5],1,255),IntField(x[6],0,19)));
        }
        if(result.Select(x=>x.Profile).Distinct().Count()!=result.Count)throw new InvalidDataException("Duplicate arrival.");
        return result.ToArray();
    }
    static void CheckOwnerGroups(RosterFrame frame)
    {
        if(frame.Members.Where(x=>x.State=="active"&&x.Group>0&&x.Assignment is >=0 and <20)
            .GroupBy(x=>x.Group).Any(g=>g.Select(x=>x.Slot).Distinct().Count()!=1))
            throw new InvalidDataException("Mixed owner group.");
    }
    void CommitArrivals(SqliteConnection c,SqliteTransaction tx,string id,long generation,string nextHash,LifeCheckpoint life)
    {
        if(!groupsEnabled){if(life.Arrivals.Length!=0)throw new InvalidDataException();return;}
        CheckOwnerGroups(life.Frame);
        foreach(var a in life.Arrivals){
            var member=life.Frame.Members.SingleOrDefault(m=>m.Profile==a.Profile&&m.Slot==a.Slot);
            if(member==null||member.State!="active"||member.Group!=a.Group||member.Assignment!=a.Assignment)
                throw new InvalidDataException("Arrival not on original player's squad.");
            if(member.Kind=="imp"&&a.Days!=-1)throw new InvalidDataException("IMP must retain its original indefinite contract.");
            if(member.Kind=="merc"&&a.Days<0)throw new InvalidDataException("Invalid MERC arrival terms.");
            if(member.Kind=="aim"){
                var prior=ReadRecruits(c,tx,id).SingleOrDefault(x=>x.Profile==a.Profile&&x.Slot==a.Slot);
                if(prior==null||prior.Days!=a.Days||a.OldEnd<=0||a.NewEnd<=0||
                   (prior.End!=a.OldEnd&&prior.End!=a.NewEnd))throw new InvalidDataException("Arrival contract mismatch.");
                if(Cmd(c,tx,"UPDATE coop_recruit SET contract_end=$end,generation=$g WHERE campaign_id=$id AND profile=$p AND slot=$s AND contract_end IN ($old,$end)",
                    ("$id",id),("$p",a.Profile),("$s",a.Slot),("$end",a.NewEnd),("$old",a.OldEnd),("$g",checked(generation+1))).ExecuteNonQuery()!=1)
                    throw new InvalidDataException();
                Cmd(c,tx,"UPDATE coop_contract_offer SET status='stale' WHERE campaign_id=$id AND profile=$p AND status='pending' AND old_end<>$end",
                    ("$id",id),("$p",a.Profile),("$end",a.NewEnd)).ExecuteNonQuery();
            }
            Cmd(c,tx,"INSERT INTO coop_arrival VALUES($id,$p,$s,$kind,$days,$old,$end,$group,$assignment,$g,$h)",
                ("$id",id),("$p",a.Profile),("$s",a.Slot),("$kind",member.Kind),("$days",a.Days),("$old",a.OldEnd),("$end",a.NewEnd),
                ("$group",a.Group),("$assignment",a.Assignment),("$g",checked(generation+1)),("$h",nextHash)).ExecuteNonQuery();
        }
    }
    sealed partial class SessionWorker
    {
        bool groupsTracking;
        NativeArrival[] ReadArrivals(string ipc,long save)
        {
            if(!groupsTracking)return [];
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.arrivals"));
            if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >16384)throw new InvalidDataException("Missing original arrival snapshot.");
            return ParseArrivals(File.ReadAllText(f.FullName));
        }
    }
}
