// Container proof receipt only: original opening action and stable checkpoint.
// Does not expose item pool, grant AP, or replace original interaction.
sealed partial class CoopLobby
{
    static void ValidateContainerReceipt(string text,long seq,int profile,int target,uint world,string outcome,int beforeGrid,int afterGrid,int beforeAP,int afterAP,bool turnBased){
        var q=text.Trim().Split(' ');
        if(q.Length!=7||q[0]!="container-action-1"||!long.TryParse(q[1],out var serial)||serial!=seq||
           IntField(q[2],0,199)!=profile||IntField(q[3],0,25599)!=target||IntField(q[4],0,1)!=0||
           !uint.TryParse(q[6],out var w)||w!=world)throw new InvalidDataException("Original container action mismatch.");
        int after=IntField(q[5],-1,1);
        if(outcome=="complete"&&(after!=1||beforeGrid!=afterGrid||turnBased&&afterAP>=beforeAP||!turnBased&&afterAP!=beforeAP))
            throw new InvalidDataException("Original container did not open as requested.");
        if(outcome=="stopped"&&after==1)throw new InvalidDataException("Inconsistent original container result.");
    }
}
