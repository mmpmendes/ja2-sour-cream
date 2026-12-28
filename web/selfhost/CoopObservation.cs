// A read-only view of another participant's already-authorized tactical
// presentation. This route cannot create a worker, change presence, or
// send a command, and never serializes the private or ground records.
sealed partial class CoopLobby
{
    bool observationEnabled;
    IResult ObserveRead(HttpContext http,string id,int slot,long? afterEpoch,long? afterGeneration,long? afterRevision)
    {
        var a=Browser(http,true);if(a is null)return Results.StatusCode(403);
        if(!observationEnabled||!ValidId(id)||SessionProfiles(id,a.Id) is not {} participants||
           !participants.Any(p=>p.Slot==slot&&p.Account!=a.Id))return Results.NotFound();
        if((afterEpoch!=null||afterGeneration!=null||afterRevision!=null)&&!(afterEpoch>0&&afterGeneration>=0&&afterRevision>0))return Results.BadRequest();
        var worker=sessionSupervisor?.FindExisting(id);if(worker==null)return Results.NotFound();
        http.Response.Headers.CacheControl="no-store";
        var view=worker.Observation(a.Id,slot,afterEpoch,afterGeneration,afterRevision,out var unchanged);
        return unchanged?Results.NoContent():view is not null?Results.Json(view,Json):Results.NotFound();
    }
    sealed partial class SessionWorker
    {
        public object? Observation(string account,int slot,long? afterEpoch,long? afterGeneration,long? afterRevision,out bool unchanged)
        {
            lock(gate){
                unchanged=false;
                if(!owner.observationEnabled||!profiles.Any(p=>p.Account==account)||profiles.SingleOrDefault(p=>p.Slot==slot&&p.Account!=account) is not {} target)return null;
                if(!multiTracking||!sectorTracking||!initiativeTracking||finished||failed||!IsActive(target.Account)||
                   currentEncounter is not {Stage:"tactical",Active:{}} encounter||encounter.World!=state.World||encounter.Save!=lastSave||
                   !tacticalViews.TryGetValue(target.Account,out var frame)||frame.Sector==null||frame.Privates is not {Length:>0}||
                   frame.Save!=lastSave||currentRoster==null||frame.RosterRev!=currentRoster.Revision||currentRoster.Save!=lastSave||
                   !frame.Sector.SequenceEqual(new[]{encounter.Active.X,encounter.Active.Y,encounter.Active.Z}))
                    return new{v=3,kind="clear",view=slot,rev=0L,epoch,generation};
                if(afterEpoch==epoch&&afterGeneration==generation&&afterRevision==frame.Rev){unchanged=true;return null;}
                // No other account's AP, life, inventory, ground data or
                // authoritative checkpoint is present in this DTO.
                return new{v=3,kind="snapshot",view=slot,rev=frame.Rev,epoch,generation,sector=frame.Sector,actors=frame.Actors};
            }
        }
    }
}
