using System.Globalization;
using System.Text.Json.Serialization;

// Limited A9 ground-level presentation contract. Native filters visibility;
// server validates the owner/actor mapping and exact shape before any send.
sealed partial class CoopLobby
{
    bool projectionEnabled;
    sealed record TacticalActor(int Id,int Owner,int Team,int Body,int Grid,double X,double Y,int Direction,int Animation,int Frame,int Height,int Level,int Held,int Face,string Name,string Head,string Pants,string Vest,string Skin);
    sealed record TacticalItem(int Slot,int Item,int Count,int Condition);
    sealed record TacticalGround(int Id,int Grid,int Level,int Item,int Count);
    sealed record TacticalDoor(int Id,bool Open);
    sealed record TacticalContainer(int Id,bool Open);
    sealed record TacticalContainerItem(int Id,int Grid,int Item,int Count);
    sealed record TacticalCondition(int Bleeding,int Breath,bool Collapsed,int AidCost,bool AidKit,bool Available,bool Servicing,int GameRounds,int ReloadPocket,int ReloadCost,[property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] bool? PausedMove=null,[property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] bool? Stealth=null,[property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] int? RoofGrid=null,[property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] int? RoofCost=null);
    sealed record TacticalPrivate(int Profile,int Life,int Ap,TacticalItem[] Inventory,[property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] TacticalCondition? Condition=null,[property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] string? Noise=null);
    sealed record TacticalFrame(long Rev,int View,int[]? Sector,TacticalActor[] Actors,TacticalPrivate? Private,TacticalGround[] Ground,TacticalPrivate[]? Privates=null,long Save=0,long RosterRev=0,TacticalDoor[]? Doors=null,int[]? Rooms=null,bool RemoteGround=false,TacticalContainer[]? Containers=null,TacticalContainerItem[]? ContainerItems=null);
    void MapProjectionProof(WebApplication app)
    {
        projectionEnabled=true;
        app.MapGet("/coop/replica/{id}",(HttpContext http,string id)=>
        {
            var a=Browser(http,false);
            if(a is null)return Results.Unauthorized();
            if(!ValidId(id)||SessionProfiles(id,a.Id) is null)return Results.NotFound();
            return Results.Content(Resource("coop-replica.html"),"text/html; charset=utf-8");
        });
        foreach(var (url,name,type) in new[]{
            ("/coop/replica.mjs","coop-replica.mjs","text/javascript"),
            ("/coop/projection.mjs","coop-projection.mjs","text/javascript"),
            ("/coop/shortcuts.mjs","coop-shortcuts.mjs","text/javascript"),
            ("/coop/replica.css","coop-replica.css","text/css")})
            app.MapGet(url,(HttpContext http)=>Browser(http,false) is null?Results.Unauthorized():Results.Content(Resource(name),type+"; charset=utf-8"));
    }
    static int IntField(string value,int min,int max)
    {
        if(!int.TryParse(value,NumberStyles.AllowLeadingSign,CultureInfo.InvariantCulture,out var n)||n<min||n>max)throw new InvalidDataException($"Projection integer outside [{min},{max}].");
        return n;
    }
    static double Coord(string value)
    {
        if(!double.TryParse(value,NumberStyles.Float,CultureInfo.InvariantCulture,out var n)||!double.IsFinite(n)||n<0||n>=1600)throw new InvalidDataException("Projection coordinate.");
        return n;
    }
    static string VisualHex(string value)
    {
        if(value=="-")return value;
        if(value.Length is <2 or >128||value.Length%2!=0||!value.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f'))throw new InvalidDataException("Projection string.");
        return value;
    }
    static TacticalFrame ParseTactical(string text,ProfileAssignment own,ProfileAssignment[] profiles)
    {
        if(text.Length>65536)throw new InvalidDataException();
        var rows=text.TrimEnd('\n','\r').Split('\n');
        var h=rows[0].TrimEnd('\r').Split(' ');
        if(!long.TryParse(h[0],NumberStyles.None,CultureInfo.InvariantCulture,out var rev)||rev<=0||rev>9007199254740991)throw new InvalidDataException();
        if(h.Length==2&&h[1]=="none"&&rows.Length==1)return new(rev,own.Slot,null,[],null,[]);
        if(h.Length!=4||h[1]!="9"||h[2]!="1"||h[3]!="0")throw new InvalidDataException("Unsupported tactical sector.");
        List<TacticalActor> actors=[];List<TacticalItem> items=[];List<TacticalGround> ground=[];
        int profile=-1,life=-1,ap=0;
        foreach(var row in rows.Skip(1))
        {
            var f=row.TrimEnd('\r').Split(' ');
            if(f[0]=="A"&&f.Length==20)
            {
                if(actors.Count>=40)throw new InvalidDataException();
                var id=IntField(f[1],0,1200);var owner=IntField(f[2],0,2);var team=IntField(f[3],0,4);var face=IntField(f[14],0,255);
                if(owner>0){if(team!=0||!profiles.Any(p=>p.Slot==owner&&p.Profile==id))throw new InvalidDataException();}
                else if(id<1000||team==0||face!=0||f[15]!="436f6e74616374")throw new InvalidDataException();
                actors.Add(new(id,owner,team,IntField(f[4],0,3),IntField(f[5],0,25599),Coord(f[6]),Coord(f[7]),
                    IntField(f[8],0,7),IntField(f[9],0,999),IntField(f[10],0,9999),IntField(f[11],0,15),IntField(f[12],0,0),
                    IntField(f[13],0,65535),face,VisualHex(f[15]),VisualHex(f[16]),VisualHex(f[17]),VisualHex(f[18]),VisualHex(f[19])));
            }
            else if(f[0]=="P"&&f.Length==4&&profile<0){profile=IntField(f[1],0,199);life=IntField(f[2],0,100);ap=IntField(f[3],-128,127);}
            else if(f[0]=="I"&&f.Length==5&&items.Count<19)items.Add(new(IntField(f[1],0,18),IntField(f[2],1,65535),IntField(f[3],1,8),IntField(f[4],-128,127)));
            else if(f[0]=="G"&&f.Length==6&&ground.Count<64)ground.Add(new(IntField(f[1],0,100000),IntField(f[2],0,25599),IntField(f[3],0,0),IntField(f[4],1,65535),IntField(f[5],1,8)));
            else throw new InvalidDataException("Invalid projection record.");
        }
        var ownActor=actors.SingleOrDefault(a=>a.Owner==own.Slot);
        if(ownActor is null||ownActor.Id!=own.Profile||profile!=own.Profile||actors.Select(x=>x.Id).Distinct().Count()!=actors.Count||
           items.Select(x=>x.Slot).Distinct().Count()!=items.Count||ground.Select(x=>x.Id).Distinct().Count()!=ground.Count||
           ground.Any(g=>g.Grid!=ownActor.Grid||g.Level!=ownActor.Level))throw new InvalidDataException("Unauthorized projection.");
        return new(rev,own.Slot,[9,1,0],actors.OrderBy(a=>a.Id).ToArray(),new(profile,life,ap,items.OrderBy(i=>i.Slot).ToArray()),ground.OrderBy(g=>g.Id).ToArray());
    }
    // V2 frames are bound to the committed roster before any private
    // records are decoded or delivered. The original V1 contract remains
    // unchanged when the multi-actor proof is disabled.
    static TacticalFrame? ParseTacticalMulti(string text,ProfileAssignment own,RosterFrame? roster,long save,bool dynamicSectors,bool undergroundSectors,bool namedNpc,bool aidCondition,bool pausedPath=false,bool paidNpc=false,bool stealthState=false,bool doorView=false,bool roomView=false,bool groundView=false,bool containerView=false,bool containerItemView=false)=>ParseTacticalMultiRoof(text,own,roster,save,dynamicSectors,undergroundSectors,namedNpc,aidCondition,pausedPath,paidNpc,stealthState,doorView,roomView,groundView,containerView,containerItemView,false);
    static TacticalFrame? ParseTacticalMultiRoof(string text,ProfileAssignment own,RosterFrame? roster,long save,bool dynamicSectors,bool undergroundSectors,bool namedNpc,bool aidCondition,bool pausedPath,bool paidNpc,bool stealthState,bool doorView,bool roomView,bool groundView,bool containerView,bool containerItemView,bool roofTracking)
    {
        if(roofTracking&&!aidCondition)throw new InvalidDataException("Roof offer requires own actor condition.");
        if(containerItemView&&!containerView)throw new InvalidDataException("Container loot requires owner B.");
        if(containerView&&(!doorView||!roomView||!groundView))throw new InvalidDataException("Container projection requires owner FOV.");
        if(text.Length>65536)throw new InvalidDataException("Multi projection size.");
        var rows=text.TrimEnd('\n','\r').Split('\n');var h=rows[0].TrimEnd('\r').Split(' ');
        if(h.Length is not (5 or 7)||h[1]!="v2"||!long.TryParse(h[0],NumberStyles.None,CultureInfo.InvariantCulture,out var rev)||rev<=0||rev>9007199254740991||
           !long.TryParse(h[2],NumberStyles.None,CultureInfo.InvariantCulture,out var nativeSave)||nativeSave<0||
           !long.TryParse(h[3],NumberStyles.None,CultureInfo.InvariantCulture,out var rosterRev)||rosterRev<=0)throw new InvalidDataException("Multi projection header.");
        if(roster==null||roster.Save!=save||nativeSave!=save||roster.Revision!=rosterRev)return null;
        if(h.Length==5&&h[4]=="none"&&rows.Length==1)return new(rev,own.Slot,null,[],null,[],[],save,rosterRev);
        if(h.Length!=7)throw new InvalidDataException("Unsupported tactical sector.");
        int sectorX=IntField(h[4],1,16),sectorY=IntField(h[5],1,16),sectorZ=IntField(h[6],0,undergroundSectors?3:0);
        if(!dynamicSectors&&(sectorX!=9||sectorY!=1))throw new InvalidDataException("Unsupported tactical sector.");
        List<TacticalActor> actors=[];List<TacticalPrivate> privateRows=[];List<TacticalItem>? items=null;List<TacticalGround> ground=[];List<TacticalDoor> doors=[];List<TacticalContainer> containers=[];List<TacticalContainerItem> containerItems=[];List<int> rooms=[];
        int profile=-1,life=-1,ap=0;TacticalCondition? condition=null;string? noise=null;
        void Flush(){
            if(items==null)return;
            if(items.Select(i=>i.Slot).Distinct().Count()!=items.Count)throw new InvalidDataException("Duplicate private inventory.");
            privateRows.Add(new(profile,life,ap,items.OrderBy(i=>i.Slot).ToArray(),condition,noise));items=null;noise=null;
        }
        foreach(var row in rows.Skip(1)){
            var f=row.TrimEnd('\r').Split(' ');
            if(f[0]=="A"&&f.Length==20&&items==null&&privateRows.Count==0&&ground.Count==0&&doors.Count==0&&containers.Count==0&&containerItems.Count==0&&rooms.Count==0){
                if(actors.Count>=40)throw new InvalidDataException();
                var id=IntField(f[1],0,1200);var owner=IntField(f[2],0,2);var team=IntField(f[3],0,4);var face=IntField(f[14],0,255);
                if(owner>0){
                    if(team!=0||!roster.Members.Any(m=>m.Profile==id&&m.Slot==owner&&m.State=="active"&&m.X==sectorX&&m.Y==sectorY&&m.Z==sectorZ&&!m.Between))throw new InvalidDataException("Multi actor ownership.");
                }else if(id<1000||team==0||face!=0||f[15]!="436f6e74616374"&&!(namedNpc&&team==4&&(f[15] is "466174696d61" or "4d696775656c" or "4361726c6f73" or "44696d69747269" or "497261" or "5061636f73"||paidNpc&&f[15] is "446576696e" or "48616d6f7573" or "536c6179" or "44796e616d6f" or "5368616e6b" or "49676779" or "56696e6365" or "436f6e726164" or "4d6164646f67")))throw new InvalidDataException();
                var body=IntField(f[4],0,17);if(body>3&&!(owner==0&&team==4&&body>=11))throw new InvalidDataException("Invalid civilian body.");
                actors.Add(new(id,owner,team,body,IntField(f[5],0,25599),Coord(f[6]),Coord(f[7]),
                    IntField(f[8],0,7),IntField(f[9],0,999),IntField(f[10],0,9999),IntField(f[11],0,15),IntField(f[12],0,roofTracking&&sectorZ==0&&body<=3?1:0),
                    IntField(f[13],0,65535),face,VisualHex(f[15]),VisualHex(f[16]),VisualHex(f[17]),VisualHex(f[18]),VisualHex(f[19])));
            }else if(f[0]=="P"&&f.Length==(aidCondition?14+(pausedPath?1:0)+(stealthState?1:0)+(roofTracking?2:0):4)&&ground.Count==0&&doors.Count==0&&containers.Count==0&&containerItems.Count==0&&rooms.Count==0){
                Flush();if(privateRows.Count>=18)throw new InvalidDataException();
                profile=IntField(f[1],0,199);life=IntField(f[2],1,100);ap=IntField(f[3],-128,127);
                condition=aidCondition?new(IntField(f[4],0,100),IntField(f[5],0,100),IntField(f[6],0,1)==1,IntField(f[7],1,127),IntField(f[8],0,1)==1,IntField(f[9],0,1)==1,IntField(f[10],0,1)==1,IntField(f[11],-1,255),IntField(f[12],-1,18),IntField(f[13],0,127),pausedPath?IntField(f[14],0,1)==1:null,stealthState?IntField(f[pausedPath?15:14],0,1)==1:null,roofTracking?IntField(f[^2],-1,25599):null,roofTracking?IntField(f[^1],0,127):null):null;
                if(roofTracking&&condition is {} rc){
                    var a=actors.SingleOrDefault(x=>x.Id==profile&&x.Owner==own.Slot);
                    if(a==null||rc.RoofGrid==null||rc.RoofCost==null||((rc.RoofGrid==-1)!=(rc.RoofCost==0))||rc.RoofGrid>=0&&(sectorZ!=0||!rc.Available||rc.Servicing||rc.Collapsed||Math.Abs(rc.RoofGrid.Value%160-a.Grid%160)+Math.Abs(rc.RoofGrid.Value/160-a.Grid/160)!=1))throw new InvalidDataException("Invalid own roof offer.");
                }
                if(!roster.Members.Any(m=>m.Profile==profile&&m.Slot==own.Slot&&m.State=="active"))throw new InvalidDataException("Foreign private actor.");
                items=[];
            }else if(f[0]=="I"&&f.Length==5&&items!=null&&items.Count<19)items.Add(new(IntField(f[1],0,18),IntField(f[2],1,65535),IntField(f[3],1,8),IntField(f[4],-128,127)));
            else if(f[0]=="N"&&f.Length==2&&items!=null&&noise==null){
                // Native emits only the original notice for this private
                // actor. A report cannot identify a hidden source or grid.
                if(f[1].Length is <2 or >512||f[1].Length%2!=0||!f[1].All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f'))throw new InvalidDataException("Invalid private noise.");
                noise=f[1];
            }
            else if(f[0]=="G"&&f.Length==6&&ground.Count<64&&doors.Count==0&&containers.Count==0&&containerItems.Count==0&&rooms.Count==0){Flush();ground.Add(new(IntField(f[1],0,100000),IntField(f[2],0,25599),IntField(f[3],0,0),IntField(f[4],1,65535),IntField(f[5],1,8)));}
            else if(doorView&&f[0]=="D"&&f.Length==3&&doors.Count<64&&containers.Count==0&&containerItems.Count==0&&rooms.Count==0){Flush();doors.Add(new(IntField(f[1],0,25599),IntField(f[2],0,1)==1));}
            else if(containerView&&sectorZ==0&&f[0]=="B"&&f.Length==3&&containers.Count<64&&containerItems.Count==0&&rooms.Count==0){Flush();containers.Add(new(IntField(f[1],0,25599),IntField(f[2],0,1)==1));}
            else if(containerItemView&&sectorZ==0&&f[0]=="L"&&f.Length==5&&containerItems.Count<64&&rooms.Count==0){Flush();var item=new TacticalContainerItem(IntField(f[1],0,100000),IntField(f[2],0,25599),IntField(f[3],1,65535),IntField(f[4],1,1));if(!containers.Any(b=>b.Open&&b.Id==item.Grid))throw new InvalidDataException("Unobserved closed container contents.");containerItems.Add(item);}
            else if(roomView&&sectorZ==0&&f[0]=="R"&&f.Length==2&&rooms.Count<249){Flush();rooms.Add(IntField(f[1],1,249));}
            else throw new InvalidDataException("Invalid multi projection record.");
        }
        Flush();var ownActors=actors.Where(a=>a.Owner==own.Slot).ToArray();
        if(ownActors.Length==0||actors.Select(x=>x.Id).Distinct().Count()!=actors.Count||privateRows.Select(x=>x.Profile).Distinct().Count()!=privateRows.Count||
           !ownActors.Select(x=>x.Id).Order().SequenceEqual(privateRows.Select(x=>x.Profile).Order())||
           ground.Select(x=>x.Id).Distinct().Count()!=ground.Count||(!groundView||sectorZ!=0)&&ground.Any(g=>!ownActors.Any(a=>a.Grid==g.Grid&&a.Level==g.Level))||doors.Select(x=>x.Id).Distinct().Count()!=doors.Count||rooms.Distinct().Count()!=rooms.Count||containers.Select(x=>x.Id).Distinct().Count()!=containers.Count||containers.Any(c=>doors.Any(d=>d.Id==c.Id))||containerItems.Select(c=>c.Id).Distinct().Count()!=containerItems.Count||containerItems.Select(c=>c.Grid).Distinct().Count()!=containerItems.Count||containerItems.Any(c=>ground.Any(g=>g.Id==c.Id)))throw new InvalidDataException("Unauthorized multi projection.");
        return new(rev,own.Slot,[sectorX,sectorY,sectorZ],actors.OrderBy(a=>a.Id).ToArray(),null,ground.OrderBy(g=>g.Id).ToArray(),privateRows.OrderBy(p=>p.Profile).ToArray(),save,rosterRev,doorView?doors.OrderBy(d=>d.Id).ToArray():null,roomView&&sectorZ==0?rooms.Order().ToArray():null,groundView&&roomView&&sectorZ==0,containerView&&sectorZ==0?containers.OrderBy(c=>c.Id).ToArray():null,containerItemView&&sectorZ==0?containerItems.OrderBy(c=>c.Id).ToArray():null);
    }
    static bool SamePrivates(TacticalPrivate[] p,TacticalPrivate[] q)=>p.Length==q.Length&&p.Zip(q).All(x=>x.First.Profile==x.Second.Profile&&x.First.Life==x.Second.Life&&x.First.Ap==x.Second.Ap&&x.First.Condition==x.Second.Condition&&x.First.Noise==x.Second.Noise&&x.First.Inventory.SequenceEqual(x.Second.Inventory));
    static object? MultiProjectionMessage(TacticalFrame? before,TacticalFrame after)
    {
        if(before?.Rev==after.Rev)return null;
        if(after.Sector is null)return new{v=2,kind="clear",view=after.View,rev=after.Rev};
        if(before?.Sector is null||before.View!=after.View||before.Privates==null||after.Rev<=before.Rev||!before.Sector.SequenceEqual(after.Sector)||(before.Doors==null)!=(after.Doors==null)||(before.Rooms==null)!=(after.Rooms==null)||before.RemoteGround!=after.RemoteGround||(before.Containers==null)!=(after.Containers==null)||(before.ContainerItems==null)!=(after.ContainerItems==null)){
            if(after.ContainerItems!=null)return new{v=2,kind="snapshot",view=after.View,rev=after.Rev,sector=after.Sector,actors=after.Actors,privates=after.Privates,ground=after.Ground,doors=after.Doors,rooms=after.Rooms,remoteGround=true,containers=after.Containers,containerItems=after.ContainerItems};
            if(after.Containers!=null)return new{v=2,kind="snapshot",view=after.View,rev=after.Rev,sector=after.Sector,actors=after.Actors,privates=after.Privates,ground=after.Ground,doors=after.Doors,rooms=after.Rooms,remoteGround=true,containers=after.Containers};
            if(after.RemoteGround)return new{v=2,kind="snapshot",view=after.View,rev=after.Rev,sector=after.Sector,actors=after.Actors,privates=after.Privates,ground=after.Ground,doors=after.Doors,rooms=after.Rooms,remoteGround=true};
            if(after.Rooms!=null)return new{v=2,kind="snapshot",view=after.View,rev=after.Rev,sector=after.Sector,actors=after.Actors,privates=after.Privates,ground=after.Ground,doors=after.Doors,rooms=after.Rooms};
            if(after.Doors!=null)return new{v=2,kind="snapshot",view=after.View,rev=after.Rev,sector=after.Sector,actors=after.Actors,privates=after.Privates,ground=after.Ground,doors=after.Doors};
            return new{v=2,kind="snapshot",view=after.View,rev=after.Rev,sector=after.Sector,actors=after.Actors,privates=after.Privates,ground=after.Ground};
        }
        var a=before.Actors.ToDictionary(x=>x.Id);var b=after.Actors.ToDictionary(x=>x.Id);
        var ga=before.Ground.ToDictionary(x=>x.Id);var gb=after.Ground.ToDictionary(x=>x.Id);
        if(after.Doors!=null){
            var da=before.Doors!.ToDictionary(x=>x.Id);var db=after.Doors.ToDictionary(x=>x.Id);
            var actorDelta=new{upsert=after.Actors.Where(x=>!a.TryGetValue(x.Id,out var old)||old!=x).ToArray(),remove=before.Actors.Where(x=>!b.ContainsKey(x.Id)).Select(x=>x.Id).ToArray()};
            var privateDelta=SamePrivates(before.Privates,after.Privates!)?null:after.Privates;
            var groundDelta=new{upsert=after.Ground.Where(x=>!ga.TryGetValue(x.Id,out var old)||old!=x).ToArray(),remove=before.Ground.Where(x=>!gb.ContainsKey(x.Id)).Select(x=>x.Id).ToArray()};
            var doorDelta=new{upsert=after.Doors.Where(x=>!da.TryGetValue(x.Id,out var old)||old!=x).ToArray(),remove=before.Doors!.Where(x=>!db.ContainsKey(x.Id)).Select(x=>x.Id).ToArray()};
            if(after.Containers!=null){
                var ca=before.Containers!.ToDictionary(x=>x.Id);var cb=after.Containers.ToDictionary(x=>x.Id);
                var containerDelta=new{upsert=after.Containers.Where(x=>!ca.TryGetValue(x.Id,out var old)||old!=x).ToArray(),remove=before.Containers!.Where(x=>!cb.ContainsKey(x.Id)).Select(x=>x.Id).ToArray()};
                if(after.ContainerItems!=null){var la=before.ContainerItems!.ToDictionary(x=>x.Id);var lb=after.ContainerItems.ToDictionary(x=>x.Id);var lootDelta=new{upsert=after.ContainerItems.Where(x=>!la.TryGetValue(x.Id,out var old)||old!=x).ToArray(),remove=before.ContainerItems!.Where(x=>!lb.ContainsKey(x.Id)).Select(x=>x.Id).ToArray()};return new{v=2,kind="delta",view=after.View,@base=before.Rev,rev=after.Rev,actors=actorDelta,privates=privateDelta,ground=groundDelta,doors=doorDelta,rooms=after.Rooms,remoteGround=true,containers=containerDelta,containerItems=lootDelta};}
                return new{v=2,kind="delta",view=after.View,@base=before.Rev,rev=after.Rev,actors=actorDelta,privates=privateDelta,ground=groundDelta,doors=doorDelta,rooms=after.Rooms,remoteGround=true,containers=containerDelta};
            }
            if(after.RemoteGround)return new{v=2,kind="delta",view=after.View,@base=before.Rev,rev=after.Rev,actors=actorDelta,privates=privateDelta,ground=groundDelta,doors=doorDelta,rooms=after.Rooms,remoteGround=true};
            if(after.Rooms!=null)return new{v=2,kind="delta",view=after.View,@base=before.Rev,rev=after.Rev,actors=actorDelta,privates=privateDelta,ground=groundDelta,doors=doorDelta,rooms=after.Rooms};
            return new{v=2,kind="delta",view=after.View,@base=before.Rev,rev=after.Rev,actors=actorDelta,privates=privateDelta,ground=groundDelta,doors=doorDelta};
        }
        return new{v=2,kind="delta",view=after.View,@base=before.Rev,rev=after.Rev,
            actors=new{upsert=after.Actors.Where(x=>!a.TryGetValue(x.Id,out var old)||old!=x).ToArray(),remove=before.Actors.Where(x=>!b.ContainsKey(x.Id)).Select(x=>x.Id).ToArray()},
            privates=SamePrivates(before.Privates,after.Privates!)?null:after.Privates,
            ground=new{upsert=after.Ground.Where(x=>!ga.TryGetValue(x.Id,out var old)||old!=x).ToArray(),remove=before.Ground.Where(x=>!gb.ContainsKey(x.Id)).Select(x=>x.Id).ToArray()}};
    }
    static object? ProjectionMessage(TacticalFrame? before,TacticalFrame after)
    {
        if(after.Privates!=null)return MultiProjectionMessage(before,after);
        if(before?.Rev==after.Rev)return null;
        if(after.Sector is null)return new {v=1,kind="clear",view=after.View,rev=after.Rev};
        if(before?.Sector is null||before.View!=after.View||after.Rev<=before.Rev||!before.Sector.SequenceEqual(after.Sector))
            return new {v=1,kind="snapshot",view=after.View,rev=after.Rev,sector=after.Sector,actors=after.Actors,@private=after.Private,ground=after.Ground};
        var a=before.Actors.ToDictionary(x=>x.Id);var b=after.Actors.ToDictionary(x=>x.Id);
        var ga=before.Ground.ToDictionary(x=>x.Id);var gb=after.Ground.ToDictionary(x=>x.Id);
        var same=before.Private is { } p&&after.Private is { } q&&p.Profile==q.Profile&&p.Life==q.Life&&p.Ap==q.Ap&&p.Inventory.SequenceEqual(q.Inventory);
        return new {v=1,kind="delta",view=after.View,@base=before.Rev,rev=after.Rev,
            actors=new {upsert=after.Actors.Where(x=>!a.TryGetValue(x.Id,out var old)||old!=x).ToArray(),remove=before.Actors.Where(x=>!b.ContainsKey(x.Id)).Select(x=>x.Id).ToArray()},
            @private=same?null:after.Private,ground=new {upsert=after.Ground.Where(x=>!ga.TryGetValue(x.Id,out var old)||old!=x).ToArray(),remove=before.Ground.Where(x=>!gb.ContainsKey(x.Id)).Select(x=>x.Id).ToArray()}};
    }
}
