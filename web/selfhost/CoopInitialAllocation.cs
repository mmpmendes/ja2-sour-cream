sealed record CoopInitialAllocation(long Gross,long Treasury,long[] Personal)
{
    public static CoopInitialAllocation Calculate(int baseCash,int impCost,int players,int commonPercent)
    {
        if(baseCash<0||impCost<=0||baseCash<impCost||players is <2 or >10||commonPercent is <0 or >100)
            throw new InvalidDataException("Invalid cooperative budget.");
        long gross=(long)baseCash+(players-1L)*impCost;
        if(gross>int.MaxValue)throw new InvalidDataException("Native balance overflow.");
        var (treasury,personal)=Split(baseCash-impCost,players,commonPercent);
        return new(gross,treasury,personal);
    }
    public static (long Treasury,long[] Shares) Split(long amount,int active,int commonPercent)
    {
        if(amount is <0 or >int.MaxValue||active is <1 or >10||commonPercent is <0 or >100)
            throw new InvalidDataException("Invalid distribution.");
        long treasury=amount*commonPercent/100;
        long pool=amount-treasury;
        // The locked slot order breaks remainder ties; no money disappears.
        var shares=Enumerable.Range(0,active).Select(i=>pool/active+(i<pool%active?1:0)).ToArray();
        return (treasury,shares);
    }
}
