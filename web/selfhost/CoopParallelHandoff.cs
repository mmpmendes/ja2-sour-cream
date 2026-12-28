// Voluntary handoff between the ordinary native authority and the opt-in
// parallel context supervisor. Only an already committed original map can
// transfer authority; votes never advance time or mutate a campaign save.
sealed partial class CoopLobby
{
    sealed partial class SessionWorker
    {
        readonly HashSet<string> parallelVotes=[];
        long parallelVoteGeneration=-1,parallelVoteRoster=-1;
        bool parallelHandoff;
        public bool ParallelHandoff { get { lock(gate)return parallelHandoff; } }
        bool ParallelPoint=>owner.parallelLiveEnabled&&profiles.Length==2&&ActiveRequired==2&&AllActivePresent&&
            !restoring&&!failed&&!finished&&!dirty&&!granted&&state.Paused&&state.Phase=="paused"&&state.Scene==1&&state.HoldReason==0&&state.Compression==0&&state.Save==lastSave&&
            speeds.Values.All(v=>v==0)&&pendingDue==null&&pendingCommand==null&&pendingNpcChoice==null&&pendingHire==null&&pendingContract==null&&pendingCommon==null&&
            pendingCredit==null&&pendingMove==null&&pendingTrade==null&&pendingSquad==null&&pendingSector==null&&surrenderOffer==null&&
            (!encounterTracking||currentEncounter is {Stage:"none",Active:null,Waiting.Length:0})&&!(currentRound?.Schedule.Order.Length>0)&&
            currentRoster is { } r&&r.Save==lastSave&&currentInventory is { } inv&&inv.Save==lastSave&&inv.RosterRev==r.Revision&&
            r.Members.Length is >=2 and <=18&&r.Members.All(m=>(m.Kind is "imp" or "aim" or "merc" or "rpc")&&m.State=="active"&&m.Group>0&&m.Assignment is >=0 and <20&&m.Z==0&&!m.Between&&m.DestX==0&&m.DestY==0)&&
            r.Members.GroupBy(m=>m.Slot).Count()==2&&r.Members.GroupBy(m=>m.Slot).All(g=>g.Select(m=>(m.X,m.Y)).Distinct().Count()==1)&&
            r.Members.Select(m=>(m.X,m.Y)).Distinct().Count()==2;
        void RefreshParallelVotes()
        {
            if(!ParallelPoint||parallelVoteGeneration!=generation||parallelVoteRoster!=currentRoster?.Revision)parallelVotes.Clear();
            parallelVotes.RemoveWhere(a=>!present.ContainsKey(a));
            parallelVoteGeneration=generation;parallelVoteRoster=currentRoster?.Revision??-1;
        }
        public void VoteParallel(string account,bool approve)
        {
            lock(gate){
                Prune();RefreshParallelVotes();
                if(!approve){parallelVotes.Remove(account);return;}
                if(!ParallelPoint||!present.ContainsKey(account)||!IsActive(account))return;
                parallelVotes.Add(account);
                if(parallelVotes.Count!=profiles.Length)return;
                // The worker loop exits without another game tick or save.
                // Changing the state under the same gate also fences any
                // request already received before the final unanimous vote.
                parallelHandoff=true;restoring=true;state=state with{Phase="handoff"};
            }
        }
    }
}
