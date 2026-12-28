using System.Globalization;

// The private native worker emits exactly ordered finance entries, so a net
// balance change cannot conceal a second debit or incorrect attribution.
sealed record CoopFinanceEntry(int Code,int Second,uint Minute,int Amount,int After);
sealed record CoopFinanceReceipt(int Before,int After,CoopFinanceEntry[] Entries)
{
    public const int AnonymousDeposit=1, ImpProfile=7, GoldMine=16, SilverMine=17, NpcPayment=22;
    static int Number(string s)
    {
        if(!int.TryParse(s,NumberStyles.AllowLeadingSign,CultureInfo.InvariantCulture,out int v)||
           s!=v.ToString(CultureInfo.InvariantCulture))throw new InvalidDataException("Invalid finance number.");
        return v;
    }
    static uint Unsigned(string s)
    {
        if(!uint.TryParse(s,NumberStyles.None,CultureInfo.InvariantCulture,out uint v)||
           s!=v.ToString(CultureInfo.InvariantCulture))throw new InvalidDataException("Invalid finance date.");
        return v;
    }
    public static CoopFinanceReceipt Read(string path)
    {
        var f=new FileInfo(path);
        if(!f.Exists||f.LinkTarget is not null||f.Length is <=0 or >262144)throw new InvalidDataException("Missing or invalid native finance receipt.");
        return Parse(File.ReadAllText(path));
    }
    public static CoopFinanceReceipt Parse(string text)
    {
        if(text.Length is <=0 or >262144||!text.EndsWith('\n'))throw new InvalidDataException();
        var lines=text.Split('\n');var head=lines[0].Split(' ');
        if(head.Length!=4||head[0]!="sc13-finance-1")throw new InvalidDataException();
        int before=Number(head[1]),after=Number(head[2]),count=Number(head[3]);
        if(before<0||after<0||count is <0 or >4096||lines.Length!=count+2)throw new InvalidDataException();
        var entries=new CoopFinanceEntry[count];int balance=before;
        for(int i=0;i<count;i++)
        {
            var fields=lines[i+1].Split(' ');if(fields.Length!=5)throw new InvalidDataException();
            int code=Number(fields[0]),second=Number(fields[1]),amount=Number(fields[3]),next=Number(fields[4]);
            uint minute=Unsigned(fields[2]);
            if(code is <0 or >255||second is <0 or >255||next<0||(long)balance+amount!=next)throw new InvalidDataException();
            entries[i]=new(code,second,minute,amount,next);balance=next;
        }
        if(balance!=after)throw new InvalidDataException();
        return new(before,after,entries);
    }
    public void ValidateBootstrap(int basis,int cost,int[] profiles)
    {
        long gross=(long)basis+(profiles.Length-1L)*cost;
        long net=(long)basis-cost;
        if(profiles.Length is <2 or >10||cost<=0||basis<cost||gross>int.MaxValue||
           Before!=basis||After!=net||Entries.Length!=profiles.Length+1||
           Entries[0].Code!=AnonymousDeposit||Entries[0].Second!=0||
           Entries[0].Amount!=gross-basis||Entries[0].After!=gross)
            throw new InvalidDataException("Unreconciled IMP funding.");
        for(int i=0;i<profiles.Length;i++)
            if(Entries[i+1].Code!=ImpProfile||Entries[i+1].Second!=profiles[i]||Entries[i+1].Amount!=-cost)
                throw new InvalidDataException("Incorrect individual IMP debit.");
    }
}
