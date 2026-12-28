static void Require(bool condition) { if(!condition)throw new Exception("Allocation invariant failed."); }
static void Reject(int basis,int cost,int n,int pct)
{
    try { CoopInitialAllocation.Calculate(basis,cost,n,pct); }
    catch(InvalidDataException) { return; }
    throw new Exception("Invalid allocation accepted.");
}
int count=0;
foreach(int b in new[]{3000,3001,30000,35000,45000,45001,45007})
foreach(int n in Enumerable.Range(2,9))
foreach(int p in Enumerable.Range(0,101))
{
    var a=CoopInitialAllocation.Calculate(b,3000,n,p);
    Require(a.Gross==b+(n-1)*3000L);
    Require(a.Treasury==(b-3000L)*p/100);
    Require(a.Personal.Length==n&&a.Personal.All(x=>x>=0));
    Require(a.Treasury+a.Personal.Sum()+3000L*n==a.Gross);
    Require(a.Personal.Max()-a.Personal.Min()<=1);
    Require(a.Personal.SequenceEqual(a.Personal.OrderDescending()));
    count++;
}
foreach(int n in new[]{2,4,6,10})
{
    var a=CoopInitialAllocation.Calculate(45000,3000,n,25);
    Require(a.Treasury==10500&&a.Personal.All(v=>v==31500/n));
}
Reject(2999,3000,2,25);Reject(45000,0,2,25);Reject(45000,3000,1,25);
Reject(45000,3000,11,25);Reject(45000,3000,2,-1);Reject(45000,3000,2,101);
Reject(int.MaxValue,3000,2,25);
Console.WriteLine($"PASS {count} allocation cases, 7 invalid inputs, deterministic integer remainder.");

var receiptText="sc13-finance-1 45000 42000 3\n1 0 60 3000 48000\n7 51 60 -3000 45000\n7 52 60 -3000 42000\n";
var receipt=CoopFinanceReceipt.Parse(receiptText);
receipt.ValidateBootstrap(45000,3000,[51,52]);
static void InvalidReceipt(Action action)
{
    try { action(); } catch(InvalidDataException) { return; }
    throw new Exception("Invalid journal accepted.");
}
InvalidReceipt(()=>CoopFinanceReceipt.Parse(receiptText.Replace("45000 42000 3","45000 42000 4")));
InvalidReceipt(()=>CoopFinanceReceipt.Parse(receiptText.Replace("-3000 45000","-2000 45000")));
InvalidReceipt(()=>CoopFinanceReceipt.Parse(receiptText.TrimEnd()));
InvalidReceipt(()=>CoopFinanceReceipt.Parse(receiptText.Replace("7 51","7 256")));
InvalidReceipt(()=>CoopFinanceReceipt.Parse(receiptText.Replace(" 60 "," -1 ")));
InvalidReceipt(()=>CoopFinanceReceipt.Parse(receiptText.Replace("45000 42000","45000 41999")));
InvalidReceipt(()=>receipt.ValidateBootstrap(45000,3000,[52,51]));
InvalidReceipt(()=>CoopFinanceReceipt.Parse(receiptText.Replace("7 51","6 51")).ValidateBootstrap(45000,3000,[51,52]));
InvalidReceipt(()=>CoopFinanceReceipt.Parse(receiptText.Replace("7 52","7 51")).ValidateBootstrap(45000,3000,[51,52]));
Console.WriteLine("PASS strict native finance receipt parsing, 9 invalid/incorrect attribution cases.");
