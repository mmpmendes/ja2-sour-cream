using System.Text;
using Microsoft.Data.Sqlite;

sealed partial class CoopLobby
{
    bool npcEnabled,npcStoryEnabled,realtimeNpcEnabled;
    sealed record NpcPlan(TacticalActor Actor,uint World,InventoryFrame Inventory,InventoryEntry? Letter,RosterFrame Before);
    sealed record NpcView(long Revision,long Operation,int Slot,int Actor,int Target,bool Active,bool Ready,bool Talking,long ChoiceSequence,bool ChoiceApplied,int Salary,string Subtitle);
    sealed record NpcChoiceRequest(long Epoch,string? RequestId,long Operation,long Revision,int Choice);
    sealed record NpcChoiceReply(string? RequestId,string Result);
    sealed record NpcChoicePending(string Account,NpcChoiceRequest Request,long Serial,bool Sent,long Started);
    sealed record NpcReceipt(int Actor,int Target,string Kind,int Pocket,int BeforeDelivered,int Delivered,int BeforeRead,int Read,int BeforeQuest,int Quest,bool Given,bool TargetHasLetter,uint World,NpcStoryReceipt? Story=null,RpcReceipt[]? Rpc=null);
    sealed record NpcStoryReceipt(int Actor,int Group,int FromX,int FromY,int FromZ,int X,int Y,int Z,uint World);
    sealed record RebelGuide(string Account,int Profile);
    // The original letter presentation commits the guide owner. Until the
    // original first basement transition, unrelated players cannot trigger
    // its pending scripted callback by advancing the shared tactical motor.
    RebelGuide? PendingRebelGuide(string id)
    {
        using var c=Open();using var q=Cmd(c,null,"""
            SELECT n.account_id,n.actor FROM coop_npc_action n
            WHERE n.campaign_id=$id AND n.target=101 AND n.kind='npc-letter' AND n.delivered=1 AND n.given=1
              AND NOT EXISTS(SELECT 1 FROM coop_npc_story s WHERE s.campaign_id=n.campaign_id AND s.generation>n.generation
                 AND s.from_x=10 AND s.from_y=1 AND s.from_z=0 AND s.to_x=10 AND s.to_y=1 AND s.to_z=1)
            ORDER BY n.generation DESC LIMIT 1
            """,("$id",id));
        using var row=q.ExecuteReader();return row.Read()?new(row.GetString(0),row.GetInt32(1)):null;
    }
    static bool IsNpcAction(string? action)=>action is "npc-talk" or "npc-letter" or "npc-wait";
    void CreateNpcLedger(SqliteConnection c)=>Cmd(c,null,"""
      CREATE TABLE IF NOT EXISTS coop_npc_action(campaign_id TEXT NOT NULL,account_id TEXT NOT NULL,request_id TEXT NOT NULL,generation INTEGER NOT NULL,checkpoint_hash TEXT NOT NULL,actor INTEGER NOT NULL,target INTEGER NOT NULL,kind TEXT NOT NULL,pocket INTEGER NOT NULL,delivered INTEGER NOT NULL,read_letter INTEGER NOT NULL,quest INTEGER NOT NULL,given INTEGER NOT NULL,world INTEGER NOT NULL,PRIMARY KEY(campaign_id,account_id,request_id));
      """).ExecuteNonQuery();
    void CreateNpcStoryLedger(SqliteConnection c)=>Cmd(c,null,"""
      CREATE TABLE IF NOT EXISTS coop_npc_story(campaign_id TEXT NOT NULL,account_id TEXT NOT NULL,request_id TEXT NOT NULL,generation INTEGER NOT NULL,checkpoint_hash TEXT NOT NULL,actor INTEGER NOT NULL,group_id INTEGER NOT NULL,from_x INTEGER NOT NULL,from_y INTEGER NOT NULL,from_z INTEGER NOT NULL,to_x INTEGER NOT NULL,to_y INTEGER NOT NULL,to_z INTEGER NOT NULL,world INTEGER NOT NULL,PRIMARY KEY(campaign_id,account_id,request_id));
      """).ExecuteNonQuery();
    void CommitNpc(SqliteConnection c,SqliteTransaction tx,string id,long generation,string hash,PendingCommand p,NpcReceipt? r){
        if(p.Npc==null){if(r!=null)throw new InvalidDataException("Unexpected NPC receipt.");return;}
        if(r==null||!npcEnabled)throw new InvalidDataException("Missing NPC receipt.");
        Cmd(c,tx,"INSERT INTO coop_npc_action VALUES($id,$a,$r,$g,$h,$p,$t,$k,$s,$d,$l,$q,$v,$w)",("$id",id),("$a",p.Account),("$r",p.Request.RequestId!),("$g",generation+1),("$h",hash),("$p",r.Actor),("$t",r.Target),("$k",r.Kind),("$s",r.Pocket),("$d",r.Delivered),("$l",r.Read),("$q",r.Quest),("$v",r.Given?1:0),("$w",(long)r.World)).ExecuteNonQuery();
        if(r.Story is {} story){
            if(!npcStoryEnabled)throw new InvalidDataException("Unexpected NPC story transition.");
            Cmd(c,tx,"INSERT INTO coop_npc_story VALUES($id,$a,$r,$g,$h,$p,$group,$fx,$fy,$fz,$x,$y,$z,$w)",("$id",id),("$a",p.Account),("$r",p.Request.RequestId!),("$g",generation+1),("$h",hash),("$p",story.Actor),("$group",story.Group),("$fx",story.FromX),("$fy",story.FromY),("$fz",story.FromZ),("$x",story.X),("$y",story.Y),("$z",story.Z),("$w",(long)story.World)).ExecuteNonQuery();
        }
    }
    sealed partial class SessionWorker
    {
        bool npcTracking,npcStoryTracking,realtimeNpcTracking;
        NpcView? currentNpc;
        NpcChoicePending? pendingNpcChoice;
        long npcChoiceSerial;
        readonly Dictionary<string,(NpcChoiceRequest Request,NpcChoiceReply Reply)> npcChoiceReplies=[];
        NpcPlan? PlanNpc(CommandRequest r,TacticalFrame view,int slot){
            if(!npcTracking||r.Action=="npc-wait"&&!npcStoryTracking||currentRoster is not {} roster||currentInventory is not {} inv||inv.Save!=lastSave||inv.RosterRev!=currentRoster?.Revision)return null;
            var actor=view.Actors.SingleOrDefault(a=>a.Id==r.Actor&&a.Owner==slot);
            if(actor==null||!(r.Action=="npc-wait"&&r.ContactId==null&&r.Grid==null)&&!view.Actors.Any(a=>a.Id==r.ContactId&&a.Grid==r.Grid&&a.Owner==0&&a.Team==4))return null;
            var letter=r.Action=="npc-letter"?inv.Entries.SingleOrDefault(e=>e.Profile==r.Actor&&e.Owner==slot&&e.Slot==r.Pocket&&e.Item==227&&e.Count==1):null;
            if(r.Action=="npc-letter"&&letter==null)return null;
            return new(actor,state.World,inv,letter,roster);
        }
        NpcPlan? PlanNpcWalk(CommandRequest r,TacticalFrame view,int slot)
        {
            if(!npcStoryTracking||r.Action!="walk"||view.Sector is not [10,1,0]||currentRoster is not {} roster||currentInventory is not {} inv||inv.Save!=lastSave||inv.RosterRev!=roster.Revision)return null;
            var actor=view.Actors.SingleOrDefault(a=>a.Id==r.Actor&&a.Owner==slot);
            if(actor==null||actor.Level!=0||actor.Grid==r.Grid||view.Actors.Any(a=>a.Grid==r.Grid&&a.Level==0))return null;
            return new(actor,state.World,inv,null,roster);
        }
        NpcView? PublicNpc(string account)=>pendingCommand?.Npc!=null&&pendingCommand.Account==account?currentNpc:null;
        public NpcChoiceReply SubmitNpcChoice(string account,NpcChoiceRequest r){
            lock(gate){
                if(r.Choice is 9 or 10)return SubmitSurrenderChoice(account,r);
                if(!npcTracking||!ValidId(r.RequestId)||r.Epoch!=epoch||r.Choice is not (0 or 1 or 2 or 3 or 5 or 6 or 7 or 8 or 11 or 12)||r.Choice==5&&(!CanRecruitRpc(currentNpc?.Target??-1)))return new(r.RequestId,"invalid");
                if(pendingCommand is not {} p||p.Npc==null||p.Account!=account||!IsActive(account)||p.Request.Action=="walk"&&r.Choice is not (7 or 8))return new(r.RequestId,"forbidden");
                if(npcChoiceReplies.TryGetValue(r.RequestId!,out var old))return old.Request==r?old.Reply:new(r.RequestId,"conflict");
                if(!AllActivePresent)return new(r.RequestId,"absent");
                if(currentNpc is not {} n||n.Operation!=r.Operation||n.Revision!=r.Revision||!n.Active||(r.Choice==8?!n.Talking:!n.Ready)||(n.Salary>0)!=(r.Choice is 11 or 12))return new(r.RequestId,"stale-view");
                if(pendingNpcChoice!=null)return new(r.RequestId,"busy");
                if(npcChoiceReplies.Count>=256)return new(r.RequestId,"unavailable");
                var reply=new NpcChoiceReply(r.RequestId,"pending");npcChoiceReplies.Add(r.RequestId!,(r,reply));
                pendingNpcChoice=new(account,r,++npcChoiceSerial,false,clock.ElapsedMilliseconds);return reply;
            }
        }
        void DispatchNpcChoice(string ipc){
            if(pendingNpcChoice is not {} p||p.Sent||!AllActivePresent)return;
            var tmp=Path.Combine(ipc,"npc-choice.new");File.WriteAllText(tmp,FormattableString.Invariant($"{p.Request.Operation} {p.Serial} {p.Request.Revision} {p.Request.Choice}\n"));File.Move(tmp,Path.Combine(ipc,"npc-choice"),true);pendingNpcChoice=p with{Sent=true,Started=clock.ElapsedMilliseconds};
        }
        void ReadNpcView(string ipc,uint world){
            if(!npcTracking||pendingCommand is not {} p||p.Npc==null){currentNpc=null;return;}
            var f=new FileInfo(Path.Combine(ipc,"npc-view"));if(!f.Exists)return;
            if(f.LinkTarget!=null||f.Length is <=0 or >10000)throw new InvalidDataException("NPC view length.");
            var rows=File.ReadAllText(f.FullName).Trim().Split('\n');if(rows.Length!=2)throw new InvalidDataException("NPC view rows.");
            var h=rows[0].Split(' ');if(h.Length!=4||h[0]!="npc-view-2"||!long.TryParse(h[1],out var rev)||rev<=0||!uint.TryParse(h[2],out var stamp)||stamp!=world||!long.TryParse(h[3],out var save)||save!=lastSave)return;
            if(rows[1]=="none")return;
            var x=rows[1].Split(' ');if(x.Length!=11||!long.TryParse(x[0],out var operation)||operation!=p.NativeSeq||!long.TryParse(x[7],out var serial)||serial<0)throw new InvalidDataException("NPC view binding.");
            int slot=IntField(x[1],1,2),actor=IntField(x[2],0,199),target=IntField(x[3],-1,199);bool active=IntField(x[4],0,1)==1,ready=IntField(x[5],0,1)==1,talking=IntField(x[6],0,1)==1,applied=IntField(x[8],0,1)==1;
            int salary=IntField(x[9],0,32767);
            if(slot!=p.Npc.Actor.Owner||actor!=p.Request.Actor||(!active&&(target!=-1||ready||talking||salary!=0||x[10]!="-"))||
               salary>0&&(!rpcSalaryTracking||!IsPaidRpcCandidate(target)||!active||!ready||talking))throw new InvalidDataException("Foreign NPC view.");
            string subtitle=x[10]=="-"?"":new UTF8Encoding(false,true).GetString(Convert.FromHexString(x[10]));
            if(subtitle.Length>4096)throw new InvalidDataException("NPC subtitle length.");
            currentNpc=new(rev,operation,slot,actor,target,active,ready,talking,serial,applied,salary,subtitle);
            if(active)pendingCommand=p with {Started=clock.ElapsedMilliseconds};
            if(pendingNpcChoice is {} choice&&(serial>=choice.Serial||rev!=choice.Request.Revision||choice.Sent&&clock.ElapsedMilliseconds-choice.Started>5000)){
                var result=serial==choice.Serial&&applied?"applied":"stale-view";npcChoiceReplies[choice.Request.RequestId!]=(choice.Request,new(choice.Request.RequestId,result));pendingNpcChoice=null;
            }
        }
        NpcReceipt? ReadNpcReceipt(string ipc,long save,PendingCommand p,uint world,LifeCheckpoint? life){
            if(p.Npc is not {} plan)return null;
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.npc"));if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >512)throw new InvalidDataException("NPC receipt missing.");
            var x=File.ReadAllText(f.FullName).Trim().Split(' ');if(x.Length!=15||x[0]!="npc-action-1"||!long.TryParse(x[1],out var seq)||seq!=p.NativeSeq||!uint.TryParse(x[14],out var stamp)||stamp!=world||stamp!=plan.World||life==null)throw new InvalidDataException("NPC receipt binding.");
            var r=new NpcReceipt(IntField(x[2],0,199),IntField(x[3],-1,199),x[4],IntField(x[5],-1,18),IntField(x[6],0,1),IntField(x[7],0,1),IntField(x[8],0,1),IntField(x[9],0,1),IntField(x[10],0,2),IntField(x[11],0,2),IntField(x[12],0,1)==1,IntField(x[13],0,1)==1,stamp);
            if(r.Actor!=p.Request.Actor||r.Kind!=p.Request.Action||((p.Request.Action=="walk"||p.Request.Action=="npc-wait"&&p.Request.ContactId==null)?r.Target!=-1:r.Target is not (57 or 101)&&(!npcStoryTracking||r.Target is not (58 or 59 or 60 or 114)&&!CanRecruitRpc(r.Target)))||r.Pocket!=(p.Request.Pocket??-1)||r.Given&&(plan.Letter==null||!r.TargetHasLetter&&r.Delivered==0&&r.Read==0))throw new InvalidDataException("NPC original outcome mismatch.");
            var added=ReadRpcReceipt(ipc,save,p,world,life);var addedIds=added.Select(x=>x.Profile).ToHashSet();
            var after=ReadInventoryCheckpoint(ipc,save,life.Frame).Entries;
            var expected=plan.Inventory.Entries.Select(e=>r.Given&&e.Profile==r.Actor&&e.Slot==r.Pocket?e with {Item=0,Count=0,Condition=0,Fingerprint="0000000000000000",Money=0}:e);
            if(!after.Where(x=>!addedIds.Contains(x.Profile)).SequenceEqual(expected))throw new InvalidDataException("NPC inventory did not reconcile.");
            var storyFile=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.npc-story"));
            if(!storyFile.Exists){if(!life.Frame.Members.Where(m=>!addedIds.Contains(m.Profile)).SequenceEqual(plan.Before.Members))throw new InvalidDataException("Unexpected NPC group mutation.");return r with{Rpc=added};}
            if(!npcStoryTracking||storyFile.LinkTarget!=null||storyFile.Length is <=0 or >512)throw new InvalidDataException("Unexpected NPC story receipt.");
            var t=File.ReadAllText(storyFile.FullName).Trim().Split(' ');
            if(t.Length!=11||t[0]!="npc-story-1"||!long.TryParse(t[1],out var n)||n!=p.NativeSeq||!uint.TryParse(t[10],out var w)||w!=world)throw new InvalidDataException("NPC story receipt binding.");
            var story=new NpcStoryReceipt(IntField(t[2],0,199),IntField(t[3],1,255),IntField(t[4],1,16),IntField(t[5],1,16),IntField(t[6],0,1),IntField(t[7],1,16),IntField(t[8],1,16),IntField(t[9],0,1),w);
            var actor=plan.Before.Members.SingleOrDefault(m=>m.Profile==r.Actor&&m.Slot==plan.Actor.Owner&&m.State=="active");
            if(actor==null||story.Actor!=r.Actor||actor.Group!=story.Group||actor.X!=story.FromX||actor.Y!=story.FromY||actor.Z!=story.FromZ||story.FromX!=10||story.FromY!=1||story.X!=10||story.Y!=1||Math.Abs(story.Z-story.FromZ)!=1)throw new InvalidDataException("Original rebel destination mismatch.");
            var members=plan.Before.Members.Where(m=>m.Group==story.Group&&m.State=="active").ToArray();
            if(members.Length==0||members.Any(m=>m.Slot!=actor.Slot||m.Between||m.Life<15||m.X!=actor.X||m.Y!=actor.Y||m.Z!=actor.Z||m.Assignment!=actor.Assignment))throw new InvalidDataException("Unowned rebel group transition.");
            var ids=members.Select(m=>m.Profile).ToHashSet();var next=plan.Before.Members.Select(m=>ids.Contains(m.Profile)?m with{X=story.X,Y=story.Y,Z=story.Z}:m);
            // Some original recruitment records also leave the hideout. The
            // combined checkpoint must reconcile both effects atomically.
            if(added.Any(x=>x.Group!=story.Group||x.Slot!=actor.Slot||x.X!=story.X||x.Y!=story.Y||x.Z!=story.Z)||
               !next.SequenceEqual(life.Frame.Members.Where(m=>!addedIds.Contains(m.Profile)))||life.Departures.Length!=0||life.Arrivals.Length!=0)throw new InvalidDataException("NPC story changed other groups.");
            return r with{Story=story,Rpc=added};
        }
        void FinishNpcAction(){currentNpc=null;pendingNpcChoice=null;npcChoiceReplies.Clear();}
    }
}
