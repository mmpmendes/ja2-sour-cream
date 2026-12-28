// Internal host continuation after an actually committed automatic battle.
// This marker is never a browser operation. Original due events retain
// their timestamps, ordering and original prebattle interrupt behavior.
sealed partial class CoopLobby
{
    bool dueEnabled;
    sealed record PendingDue(long Save,uint World,long Started,bool Sent);
    sealed partial class SessionWorker
    {
        bool dueTracking;
        PendingDue? pendingDue;
        bool ShouldHoldDue()=>dueTracking&&(pendingDue!=null||lastAutoResult is {} result&&result.World==state.World&&
            currentEncounter is {Stage:"none",DueReady:true} encounter&&encounter.World==state.World&&encounter.Save==lastSave);
        void ScheduleDue(){
            if(!ShouldHoldDue()||pendingDue!=null||dirty||granted||failed||finished||!state.Paused||state.Phase!="paused"||
               pendingCommand!=null||pendingHire!=null||pendingContract!=null||pendingCommon!=null||pendingCredit!=null||pendingMove!=null||pendingTrade!=null||pendingSquad!=null||pendingSector!=null)return;
            owner.MarkWorkerDirty(id,epoch);dirty=true;pendingDue=new(lastSave,state.World,clock.ElapsedMilliseconds,false);
        }
        void DispatchDue(string ipc){
            if(pendingDue is not {} p)return;
            if(!AllActivePresent){pendingDue=p with {Started=clock.ElapsedMilliseconds};return;}
            if(clock.ElapsedMilliseconds-p.Started>65000)throw new IOException("Original due event timed out.");
            if(p.Sent)return;
            var temp=Path.Combine(ipc,"advance-due.new");File.WriteAllText(temp,FormattableString.Invariant($"{p.Save} {p.World}\n"));
            File.Move(temp,Path.Combine(ipc,"advance-due"),true);pendingDue=p with {Sent=true};
        }
        bool ReadDueResult(string ipc,NativeState next){
            if(pendingDue is not {} p)return true;
            var f=new FileInfo(Path.Combine(ipc,"due-result"));if(!f.Exists)return false;
            if(f.LinkTarget!=null||f.Length is <=0 or >128)throw new InvalidDataException("Invalid due result file.");
            var x=File.ReadAllText(f.FullName).Trim().Split(' ');
            if(x.Length!=4||!long.TryParse(x[0],out var before)||before!=p.Save||!long.TryParse(x[1],out var save)||
               !uint.TryParse(x[2],out var world)||world!=p.World||x[3] is not("prebattle" or "checkpoint")||
               save!=before+(x[3]=="checkpoint"?1:0))throw new InvalidDataException("Invalid original due result.");
            if(next.Save<save||next.Phase!="paused")return false;
            if(next.Save!=save||next.World!=world||!next.Paused)throw new InvalidDataException("Original due event state mismatch.");
            // A PBI has no original save. Keep dirty and the previously
            // committed save intact; recovery will run the same due event.
            if(x[3]=="prebattle"){
                ReadEncounter(ipc,next);
                if(currentEncounter is not {Stage:"prebattle"} enc||enc.Save!=lastSave||enc.World!=world)throw new InvalidDataException("Missing original due prebattle.");
            }
            // For a completed safe event, normal generation handling below
            // commits its original checkpoint and clears dirty atomically.
            Console.WriteLine($"Cooperative QA original due event: {x[3]} at {world}, save {save}.");
            File.Delete(f.FullName);pendingDue=null;return true;
        }
    }
}
