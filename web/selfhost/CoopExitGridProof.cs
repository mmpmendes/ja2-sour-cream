using Microsoft.Data.Sqlite;

sealed partial class CoopLobby
{
    bool undergroundEnabled;
    sealed record ExitOffer(int Actor,int Grid,int X,int Y,int Z);
    sealed record ExitPublicOffer(int Actor,int Grid);
    sealed record ExitPlan(ExitOffer Offer,RosterMember[] Members,RosterFrame Before,InventoryFrame Inventory,uint World,int FromX,int FromY,int FromZ,bool Load);
    sealed record ExitReceipt(int Actor,int Group,int Grid,int FromX,int FromY,int FromZ,int X,int Y,int Z,bool Load,uint World);
    void CreateExitLedger(SqliteConnection c)=>Cmd(c,null,"""
      CREATE TABLE IF NOT EXISTS coop_exit_grid(campaign_id TEXT NOT NULL,account_id TEXT NOT NULL,request_id TEXT NOT NULL,generation INTEGER NOT NULL,checkpoint_hash TEXT NOT NULL,actor INTEGER NOT NULL,group_id INTEGER NOT NULL,grid INTEGER NOT NULL,from_x INTEGER NOT NULL,from_y INTEGER NOT NULL,from_z INTEGER NOT NULL,to_x INTEGER NOT NULL,to_y INTEGER NOT NULL,to_z INTEGER NOT NULL,loaded INTEGER NOT NULL,world INTEGER NOT NULL,PRIMARY KEY(campaign_id,account_id,request_id));
      """).ExecuteNonQuery();
    void CommitExitGrid(SqliteConnection c,SqliteTransaction tx,string id,long generation,string hash,PendingCommand p,ExitReceipt? r){
        if(p.Exit==null){if(r!=null)throw new InvalidDataException("Unexpected exit receipt.");return;}
        if(r==null||!undergroundEnabled)throw new InvalidDataException("Missing exit receipt.");
        Cmd(c,tx,"INSERT INTO coop_exit_grid VALUES($id,$a,$r,$g,$h,$p,$group,$grid,$fx,$fy,$fz,$x,$y,$z,$l,$w)",("$id",id),("$a",p.Account),("$r",p.Request.RequestId!),("$g",generation+1),("$h",hash),("$p",r.Actor),("$group",r.Group),("$grid",r.Grid),("$fx",r.FromX),("$fy",r.FromY),("$fz",r.FromZ),("$x",r.X),("$y",r.Y),("$z",r.Z),("$l",r.Load?1:0),("$w",(long)r.World)).ExecuteNonQuery();
    }
    sealed partial class SessionWorker
    {
        bool undergroundTracking;
        readonly Dictionary<string,(long Revision,ExitOffer[] Offers)> exitOffers=[];
        void ReadExitOffers(string ipc){
            if(!undergroundTracking)return;
            foreach(var p in profiles){
                if(currentRoster is not {} roster||!tacticalViews.TryGetValue(p.Account,out var view)||view.Sector==null||view.Save!=lastSave||view.RosterRev!=roster.Revision){exitOffers.Remove(p.Account);continue;}
                var f=new FileInfo(Path.Combine(ipc,$"exit-offers-{p.Slot}"));if(!f.Exists)continue;
                if(f.LinkTarget!=null||f.Length is <=0 or >65536)throw new InvalidDataException("Exit offers length.");
                var rows=File.ReadAllText(f.FullName).Trim().Split('\n');var h=rows[0].Split(' ');
                if(h.Length!=5||h[0]!="exit-offers-1"||!long.TryParse(h[1],out var rev)||!long.TryParse(h[2],out var save)||!long.TryParse(h[3],out var rosterRev)||IntField(h[4],1,2)!=p.Slot)throw new InvalidDataException("Exit offer header.");
                if(rev!=view.Rev||save!=lastSave||rosterRev!=roster.Revision){exitOffers.Remove(p.Account);continue;}
                var offers=new List<ExitOffer>();foreach(var row in rows.Skip(1)){
                    var x=row.Split(' ');if(x.Length!=5)throw new InvalidDataException("Exit offer shape.");
                    var offer=new ExitOffer(IntField(x[0],0,199),IntField(x[1],0,25599),IntField(x[2],1,16),IntField(x[3],1,16),IntField(x[4],0,3));
                    if(!view.Actors.Any(a=>a.Owner==p.Slot&&a.Id==offer.Actor)||offer.X==view.Sector[0]&&offer.Y==view.Sector[1]&&offer.Z==view.Sector[2])throw new InvalidDataException("Exit offer binding.");
                    offers.Add(offer);
                }
                if(offers.Count>18*49||offers.Select(x=>(x.Actor,x.Grid)).Distinct().Count()!=offers.Count)throw new InvalidDataException("Exit offers count.");
                exitOffers[p.Account]=(rev,offers.ToArray());
            }
        }
        ExitPublicOffer[] PublicExitOffers(string account)=>exitOffers.TryGetValue(account,out var v)&&tacticalViews.TryGetValue(account,out var t)&&v.Revision==t.Rev&&t.Save==lastSave&&!dirty?v.Offers.Select(x=>new ExitPublicOffer(x.Actor,x.Grid)).ToArray():[];
        ExitPlan? PlanExitGrid(string account,CommandRequest r,TacticalFrame view,int slot){
            if(!undergroundTracking||currentRoster is not {} roster||currentInventory is not {} inv||inv.Save!=lastSave||inv.RosterRev!=roster.Revision||view.Sector==null||!exitOffers.TryGetValue(account,out var list)||list.Revision!=view.Rev)return null;
            var offer=list.Offers.SingleOrDefault(x=>x.Actor==r.Actor&&x.Grid==r.Grid);if(offer==null)return null;
            var actor=roster.Members.SingleOrDefault(m=>m.Profile==r.Actor&&m.Slot==slot&&m.State=="active"&&m.Life>=15&&m.Group>0&&m.Assignment<20&&!m.Between&&m.X==view.Sector[0]&&m.Y==view.Sector[1]&&m.Z==view.Sector[2]);
            if(actor==null)return null;
            var members=roster.Members.Where(m=>m.Group==actor.Group&&m.State=="active").ToArray();
            if(members.Length==0||members.Any(m=>m.Slot!=slot||m.Between||m.Life<15||m.X!=actor.X||m.Y!=actor.Y||m.Z!=actor.Z||m.Assignment!=actor.Assignment))return null;
            bool load=!roster.Members.Any(m=>m.Group!=actor.Group&&m.State=="active"&&!m.Between&&m.X==actor.X&&m.Y==actor.Y&&m.Z==actor.Z);
            return new(offer,members,roster,inv,state.World,actor.X,actor.Y,actor.Z,load);
        }
        ExitReceipt? ReadExitReceipt(string ipc,long save,PendingCommand p,uint world,LifeCheckpoint? life){
            if(p.Exit is not {} plan)return null;
            var f=new FileInfo(Path.Combine(ipc,$"checkpoint-{save}.exit"));if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >512)throw new InvalidDataException("Exit receipt missing.");
            var x=File.ReadAllText(f.FullName).Trim().Split(' ');if(x.Length!=13||x[0]!="exit-grid-1"||!long.TryParse(x[1],out var seq)||seq!=p.NativeSeq||!uint.TryParse(x[12],out var stamp)||stamp!=world||world!=plan.World||life==null)throw new InvalidDataException("Exit receipt binding.");
            var r=new ExitReceipt(IntField(x[2],0,199),IntField(x[3],1,255),IntField(x[4],0,25599),IntField(x[5],1,16),IntField(x[6],1,16),IntField(x[7],0,3),IntField(x[8],1,16),IntField(x[9],1,16),IntField(x[10],0,3),IntField(x[11],0,1)==1,stamp);
            if(r.Actor!=p.Request.Actor||r.Group!=plan.Members[0].Group||r.Grid!=plan.Offer.Grid||r.FromX!=plan.FromX||r.FromY!=plan.FromY||r.FromZ!=plan.FromZ||r.X!=plan.Offer.X||r.Y!=plan.Offer.Y||r.Z!=plan.Offer.Z||r.Load!=plan.Load)throw new InvalidDataException("Original exit destination mismatch.");
            var ids=plan.Members.Select(m=>m.Profile).ToHashSet();var expected=plan.Before.Members.Select(m=>ids.Contains(m.Profile)?m with{X=r.X,Y=r.Y,Z=r.Z}:m);
            if(!life.Frame.Members.SequenceEqual(expected)||!ReadInventoryCheckpoint(ipc,save,life.Frame).Entries.SequenceEqual(plan.Inventory.Entries)||life.Arrivals.Length!=0||life.Departures.Length!=0)throw new InvalidDataException("Original exit changed other private/group state.");return r;
        }
    }
}
