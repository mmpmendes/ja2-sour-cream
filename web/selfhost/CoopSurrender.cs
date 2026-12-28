using System.Globalization;

sealed partial class CoopLobby
{
    // Explicit, original combat surrender prompt. The transport shares the
    // existing bound choice request envelope, not NPC dialogue authority.
    sealed record SurrenderOffer(long Revision,long Operation,long Save,uint World,int Owners);
    sealed partial class SessionWorker
    {
        SurrenderOffer? surrenderOffer;
        int surrenderYes,surrenderNo;
        bool surrenderSent;
        readonly Dictionary<string,(string Account,NpcChoiceRequest Request,NpcChoiceReply Reply)> surrenderReplies=[];
        object? PublicSurrender(string account)
        {
            if(surrenderOffer is not {} offer)return null;
            var slot=profiles.Single(p=>p.Account==account).Slot;
            var bit=1<<(slot-1);
            return new {offer.Revision,offer.Operation,offer.Owners,yes=surrenderYes,no=surrenderNo,
                canVote=IsActive(account)&&CoopSurrenderBallot.CanVote(offer.Owners,surrenderYes,surrenderNo,bit,surrenderSent)};
        }
        void ClearSurrender()
        {
            surrenderOffer=null;surrenderYes=0;surrenderNo=0;surrenderSent=false;surrenderReplies.Clear();
        }
        void ReadSurrenderView(string ipc,uint world)
        {
            if(!battleEntryTracking||pendingCommand is not {} p){ClearSurrender();return;}
            var f=new FileInfo(Path.Combine(ipc,"surrender-view"));
            if(!f.Exists){if(surrenderSent)ClearSurrender();return;}
            if(f.LinkTarget!=null||f.Length is <=0 or >256)throw new InvalidDataException("Surrender view length.");
            var t=File.ReadAllText(f.FullName).Trim().Split(' ');
            if(t.Length!=6||t[0]!="surrender-1"||!long.TryParse(t[1],NumberStyles.None,CultureInfo.InvariantCulture,out var revision)||revision<=0||
               !long.TryParse(t[2],NumberStyles.None,CultureInfo.InvariantCulture,out var operation)||operation!=p.NativeSeq||
               !long.TryParse(t[3],NumberStyles.None,CultureInfo.InvariantCulture,out var save)||save!=lastSave||
               !uint.TryParse(t[4],NumberStyles.None,CultureInfo.InvariantCulture,out var stamp)||stamp!=world||world!=state.World)
                throw new InvalidDataException("Surrender view binding.");
            var mask=IntField(t[5],1,3);
            if(currentEncounter is not {Stage:"tactical",Active:{} active}||currentRoster is not {} roster)
                throw new InvalidDataException("Surrender outside original combat.");
            var known=roster.Members.Where(m=>m.State=="active"&&!m.Between&&m.Life>0&&m.X==active.X&&m.Y==active.Y&&m.Z==active.Z)
                .Aggregate(0,(bits,m)=>bits|(1<<(m.Slot-1)));
            if((mask&known)!=mask)throw new InvalidDataException("Surrender participant ownership mismatch.");
            var next=new SurrenderOffer(revision,operation,save,stamp,mask);
            if(surrenderOffer!=null&&surrenderOffer!=next)throw new InvalidDataException("Surrender view changed during vote.");
            surrenderOffer=next;
        }
        NpcChoiceReply SubmitSurrenderChoice(string account,NpcChoiceRequest r)
        {
            if(!battleEntryTracking||!ValidId(r.RequestId)||r.Epoch!=epoch||r.Choice is not (9 or 10))return new(r.RequestId,"invalid");
            if(surrenderOffer is not {} offer||pendingCommand is not {} p||p.NativeSeq!=offer.Operation||r.Operation!=offer.Operation||r.Revision!=offer.Revision)return new(r.RequestId,"stale-view");
            var bit=1<<(profiles.Single(x=>x.Account==account).Slot-1);
            if(!IsActive(account)||(offer.Owners&bit)==0)return new(r.RequestId,"forbidden");
            if(surrenderReplies.TryGetValue(r.RequestId!,out var old))return old.Account==account&&old.Request==r?old.Reply:new(r.RequestId,"conflict");
            if(!AllActivePresent)return new(r.RequestId,"absent");
            if(!CoopSurrenderBallot.CanVote(offer.Owners,surrenderYes,surrenderNo,bit,surrenderSent))return new(r.RequestId,"conflict");
            if(surrenderReplies.Count>=16)return new(r.RequestId,"unavailable");
            if(r.Choice==9)surrenderYes|=bit;else surrenderNo|=bit;
            var reply=new NpcChoiceReply(r.RequestId,"applied");surrenderReplies.Add(r.RequestId!,(account,r,reply));return reply;
        }
        void DispatchSurrenderChoice(string ipc)
        {
            if(surrenderOffer is not {} offer||surrenderSent||!AllActivePresent)return;
            // Original surrender affects the whole sector. Unanimity of
            // actual affected owners is required to accept; any refusal
            // preserves the battle, without waiting for other votes.
            var decision=CoopSurrenderBallot.Decision(offer.Owners,surrenderYes,surrenderNo);if(decision==null)return;
            var tmp=Path.Combine(ipc,"surrender-choice.new");
            File.WriteAllText(tmp,FormattableString.Invariant($"{offer.Operation} {offer.Revision} {offer.Owners} {decision.Value}\n"));
            File.Move(tmp,Path.Combine(ipc,"surrender-choice"),true);surrenderSent=true;
        }
    }
}
