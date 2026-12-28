using System.Globalization;

sealed partial class CoopLobby
{
    // One outstanding original placement operation. The native engine
    // remains the authority for legal edgepoints and actual placement.
    sealed record PlacementRow(int Slot,int Profile,int Group,int Side,int Current,int[] Choices);
    sealed record PlacementOffer(long Operation,long Save,uint World,int Owners,PlacementRow[] Rows,string Wire);
    sealed record PlacementSelection(int Profile,int Grid);
    sealed record PlacementChoiceRequest(long Epoch,string? RequestId,long Operation,long Save,PlacementSelection[]? Entries);
    sealed record PlacementChoiceReply(string? RequestId,string Result);
    sealed partial class SessionWorker
    {
        PlacementOffer? placementOffer;
        int placementReadyMask;
        bool placementSent;
        readonly Dictionary<int,PlacementSelection[]> placementChoices=[];
        readonly Dictionary<string,(int Slot,long Epoch,long Operation,long Save,PlacementSelection[] Entries,PlacementChoiceReply Reply)> placementReplies=[];

        void ClearPlacement()
        {
            placementOffer=null;placementReadyMask=0;placementSent=false;placementChoices.Clear();placementReplies.Clear();
        }
        object? PublicPlacement(string account)
        {
            if(placementOffer is not {} offer)return null;
            var slot=profiles.Single(p=>p.Account==account).Slot;var bit=1<<(slot-1);
            if((offer.Owners&bit)==0)return null;
            return new {offer.Operation,offer.Save,offer.World,offer.Owners,readyMask=placementReadyMask,
                rows=offer.Rows.Where(r=>r.Slot==slot).ToArray(),
                selected=placementChoices.GetValueOrDefault(slot),
                canConfirm=IsActive(account)&&AllActivePresent&&!placementSent&&(placementReadyMask&bit)==0};
        }
        void ReadPlacementView(string ipc,uint world)
        {
            if(!owner.manualPlacementEnabled||pendingCommand is not {Request.Action:"battle-enter"} p){ClearPlacement();return;}
            var f=new FileInfo(Path.Combine(ipc,"placement-view"));
            if(!f.Exists){if(placementSent)ClearPlacement();return;}
            if(f.LinkTarget!=null||f.Length is <=0 or >262144)throw new InvalidDataException("Placement offer file.");
            var raw=File.ReadAllText(f.FullName);
            if(placementOffer is {} prior){if(prior.Wire!=raw)throw new InvalidDataException("Placement offer changed.");return;}
            var lines=raw.Trim().Split('\n');var head=lines[0].Trim().Split(' ');
            if(head.Length!=6||head[0]!="placement-1"||
                !long.TryParse(head[1],NumberStyles.None,CultureInfo.InvariantCulture,out var seq)||seq!=p.NativeSeq||
                !long.TryParse(head[2],NumberStyles.None,CultureInfo.InvariantCulture,out var save)||save!=lastSave||
                !uint.TryParse(head[3],NumberStyles.None,CultureInfo.InvariantCulture,out var w)||w!=world||world!=state.World)
                throw new InvalidDataException("Placement offer binding.");
            int mask=IntField(head[4],1,1023),count=IntField(head[5],1,20);
            if(mask!=p.BattleMask||lines.Length!=count+1||currentRoster is not {} roster)throw new InvalidDataException("Placement owner scope.");
            var rows=new List<PlacementRow>();var seen=new HashSet<int>();int actualMask=0;
            foreach(var line in lines.Skip(1)){
                var t=line.Trim().Split(' ');if(t.Length<7)throw new InvalidDataException("Placement row.");
                int slot=IntField(t[0],1,10),profile=IntField(t[1],0,199),group=IntField(t[2],1,255),side=IntField(t[3],0,3),current=IntField(t[4],0,25599),n=IntField(t[5],1,2048);
                if(t.Length!=6+n||!seen.Add(profile)||!profiles.Any(x=>x.Slot==slot)||!roster.Members.Any(m=>m.Profile==profile&&m.Slot==slot&&m.Group==group&&m.State=="active"))
                    throw new InvalidDataException("Placement row ownership.");
                var choices=t.Skip(6).Select(x=>IntField(x,0,25599)).ToArray();
                if(choices.Distinct().Count()!=n||!choices.Contains(current))throw new InvalidDataException("Placement legal edgepoint list.");
                actualMask|=1<<(slot-1);rows.Add(new(slot,profile,group,side,current,choices));
            }
            if(actualMask!=mask)throw new InvalidDataException("Placement participating owners.");
            placementOffer=new(seq,save,w,mask,rows.ToArray(),raw);
        }
        public PlacementChoiceReply SubmitPlacement(string account,PlacementChoiceRequest r)
        {
            lock(gate){
                if(!owner.manualPlacementEnabled||!ValidId(r.RequestId)||r.RequestId!=r.RequestId!.ToLowerInvariant()||r.Entries is not {Length:>0 and <=20}||r.Entries.Any(e=>e is null))return new(r.RequestId,"invalid");
                if(r.Epoch!=epoch||placementOffer is not {} offer||pendingCommand is not {} p||r.Operation!=offer.Operation||p.NativeSeq!=offer.Operation||r.Save!=offer.Save)return new(r.RequestId,"stale-view");
                var slot=profiles.Single(x=>x.Account==account).Slot;var bit=1<<(slot-1);
                if(!IsActive(account)||(offer.Owners&bit)==0)return new(r.RequestId,"forbidden");
                var entries=r.Entries.OrderBy(x=>x.Profile).ToArray();
                if(placementReplies.TryGetValue(r.RequestId!,out var old))return old.Slot==slot&&old.Epoch==r.Epoch&&old.Operation==r.Operation&&old.Save==r.Save&&old.Entries.SequenceEqual(entries)?old.Reply:new(r.RequestId,"conflict");
                if(!AllActivePresent)return new(r.RequestId,"absent");
                if(placementSent||(placementReadyMask&bit)!=0||placementReplies.Count>=20)return new(r.RequestId,"conflict");
                var own=offer.Rows.Where(x=>x.Slot==slot).ToArray();
                if(entries.Length!=own.Length||entries.Select(x=>x.Profile).Distinct().Count()!=entries.Length||entries.Any(x=>!own.Any(y=>y.Profile==x.Profile&&y.Choices.Contains(x.Grid))))return new(r.RequestId,"invalid");
                placementChoices.Add(slot,entries);placementReadyMask|=bit;
                var reply=new PlacementChoiceReply(r.RequestId,"applied");
                placementReplies.Add(r.RequestId!,(slot,r.Epoch,r.Operation,r.Save,entries,reply));return reply;
            }
        }
        void DispatchPlacementChoice(string ipc)
        {
            if(placementOffer is not {} offer||placementSent||placementReadyMask!=offer.Owners||!AllActivePresent)return;
            var rows=placementChoices.OrderBy(x=>x.Key).SelectMany(x=>x.Value.Select(e=>FormattableString.Invariant($"{x.Key} {e.Profile} {e.Grid}"))).ToArray();
            if(rows.Length!=offer.Rows.Length)throw new InvalidDataException("Placement final choice scope.");
            var tmp=Path.Combine(ipc,"placement-choice.new");
            File.WriteAllLines(tmp,new[]{FormattableString.Invariant($"placement-choice-1 {offer.Operation} {rows.Length}")}.Concat(rows));
            File.Move(tmp,Path.Combine(ipc,"placement-choice"),true);placementSent=true;
        }
    }
}
