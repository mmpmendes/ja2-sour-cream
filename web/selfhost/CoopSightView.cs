using System.Globalization;

// The range of an empty hypothetical observed cell, not a server LOS or
// opponent projection. The authenticated client calculates on known geometry.
sealed partial class CoopLobby
{
    bool sightViewEnabled,coverViewEnabled;
    sealed record SightCell(int Grid,int Range);
    sealed record SightEnvelope(int View,int Profile,long Epoch,long Generation,long Rev,int[] Sector,int Center,SightCell[] Cells);
    IResult SightRead(HttpContext http,string id,int actor,long epoch,long generation,long revision)
    {
        http.Response.Headers.CacheControl="no-store";
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        if(!sightViewEnabled||!ValidId(id)||actor is <0 or >=200||SessionProfiles(id,a.Id) is null)return Results.NotFound();
        if(epoch<1||generation<0||revision<1)return Results.BadRequest();
        var worker=sessionSupervisor?.FindExisting(id);if(worker==null)return Results.NotFound();
        var result=worker.RequestSight(a.Id,actor,epoch,generation,revision,out var status);
        return result!=null?Results.Json(result,Json):Results.StatusCode(status);
    }
    sealed partial class SessionWorker
    {
        sealed record SightDemand(long Serial,int Slot,int Actor,long Epoch,long Generation,long Rev,long Save,long Roster,uint World,int[] Sector,int Center,long Queued,bool Dispatched=false);
        sealed record SightSaved(SightEnvelope Value,long Received);
        readonly Dictionary<string,SightDemand> sightDemands=[];
        readonly Dictionary<string,SightSaved> sightResults=[];
        long sightSerial;
        bool SightContext(string account,int actor,long e,long g,long rev,out TacticalFrame? frame,out TacticalActor? selected)
        {
            frame=null;selected=null;
            if(!owner.sightViewEnabled||!multiTracking||!roomViewTracking||failed||finished||restoring||dirty||granted||
                state.Phase!="paused"||!state.Paused||state.Scene!=2||pendingCommand!=null||epoch!=e||generation!=g||
                !present.ContainsKey(account)||!IsActive(account)||!tacticalViews.TryGetValue(account,out var f)||
                f.Rev!=rev||f.Sector is not {Length:3}||f.Sector[2]!=0||f.Save!=lastSave||currentRoster==null||
                currentRoster.Save!=lastSave||f.RosterRev!=currentRoster.Revision||f.Privates is null||
                !f.Privates.Any(p=>p.Profile==actor&&p.Life>=15&&p.Condition?.Collapsed!=true))return false;
            var own=f.Actors.SingleOrDefault(x=>x.Id==actor&&x.Owner==f.View&&x.Team==0&&x.Level==0);
            if(own==null||!profiles.Any(p=>p.Account==account&&p.Slot==f.View))return false;
            frame=f;selected=own;return true;
        }
        public SightEnvelope? RequestSight(string account,int actor,long e,long g,long rev,out int status)
        {
            lock(gate){
                Prune();status=409;
                if(!SightContext(account,actor,e,g,rev,out var frame,out var selected))return null;
                long now=clock.ElapsedMilliseconds;
                if(sightResults.TryGetValue(account,out var previous)&&now-previous.Received<=1500&&
                   previous.Value.Profile==actor&&previous.Value.Epoch==e&&previous.Value.Generation==g&&previous.Value.Rev==rev){
                    status=200;return previous.Value;
                }
                sightResults.Remove(account);
                if(sightDemands.TryGetValue(account,out var pending)&&now-pending.Queued<=3000&&
                   pending.Actor==actor&&pending.Epoch==e&&pending.Generation==g&&pending.Rev==rev){status=202;return null;}
                // A rapidly changing selection can replace one pending demand,
                // but cannot create a queue or flood the native context.
                if(pending!=null&&now-pending.Queued<250){status=202;return null;}
                sightDemands[account]=new(++sightSerial,frame!.View,actor,e,g,rev,lastSave,frame.RosterRev,state.World,frame.Sector!,selected!.Grid,now);
                status=202;return null;
            }
        }
        static SightCell[] ParseSightRows(string text,SightDemand d)
        {
            var rows=text.TrimEnd('\r','\n').Split('\n');var h=rows[0].TrimEnd('\r').Split(' ');
            if(h.Length!=12||h[0]!="sight-1"||!long.TryParse(h[1],out var serial)||serial!=d.Serial||
               IntField(h[2],0,199)!=d.Actor||!long.TryParse(h[3],out var rev)||rev!=d.Rev||
               !long.TryParse(h[4],out var save)||save!=d.Save||!long.TryParse(h[5],out var roster)||roster!=d.Roster||
               !uint.TryParse(h[6],out var world)||world!=d.World||!d.Sector.SequenceEqual(new[]{IntField(h[7],1,16),IntField(h[8],1,16),IntField(h[9],0,0)})||
               IntField(h[10],0,25599)!=d.Center)throw new InvalidDataException("Stale sight response.");
            var count=IntField(h[11],0,961);
            if(rows.Length!=count+1)throw new InvalidDataException("Sight row count.");
            List<SightCell> cells=[];HashSet<int> grids=[];
            foreach(var row in rows.Skip(1)){
                var f=row.TrimEnd('\r').Split(' ');
                if(f.Length!=2)throw new InvalidDataException("Sight row.");
                var grid=IntField(f[0],0,25599);var range=IntField(f[1],0,255);
                if(!grids.Add(grid)||Math.Abs(grid%160-d.Center%160)>15||Math.Abs(grid/160-d.Center/160)>15)throw new InvalidDataException("Sight range outside scope.");
                cells.Add(new(grid,range));
            }
            return cells.OrderBy(c=>c.Grid).ToArray();
        }
        // Called in the serialized worker poll after the normal projection.
        // Failure of this optional presentation request never changes play.
        void ServiceSight(string ipc)
        {
            if(!owner.sightViewEnabled)return;
            foreach(var (account,d) in sightDemands.ToArray()){
                if(clock.ElapsedMilliseconds-d.Queued>3000||!SightContext(account,d.Actor,d.Epoch,d.Generation,d.Rev,out _,out _)){
                    sightDemands.Remove(account);continue;
                }
                try{
                    if(!d.Dispatched){
                        var request=Path.Combine(ipc,$"sight-request-{d.Slot}");var temp=request+".new";
                        File.WriteAllText(temp,FormattableString.Invariant($"{d.Serial} {d.Actor} {d.Rev} {d.Save} {d.Roster}\n"));
                        File.Move(temp,request,true);sightDemands[account]=d with{Dispatched=true};continue;
                    }
                    var f=new FileInfo(Path.Combine(ipc,$"sight-result-{d.Slot}"));
                    if(!f.Exists||f.LinkTarget!=null||f.Length is <=0 or >16384)continue;
                    var text=File.ReadAllText(f.FullName);
                    // An older atomic response is normal while the native
                    // worker reads the latest request.
                    var head=text.Split('\n',2)[0].Split(' ');
                    if(head.Length<2||!long.TryParse(head[1],out var serial)||serial!=d.Serial)continue;
                    var cells=ParseSightRows(text,d);
                    sightResults[account]=new(new(d.Slot,d.Actor,d.Epoch,d.Generation,d.Rev,d.Sector,d.Center,cells),clock.ElapsedMilliseconds);
                    sightDemands.Remove(account);
                }catch(Exception ex) when(ex is IOException or UnauthorizedAccessException or InvalidDataException or FormatException or OverflowException){
                    sightDemands.Remove(account);sightResults.Remove(account);
                }
            }
        }
    }
}
