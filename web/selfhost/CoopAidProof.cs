using Microsoft.Data.Sqlite;

// Private receipts of original first-aid service effects; no clinical
// calculation is reimplemented in the server or supplied by the browser.
sealed partial class CoopLobby
{
    bool aidEnabled,realtimeAidEnabled;
    sealed record AidEffect(int Giver,int GiverSlot,int Target,int TargetSlot,int BeforeAP,int AfterAP,int BeforeKit,int AfterKit,int BeforeBleeding,int AfterBleeding,int BeforeLife,int AfterLife,uint World);
    void CreateAidLedger(SqliteConnection c)=>Cmd(c,null,"""
      CREATE TABLE IF NOT EXISTS coop_aid_effect(campaign_id TEXT NOT NULL REFERENCES campaign(id),generation INTEGER NOT NULL,ordinal INTEGER NOT NULL,checkpoint_hash TEXT NOT NULL,
        giver INTEGER NOT NULL,giver_slot INTEGER NOT NULL,target INTEGER NOT NULL,target_slot INTEGER NOT NULL,
        before_ap INTEGER NOT NULL,after_ap INTEGER NOT NULL,before_kit INTEGER NOT NULL,after_kit INTEGER NOT NULL,
        before_bleeding INTEGER NOT NULL,after_bleeding INTEGER NOT NULL,before_life INTEGER NOT NULL,after_life INTEGER NOT NULL,world INTEGER NOT NULL,
        PRIMARY KEY(campaign_id,generation,ordinal));
      """).ExecuteNonQuery();
    void CommitAid(SqliteConnection c,SqliteTransaction tx,string id,long generation,string hash,LifeCheckpoint life){
        if(!aidEnabled){if(life.Aid!=null)throw new InvalidDataException("Unexpected aid checkpoint.");return;}
        var rows=life.Aid??throw new InvalidDataException("Missing original aid journal.");int ordinal=0;
        foreach(var r in rows){
            if(!life.Frame.Members.Any(m=>m.Profile==r.Giver&&m.Slot==r.GiverSlot)||!life.Frame.Members.Any(m=>m.Profile==r.Target&&m.Slot==r.TargetSlot))throw new InvalidDataException("Original aid ownership mismatch.");
            Cmd(c,tx,"INSERT INTO coop_aid_effect VALUES($id,$g,$n,$h,$p,$s,$t,$o,$ba,$aa,$bk,$ak,$bb,$ab,$bl,$al,$w)",
              ("$id",id),("$g",checked(generation+1)),("$n",ordinal++),("$h",hash),("$p",r.Giver),("$s",r.GiverSlot),("$t",r.Target),("$o",r.TargetSlot),
              ("$ba",r.BeforeAP),("$aa",r.AfterAP),("$bk",r.BeforeKit),("$ak",r.AfterKit),("$bb",r.BeforeBleeding),("$ab",r.AfterBleeding),("$bl",r.BeforeLife),("$al",r.AfterLife),("$w",(long)r.World)).ExecuteNonQuery();
        }
    }
    sealed partial class SessionWorker
    {
        bool aidTracking,realtimeAidTracking;
        AidEffect[]? ReadAidJournal(string ipc,long save){
            if(!aidTracking)return null;
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.aid"));if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >16384)throw new InvalidDataException("Original aid journal missing.");
            var lines=File.ReadAllText(f.FullName).Trim().Split('\n');var head=lines[0].TrimEnd('\r').Split(' ');
            if(head.Length!=2||head[0]!="aid-1"||!int.TryParse(head[1],out var n)||n is <0 or >128||lines.Length!=n+1)throw new InvalidDataException("Invalid aid journal header.");
            var stampFile=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.world"));if(!stampFile.Exists||stampFile.LinkTarget!=null||stampFile.Length>32||!uint.TryParse(File.ReadAllText(stampFile.FullName).Trim(),out var stamp))throw new InvalidDataException("Original aid world missing.");
            List<AidEffect> rows=[];
            foreach(var line in lines.Skip(1)){
                var x=line.TrimEnd('\r').Split(' ');if(x.Length!=13||!uint.TryParse(x[12],out var world))throw new InvalidDataException("Invalid aid effect.");
                var r=new AidEffect(IntField(x[0],0,199),IntField(x[1],1,2),IntField(x[2],0,199),IntField(x[3],1,2),IntField(x[4],0,127),IntField(x[5],-128,127),IntField(x[6],1,65535),IntField(x[7],0,65535),IntField(x[8],0,100),IntField(x[9],0,100),IntField(x[10],1,100),IntField(x[11],1,100),world);
                if(r.World!=stamp||(r.Giver==r.Target&&r.GiverSlot!=r.TargetSlot)||r.BeforeAP<r.AfterAP||r.BeforeKit<=r.AfterKit||r.AfterBleeding>r.BeforeBleeding||r.AfterLife<r.BeforeLife||(r.BeforeBleeding==r.AfterBleeding&&r.BeforeLife==r.AfterLife))throw new InvalidDataException("Original aid effect did not reconcile.");
                rows.Add(r);
            }
            return rows.ToArray();
        }
    }
}
