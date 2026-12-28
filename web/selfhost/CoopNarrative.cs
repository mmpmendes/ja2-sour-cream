using Microsoft.Data.Sqlite;
using System.Text;
using System.Text.Json;

// Only original actually played global narrative subtitles, not hidden NPC scripts.
sealed partial class CoopLobby
{
    sealed record NarrativeLine(string Speaker,string Text);
    sealed record NarrativeReceipt(uint World,int Id,NarrativeLine[] Lines);
    sealed record NarrativeFrame(long Revision,uint World,int Id,bool Active,NarrativeLine[] Lines);
    void CreateNarrativeLedger(SqliteConnection c)=>Cmd(c,null,"""
        CREATE TABLE IF NOT EXISTS coop_narrative(campaign_id TEXT NOT NULL REFERENCES campaign(id),generation INTEGER NOT NULL,hash TEXT NOT NULL,world INTEGER NOT NULL,scene INTEGER NOT NULL,lines TEXT NOT NULL,PRIMARY KEY(campaign_id,generation));
        """).ExecuteNonQuery();
    void CommitNarrative(SqliteConnection c,SqliteTransaction tx,string id,long generation,string hash,NarrativeReceipt? receipt){
        if(receipt==null)return;
        Cmd(c,tx,"INSERT INTO coop_narrative VALUES($id,$g,$h,$w,$s,$l)",("$id",id),("$g",checked(generation+1)),("$h",hash),("$w",(long)receipt.World),("$s",receipt.Id),("$l",JsonSerializer.Serialize(receipt.Lines))).ExecuteNonQuery();
    }
    NarrativeReceipt? LastNarrative(string id){
        if(!npcStoryEnabled||!clockEnabled||!encounterEnabled)return null;
        using var c=Open();using var q=Cmd(c,null,"SELECT world,scene,lines FROM coop_narrative WHERE campaign_id=$id ORDER BY generation DESC LIMIT 1",("$id",id));using var x=q.ExecuteReader();
        return x.Read()?new((uint)x.GetInt64(0),x.GetInt32(1),JsonSerializer.Deserialize<NarrativeLine[]>(x.GetString(2))??[]):null;
    }
    static string NarrativeText(string value,int max){
        if(value=="-")return "";
        if(value.Length is <2||value.Length>max*2||value.Length%2!=0||!value.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f'))throw new InvalidDataException("Original narrative text.");
        return new UTF8Encoding(false,true).GetString(Convert.FromHexString(value));
    }
    static NarrativeLine[] ParseNarrativeLines(string[] lines,int count){
        if(count is <0 or >256||lines.Length!=count+1)throw new InvalidDataException("Original narrative size.");return lines.Skip(1).Select(line=>{var p=line.TrimEnd('\r').Split(' ');if(p.Length!=2)throw new InvalidDataException("Original narrative row.");return new NarrativeLine(NarrativeText(p[0],512),NarrativeText(p[1],4096));}).ToArray();
    }
    sealed partial class SessionWorker
    {
        NarrativeFrame? currentNarrative;long narrativeRevision,lastNativeNarrativeRevision;bool narrativeLoaded;
        void EnsureNarrativeLoaded(){if(narrativeLoaded||!npcStoryTracking||!clockTracking||!encounterTracking)return;narrativeLoaded=true;var saved=owner.LastNarrative(id);if(saved!=null)currentNarrative=new(++narrativeRevision,saved.World,saved.Id,false,saved.Lines);}
        void ReadNarrativeView(string ipc,uint world){
            if(!npcStoryTracking||!clockTracking||!encounterTracking)return;EnsureNarrativeLoaded();var f=new FileInfo(Path.Combine(ipc,"narrative-view"));if(!f.Exists)return;
            if(f.LinkTarget!=null||f.Length is <=0 or >262144)throw new InvalidDataException("Original narrative view.");var lines=File.ReadAllText(f.FullName).TrimEnd('\r','\n').Split('\n');var h=lines[0].TrimEnd('\r').Split(' ');
            if(h.Length!=6||h[0]!="narrative-view-1"||!long.TryParse(h[1],out var revision)||revision<=0||!long.TryParse(h[2],out var save)||save<0||!uint.TryParse(h[3],out var stamp)||!int.TryParse(h[4],out var scene)||scene is <0 or >16||!int.TryParse(h[5],out var count))throw new InvalidDataException("Original narrative view header.");
            if(stamp!=world||save!=lastSave||revision==lastNativeNarrativeRevision)return;if(revision<lastNativeNarrativeRevision)throw new InvalidDataException("Original narrative revision.");
            currentNarrative=new(++narrativeRevision,stamp,scene,true,ParseNarrativeLines(lines,count));lastNativeNarrativeRevision=revision;
        }
        NarrativeReceipt? ReadNarrativeCheckpoint(string ipc,long save,uint stamp,int scene){
            if(!npcStoryTracking)return null;
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.narrative"));if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >262144)throw new InvalidDataException("Missing original narrative transcript.");var lines=File.ReadAllText(f.FullName).TrimEnd('\r','\n').Split('\n');var h=lines[0].TrimEnd('\r').Split(' ');
            if(h.Length!=4||h[0]!="narrative-1"||!uint.TryParse(h[1],out var world)||world!=stamp||!int.TryParse(h[2],out var originalScene)||originalScene!=scene||!int.TryParse(h[3],out var count))throw new InvalidDataException("Original narrative checkpoint header.");return new(world,scene,ParseNarrativeLines(lines,count));
        }
    }
}
