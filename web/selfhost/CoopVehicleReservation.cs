using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;

// M2 resource reservation foundation. Vehicle state is supplied by the
// original engine; this ledger only arbitrates exclusive use. No passenger,
// movement, purchase or helicopter charge is performed by these operations.
internal sealed record CoopVehicleOffer(int Id,int Type,int Group,int X,int Y,bool Moving,bool Ready,int Seats,int Occupied,int Eligibility);
internal sealed record CoopVehicleCatalogue(long Revision,long Save,CoopVehicleOffer[] Offers);
internal static class CoopVehicleReservationPolicy
{
    internal static string Decide(CoopVehicleOffer vehicle,int slot,int owner,bool acquire)
    {
        if(slot is <1 or >2)return "forbidden";
        if(owner is <0 or >2)throw new InvalidDataException("Invalid vehicle reservation owner.");
        if(acquire){
            if(owner!=0)return owner==slot?"already-reserved":"reserved-by-peer";
            if(!vehicle.Ready||vehicle.Moving||vehicle.Occupied!=0||(vehicle.Eligibility&(1<<(slot-1)))==0)return "unavailable";
            return "reserved";
        }
        if(owner!=slot)return "forbidden";
        if(vehicle.Moving||vehicle.Occupied!=0)return "unavailable";
        return "released";
    }
    internal static CoopVehicleCatalogue Parse(string text)
    {
        if(text.Length is <=0 or >4096||!text.EndsWith('\n'))throw new InvalidDataException("Vehicle catalogue size.");
        var rows=text.Split('\n');var head=rows[0].Split(' ');
        if(head.Length!=4||head[0]!="vehicle-1"||!long.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out var rev)||rev<=0||
           !long.TryParse(head[2],NumberStyles.None,CultureInfo.InvariantCulture,out var save)||save<0||!int.TryParse(head[3],NumberStyles.None,CultureInfo.InvariantCulture,out var count)||count is <0 or >10||rows.Length!=count+2)
            throw new InvalidDataException("Vehicle catalogue header.");
        List<CoopVehicleOffer> offers=[];HashSet<int> ids=[],groups=[];
        foreach(var row in rows.Skip(1).Take(count)){
            var f=row.Split(' ');if(f.Length!=10)throw new InvalidDataException("Vehicle row.");
            var n=f.Select(x=>int.Parse(x,NumberStyles.None,CultureInfo.InvariantCulture)).ToArray();
            if(n[0] is <0 or >=10||!ids.Add(n[0])||n[1] is not (1 or 2 or 5)||n[2] is <1 or >255||!groups.Add(n[2])||
               n[3] is <1 or >16||n[4] is <1 or >16||n[5] is <0 or >1||n[6] is <0 or >1||n[5]==1&&n[6]==1||n[7] is <1 or >10||
               n[8]<0||n[8]>n[7]||n[9] is <0 or >3||n[9]!=0&&n[6]==0)throw new InvalidDataException("Invalid original vehicle.");
            offers.Add(new(n[0],n[1],n[2],n[3],n[4],n[5]==1,n[6]==1,n[7],n[8],n[9]));
        }
        return new(rev,save,offers.ToArray());
    }
}

sealed partial class CoopLobby
{
    bool vehicleReservationEnabled;
    sealed record VehicleReservation(int Id,int Type,int Group,int X,int Y,int Slot,string Account);
    sealed record VehicleRequest(long Epoch,string? RequestId,long Generation,long CatalogueRev,int Vehicle,bool? Acquire);
    sealed record VehicleReply(string? RequestId,string Result,long Generation);

    void MapVehicleReservations(WebApplication app,SqliteConnection c)
    {
        // Classify these tables in campaign save snapshots even while the
        // feature is off. Old co-op manual formats are explicitly versioned.
        Cmd(c,null,"""
            CREATE TABLE IF NOT EXISTS coop_vehicle_reservation(
                campaign_id TEXT NOT NULL REFERENCES campaign(id),vehicle INTEGER NOT NULL,
                type INTEGER NOT NULL,group_id INTEGER NOT NULL,x INTEGER NOT NULL,y INTEGER NOT NULL,
                slot INTEGER NOT NULL,account TEXT NOT NULL,generation INTEGER NOT NULL,
                PRIMARY KEY(campaign_id,vehicle),
                FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            CREATE TABLE IF NOT EXISTS coop_vehicle_intent(
                campaign_id TEXT NOT NULL,account TEXT NOT NULL,request_id TEXT NOT NULL,
                payload TEXT NOT NULL,result TEXT NOT NULL,generation INTEGER NOT NULL,
                PRIMARY KEY(campaign_id,account,request_id),
                FOREIGN KEY(campaign_id,account) REFERENCES coop_wallet_account(campaign_id,account));
            """).ExecuteNonQuery();
        vehicleReservationEnabled=moveEnabled&&groupsEnabled&&sectorEntryEnabled&&liveEconomyEnabled&&Environment.GetEnvironmentVariable("SOURCREAM_COOP_M2_VEHICLE_RESERVATION")=="1";
        if(vehicleReservationEnabled)app.MapPost("/api/coop/campaigns/{id}/vehicle-reservation",VehicleReservationWrite);
    }
    static bool ValidVehicleRequest(VehicleRequest r)=>ValidId(r.RequestId)&&r.RequestId==r.RequestId!.ToLowerInvariant()&&r.Epoch>0&&r.Generation>=0&&r.CatalogueRev>0&&r.Vehicle is >=0 and <10&&r.Acquire!=null;
    async Task<IResult> VehicleReservationWrite(HttpContext http,string id){
        if(!WriteAllowed(http))return Results.StatusCode(403);
        if(!ValidId(id))return Results.NotFound();
        if(!http.Request.HasJsonContentType()||http.Request.ContentLength>1024)return Results.BadRequest();
        var bytes=new byte[1025];int n=await http.Request.Body.ReadAtLeastAsync(bytes,bytes.Length,false,http.RequestAborted);
        if(n>1024)return Results.BadRequest();
        VehicleRequest? r;try{r=JsonSerializer.Deserialize<VehicleRequest>(bytes.AsSpan(0,n),Json);}catch(JsonException){return Results.BadRequest();}
        if(r==null||!ValidVehicleRequest(r))return Results.BadRequest();
        var a=Browser(http,true);if(a==null)return Results.StatusCode(403);
        if(SessionProfiles(id,a.Id)==null)return Results.NotFound();
        var worker=sessionSupervisor!.FindExisting(id);if(worker==null)return Results.Conflict();
        return Results.Json(worker.SubmitVehicleReservation(a.Id,r));
    }

    static VehicleReservation[] ReadVehicleReservations(SqliteConnection c,SqliteTransaction? tx,string id){
        using var q=Cmd(c,tx,"SELECT vehicle,type,group_id,x,y,slot,account FROM coop_vehicle_reservation WHERE campaign_id=$id ORDER BY vehicle",("$id",id));
        using var r=q.ExecuteReader();List<VehicleReservation> records=[];
        while(r.Read()){
            var v=new VehicleReservation(r.GetInt32(0),r.GetInt32(1),r.GetInt32(2),r.GetInt32(3),r.GetInt32(4),r.GetInt32(5),r.GetString(6));
            if(v.Id is <0 or >=10||v.Type is not (1 or 2 or 5)||v.Group is <1 or >255||v.X is <1 or >16||v.Y is <1 or >16||v.Slot is <1 or >2)throw new InvalidDataException("Vehicle reservation record.");
            records.Add(v);
        }return records.ToArray();
    }
    static bool MatchesVehicle(VehicleReservation v,CoopVehicleOffer offer)=>v.Id==offer.Id&&v.Type==offer.Type&&v.Group==offer.Group&&v.X==offer.X&&v.Y==offer.Y;
    static VehicleReply? FindVehicleIntent(SqliteConnection c,SqliteTransaction? tx,string id,string account,VehicleRequest r){
        using var q=Cmd(c,tx,"SELECT payload,result,generation FROM coop_vehicle_intent WHERE campaign_id=$id AND account=$a AND request_id=$r",("$id",id),("$a",account),("$r",r.RequestId!));
        using var row=q.ExecuteReader();return row.Read()?new(r.RequestId,row.GetString(0)==JsonSerializer.Serialize(r,Json)?row.GetString(1):"conflict",row.GetInt64(2)):null;
    }
    VehicleReply? ReadVehicleIntent(string id,string account,VehicleRequest r){using var c=Open();return FindVehicleIntent(c,null,id,account,r);}
    VehicleReply ApplyVehicleReservation(string id,string account,VehicleRequest r,CoopVehicleOffer offer){
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        if(FindVehicleIntent(c,tx,id,account,r) is {} prior)return prior;
        VehicleReply Reject(string result)=>new(r.RequestId,result,r.Generation);
        var hash=Cmd(c,tx,"SELECT hash FROM session_runtime WHERE campaign_id=$id AND epoch=$e AND generation=$g AND dirty=0",("$id",id),("$e",r.Epoch),("$g",r.Generation)).ExecuteScalar() as string;
        if(hash==null)return Reject("busy");
        var wallet=ReadWallet(c,tx,id);CheckWalletCheckpoint(wallet,r.Generation,hash);
        var owners=ReadWalletAccounts(c,tx,id,wallet);var player=owners.SingleOrDefault(x=>x.Account==account&&x.Active);
        if(player==null)return Reject("forbidden");
        var existing=ReadVehicleReservations(c,tx,id).SingleOrDefault(v=>v.Id==offer.Id);
        // A reserved empty resource is bound to the exact original
        // identity/location until boarding/travel is implemented. A reused
        // or moved slot cannot inherit a reservation from another vehicle.
        int effective=existing!=null&&MatchesVehicle(existing,offer)&&owners.Any(x=>x.Active&&x.Account==existing.Account&&x.Slot==existing.Slot)?existing.Slot:0;
        var decision=CoopVehicleReservationPolicy.Decide(offer,player.Slot,effective,r.Acquire==true);
        if(decision is not ("reserved" or "released"))return Reject(decision);
        if(Convert.ToInt64(Cmd(c,tx,"SELECT count(*) FROM coop_vehicle_intent WHERE campaign_id=$id",("$id",id)).ExecuteScalar(),CultureInfo.InvariantCulture)>=4096)return Reject("limit");
        var next=checked(r.Generation+1);
        Cmd(c,tx,"DELETE FROM coop_vehicle_reservation WHERE campaign_id=$id AND vehicle=$v",("$id",id),("$v",offer.Id)).ExecuteNonQuery();
        if(r.Acquire==true)
            Cmd(c,tx,"INSERT INTO coop_vehicle_reservation VALUES($id,$v,$t,$group,$x,$y,$s,$a,$g)",("$id",id),("$v",offer.Id),("$t",offer.Type),("$group",offer.Group),("$x",offer.X),("$y",offer.Y),("$s",player.Slot),("$a",account),("$g",next)).ExecuteNonQuery();
        // Metadata only: same physical save bytes and same economy. A
        // generation advance invalidates competing commands/ballots.
        if(Cmd(c,tx,"UPDATE coop_wallet SET generation=$g WHERE campaign_id=$id AND generation=$old AND hash=$h",("$g",next),("$id",id),("$old",r.Generation),("$h",hash)).ExecuteNonQuery()!=1||
           Cmd(c,tx,"UPDATE session_runtime SET generation=$g WHERE campaign_id=$id AND epoch=$e AND generation=$old AND hash=$h AND dirty=0",("$g",next),("$id",id),("$e",r.Epoch),("$old",r.Generation),("$h",hash)).ExecuteNonQuery()!=1)throw new InvalidDataException("Vehicle metadata checkpoint.");
        Cmd(c,tx,"INSERT INTO coop_vehicle_intent VALUES($id,$a,$r,$p,$result,$g)",("$id",id),("$a",account),("$r",r.RequestId!),("$p",JsonSerializer.Serialize(r,Json)),("$result",decision),("$g",next)).ExecuteNonQuery();
        tx.Commit();return new(r.RequestId,decision,next);
    }

    sealed partial class SessionWorker
    {
        bool vehicleReservationTracking;
        CoopVehicleCatalogue? vehicleCatalogue;
        void ReadVehicleCatalogue(string ipc){
            if(!vehicleReservationTracking)return;
            var f=new FileInfo(Path.Combine(ipc,"vehicle-catalogue"));if(!f.Exists)return;
            if(f.LinkTarget!=null||f.Length is <=0 or >4096)throw new InvalidDataException("Vehicle catalogue.");
            var frame=CoopVehicleReservationPolicy.Parse(File.ReadAllText(f.FullName));
            if(frame.Save!=lastSave||currentRoster is not {} roster||roster.Save!=lastSave)return;
            if(vehicleCatalogue!=null&&frame.Revision<vehicleCatalogue.Revision)throw new InvalidDataException("Vehicle catalogue rollback.");
            if(vehicleCatalogue?.Revision==frame.Revision)return;
            foreach(var v in frame.Offers)for(int slot=1;slot<=2;slot++)
                if((v.Eligibility&(1<<(slot-1)))!=0&&!roster.Members.Any(m=>m.Slot==slot&&m.State=="active"&&m.Life>=15&&m.Assignment>=0&&m.Assignment<20&&!m.Between&&m.X==v.X&&m.Y==v.Y&&m.Z==0))
                    throw new InvalidDataException("Vehicle eligibility not bound to original roster.");
            vehicleCatalogue=frame;
        }
        bool VehiclePoint=>!restoring&&!failed&&!finished&&!dirty&&!granted&&state.Paused&&state.Phase=="paused"&&state.Save==lastSave&&state.Scene==1&&
            pendingDue==null&&pendingCommand==null&&pendingNpcChoice==null&&pendingHire==null&&pendingContract==null&&pendingCommon==null&&pendingCredit==null&&pendingMove==null&&pendingTrade==null&&pendingSquad==null&&pendingSector==null;
        object? PublicVehicles(string account){
            if(!vehicleReservationTracking||vehicleCatalogue is not {} cat||cat.Save!=lastSave)return null;
            var slot=profiles.Single(p=>p.Account==account).Slot;
            using var c=owner.Open();var reservations=ReadVehicleReservations(c,null,id);
            return new {cat.Revision,offers=cat.Offers.Select(v=>{
                var r=reservations.SingleOrDefault(x=>MatchesVehicle(x,v)&&IsActive(x.Account));
                int reserved=r?.Slot??0;bool point=VehiclePoint&&AllActivePresent&&IsActive(account);
                return new{v.Id,v.Type,v.X,v.Y,v.Moving,v.Ready,v.Seats,v.Occupied,owner=reserved,
                  canReserve=point&&CoopVehicleReservationPolicy.Decide(v,slot,reserved,true)=="reserved",
                  canRelease=point&&CoopVehicleReservationPolicy.Decide(v,slot,reserved,false)=="released"};
            }).ToArray()};
        }
        public VehicleReply SubmitVehicleReservation(string account,VehicleRequest r){
            lock(gate){
                if(!vehicleReservationTracking||!ValidVehicleRequest(r))return new(r.RequestId,"invalid",generation);
                var prior=owner.ReadVehicleIntent(id,account,r);if(prior!=null)return prior;
                Prune();if(!present.ContainsKey(account)||!IsActive(account))return new(r.RequestId,"forbidden",generation);
                if(r.Epoch!=epoch||r.Generation!=generation)return new(r.RequestId,"stale-view",generation);
                if(!AllActivePresent)return new(r.RequestId,"absent",generation);
                if(!VehiclePoint)return new(r.RequestId,"busy",generation);
                if(vehicleCatalogue is not {} cat||cat.Save!=lastSave||cat.Revision!=r.CatalogueRev||cat.Offers.SingleOrDefault(v=>v.Id==r.Vehicle) is not {} offer)return new(r.RequestId,"stale-catalogue",generation);
                var reply=owner.ApplyVehicleReservation(id,account,r,offer);
                generation=reply.Generation;return reply;
            }
        }
    }
}
