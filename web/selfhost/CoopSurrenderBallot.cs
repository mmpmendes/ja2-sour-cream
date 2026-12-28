static class CoopSurrenderBallot
{
    // Bit masks are assigned by the authoritative encounter, not by peers.
    public static bool CanVote(int owners,int yes,int no,int bit,bool sent)
        => !sent&&owners>0&&bit>0&&(bit&(bit-1))==0&&(owners&bit)!=0&&
            ((yes|no)&bit)==0&&no==0;

    // 1 = unanimous surrender; 0 = refused; null = still deliberating.
    public static int? Decision(int owners,int yes,int no)
    {
        if(owners<=0||(yes&no)!=0||((yes|no)&~owners)!=0)throw new ArgumentException("Invalid surrender ballot.");
        return no!=0?0:yes==owners?1:null;
    }
}
