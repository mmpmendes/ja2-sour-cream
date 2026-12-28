using Microsoft.Data.Sqlite;
using System.Buffers.Binary;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

sealed partial class CoopLobby
{
    bool initiativeEnabled;
    sealed record RoundTurn(int Kind,int Id,int Sum,int Count,ulong Tie);
    sealed record RoundState(ulong Seed,uint Encounter,uint Round,int Index,RoundTurn[] Order);
    sealed record RoundView(uint World,long Save,int Team,bool Interrupt,int Owner,RoundState Schedule);
    static ulong CampaignSeed(string id)=>BinaryPrimitives.ReadUInt64BigEndian(SHA256.HashData(Encoding.UTF8.GetBytes("SourCream/SC13/initiative:"+id)));
    static ulong MixRoundSeed(ulong x)
    {
        unchecked{
            x+=0x9e3779b97f4a7c15UL;x=(x^(x>>30))*0xbf58476d1ce4e5b9UL;
            x=(x^(x>>27))*0x94d049bb133111ebUL;return x^(x>>31);
        }
    }
    static RoundState ParseRounds(string text,ulong expected)
    {
        if(text.Length is <=0 or >4096||!text.EndsWith('\n'))throw new InvalidDataException("Round state length.");
        var lines=text.Split('\n');var head=lines[0].Split(' ');
        if(head.Length!=6||head[0]!="sc13-round-1"||
           !ulong.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out ulong seed)||seed!=expected||
           !uint.TryParse(head[2],NumberStyles.None,CultureInfo.InvariantCulture,out uint encounter)||
           !uint.TryParse(head[3],NumberStyles.None,CultureInfo.InvariantCulture,out uint round))throw new InvalidDataException("Round state header.");
        int index=IntField(head[4],0,15),count=IntField(head[5],0,15);
        if(lines.Length!=count+2||(count==0?index!=0||round!=0:index>=count||round==0||encounter==0))throw new InvalidDataException("Round state cursor.");
        List<RoundTurn> turns=[];
        for(int i=1;i<=count;i++){
            var row=lines[i].Split(' ');if(row.Length!=5||!ulong.TryParse(row[4],NumberStyles.None,CultureInfo.InvariantCulture,out ulong tie))throw new InvalidDataException();
            int kind=IntField(row[0],1,3),id=IntField(row[1],1,kind==1?10:4),sum=IntField(row[2],0,20000),n=IntField(row[3],1,200);
            if(sum>n*100||turns.Any(t=>t.Kind==kind&&t.Id==id)||
               tie!=MixRoundSeed(seed^MixRoundSeed((ulong)encounter<<32|round)^MixRoundSeed((ulong)kind<<8|(uint)id)))
                throw new InvalidDataException("Round participant or seeded tie.");
            if(turns.LastOrDefault() is {} prior){
                long left=(long)prior.Sum*n,right=(long)sum*prior.Count;
                if(left<right||left==right&&(prior.Tie<tie||prior.Tie==tie&&(prior.Kind*256+prior.Id>kind*256+id)))throw new InvalidDataException("Round ordering.");
            }
            turns.Add(new(kind,id,sum,n,tie));
        }
        var canonical=FormattableString.Invariant($"sc13-round-1 {seed} {encounter} {round} {index} {count}\n")+string.Concat(turns.Select(t=>FormattableString.Invariant($"{t.Kind} {t.Id} {t.Sum} {t.Count} {t.Tie}\n")));
        if(text!=canonical)throw new InvalidDataException("Noncanonical round state.");
        return new(seed,encounter,round,index,turns.ToArray());
    }
    void CreateRoundLedger(SqliteConnection c)=>Cmd(c,null,"""
        CREATE TABLE IF NOT EXISTS coop_round_state(
            campaign_id TEXT PRIMARY KEY REFERENCES campaign(id),
            checkpoint_hash TEXT NOT NULL, snapshot TEXT NOT NULL);
        """).ExecuteNonQuery();
    string? ReadTurnStart(SqliteConnection c,SqliteTransaction tx,string id,string hash)
    {
        if(!initiativeEnabled)return null;
        using var q=Cmd(c,tx,"SELECT checkpoint_hash,snapshot FROM coop_round_state WHERE campaign_id=$id",("$id",id));
        using var r=q.ExecuteReader();
        if(!r.Read())return FormattableString.Invariant($"sc13-round-1 {CampaignSeed(id)} 0 0 0 0\n");
        if(r.GetString(0)!=hash)throw new InvalidDataException("Round state checkpoint mismatch.");
        var text=r.GetString(1);ParseRounds(text,CampaignSeed(id));return text;
    }
    void CommitTurns(SqliteConnection c,SqliteTransaction tx,string id,long generation,string nextHash,string? text)
    {
        if(!initiativeEnabled){if(text!=null)throw new InvalidDataException("Unexpected round state.");return;}
        if(text==null)throw new InvalidDataException("Missing round state.");
        var oldHash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND generation=$g",("$id",id),("$g",generation)).ExecuteScalar() as string;
        if(oldHash==null)throw new InvalidDataException("Round state generation.");
        var previous=ReadTurnStart(c,tx,id,oldHash)!;
        var old=ParseRounds(previous,CampaignSeed(id));var next=ParseRounds(text,CampaignSeed(id));
        if(next.Encounter<old.Encounter||next.Encounter==old.Encounter&&next.Round!=0&&old.Round!=0&&next.Round<old.Round)
            throw new InvalidDataException("Round state rollback.");
        Cmd(c,tx,"INSERT INTO coop_round_state VALUES($id,$h,$s) ON CONFLICT(campaign_id) DO UPDATE SET checkpoint_hash=excluded.checkpoint_hash,snapshot=excluded.snapshot",
            ("$id",id),("$h",nextHash),("$s",text)).ExecuteNonQuery();
    }
    sealed partial class SessionWorker
    {
        bool initiativeTracking;
        RoundView? currentRound;
        string? ReadRoundCheckpoint(string ipc,long save)
        {
            if(!initiativeTracking)return null;
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.turns"));
            if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >4096)throw new InvalidDataException("Missing round checkpoint.");
            var text=File.ReadAllText(f.FullName);ParseRounds(text,CampaignSeed(id));return text;
        }
        void ReadRound(string ipc,NativeState state)
        {
            if(!initiativeTracking)return;
            var f=new FileInfo(Path.Combine(ipc,"turns"));if(!f.Exists)return;
            if(f.LinkTarget!=null||f.Length is <=0 or >8192)throw new InvalidDataException("Round view size.");
            var text=File.ReadAllText(f.FullName);int split=text.IndexOf('\n');
            if(split<0)throw new InvalidDataException();
            var head=text[..split].Split(' ');
            if(head.Length!=6||head[0]!="turn-view-1"||!uint.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out uint world)||
               !long.TryParse(head[2],NumberStyles.None,CultureInfo.InvariantCulture,out long save)||save<0||head[4] is not ("0" or "1"))throw new InvalidDataException("Round view header.");
            if(world!=state.World||save!=lastSave)return;
            var schedule=ParseRounds(text[(split+1)..],CampaignSeed(id));int team=IntField(head[3],0,4),ownerSlot=IntField(head[5],0,10);
            if(schedule.Order.Any(t=>t.Kind==1&&!profiles.Any(p=>p.Slot==t.Id))||ownerSlot!=0&&!profiles.Any(p=>p.Slot==ownerSlot))
                throw new InvalidDataException("Unknown initiative owner.");
            currentRound=new(world,save,team,head[4]=="1",ownerSlot,schedule);
        }
        object? PublicRound(NativeState state)
        {
            if(currentRound is not {} value||value.Save!=lastSave||value.World!=state.World||value.Schedule.Order.Length==0)return null;
            var s=value.Schedule;return new{encounter=s.Encounter,round=s.Round,index=s.Index,owner=value.Owner,interrupt=value.Interrupt,team=value.Team==0?0:-1,
                order=s.Order.Select(t=>new{t.Kind,Id=t.Kind==1?t.Id:0}).ToArray()};
        }
    }
}
