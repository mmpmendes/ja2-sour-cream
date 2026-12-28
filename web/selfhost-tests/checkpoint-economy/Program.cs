using Microsoft.Data.Sqlite;

// SQLite integration tests use actual transaction handler but synthetic
// receipts. This is not a playable campaign or proof of mine capture.
SQLitePCL.Batteries_V2.Init();
if(args.Length>0&&args[0] is "--sector-driver-qa" or "--sector-driver-fallback-qa" or "--sector-driver-map-qa"){await NativeContextProcessQa.Run(args);return;}
if(args.Length>0){SectorContextNativeQa.Run(args);return;}
NativeContextCapsuleQa.Run();
var campaignContextPath=Path.Combine(Path.GetTempPath(),"sc13-campaign-context-"+Guid.NewGuid().ToString("N")+".sqlite");
try{CampaignContextPublicationQa.Run([1,2],[4,5],campaignContextPath);Console.WriteLine("PASS campaign context authority: effects + checkpoint + receipt atomic; stale rejection, rollback, replay, campaign isolation.");}finally{File.Delete(campaignContextPath);}
using var c=new SqliteConnection("Data Source=:memory:;Foreign Keys=True");c.Open();
void Exec(string sql,SqliteTransaction? tx=null)
{
    using var cmd=c.CreateCommand();cmd.CommandText=sql;cmd.Transaction=tx;cmd.ExecuteNonQuery();
}
string Value(string sql)
{
    using var cmd=c.CreateCommand();cmd.CommandText=sql;return Convert.ToString(cmd.ExecuteScalar(),System.Globalization.CultureInfo.InvariantCulture)!;
}
void Check(bool ok) { if(!ok)throw new Exception("Wallet invariant failed."); }
Exec("""
CREATE TABLE coop_initial_economy(campaign_id TEXT PRIMARY KEY);
CREATE TABLE coop_initial_account(campaign_id TEXT,account TEXT,PRIMARY KEY(campaign_id,account));
CREATE TABLE session_runtime(campaign_id TEXT PRIMARY KEY,generation INTEGER,hash TEXT,epoch INTEGER,dirty INTEGER);
INSERT INTO coop_initial_economy VALUES('campaign');
INSERT INTO coop_initial_account VALUES('campaign','A'),('campaign','B');
INSERT INTO session_runtime VALUES('campaign',0,'initial',1,0);
""");
CoopLobby.CreateCheckpointEconomy(c);
Exec("""
INSERT INTO coop_wallet VALUES('campaign',0,'initial',42000,25,10500);
INSERT INTO coop_wallet_account VALUES('campaign','A',1,15750,1),('campaign','B',2,15750,1);
""");
string Snapshot()=>Value("SELECT generation||':'||hash||':'||aggregate||':'||treasury FROM coop_wallet")+
 ":"+Value("SELECT group_concat(balance,':') FROM (SELECT balance FROM coop_wallet_account ORDER BY slot)")+
 ":"+Value("SELECT count(*) FROM coop_wallet_event")+":"+Value("SELECT count(*) FROM coop_wallet_share");
string original=Snapshot();
var mine=CoopFinanceReceipt.Parse("sc13-finance-1 42000 42203 1\n17 0 120 203 42203\n");
void Apply(CoopFinanceReceipt receipt,long generation,string hash,SqliteTransaction tx)
    =>CoopLobby.ApplyEconomyReceipt(c,tx,"campaign",generation,hash,receipt);
void Rejected(CoopFinanceReceipt receipt,long generation)
{
    string before=Snapshot();
    using(var tx=c.BeginTransaction(deferred:false))
    {
        try{Apply(receipt,generation,"rejected",tx);}
        catch(InvalidDataException){tx.Rollback();Check(Snapshot()==before);return;}
        tx.Rollback();
    }
    throw new Exception("Unsafe receipt accepted.");
}
// Failure after the first real row of the candidate receipt, within the same
// transaction, must leave neither an event nor a partial balance update.
Rejected(CoopFinanceReceipt.Parse("sc13-finance-1 42000 42202 2\n17 0 120 203 42203\n22 0 120 -1 42202\n"),0);
Rejected(CoopFinanceReceipt.Parse("sc13-finance-1 42001 42002 1\n17 0 120 1 42002\n"),0);
Rejected(CoopFinanceReceipt.Parse("sc13-finance-1 42000 42001 1\n17 3 120 1 42001\n"),0);
Rejected(mine,1);
var unauthorizedCash=CoopFinanceReceipt.Parse("sc13-finance-1 42000 42099 1\n27 52 120 99 42099\n");
Rejected(unauthorizedCash,0); // Never credit an unassociated original cash receipt.
using(var tx=c.BeginTransaction(deferred:false)){
    CoopLobby.ApplyEconomyReceipt(c,tx,"campaign",0,"cash-candidate",unauthorizedCash,depositAccount:"B");
    tx.Rollback();
}
Check(Snapshot()==original);
using(var tx=c.BeginTransaction(deferred:false)){Apply(mine,0,"candidate",tx);tx.Rollback();}
Check(Snapshot()==original);
using(var tx=c.BeginTransaction(deferred:false))
{
    Apply(mine,0,"committed",tx);
    Exec("UPDATE session_runtime SET generation=1,hash='committed' WHERE campaign_id='campaign'",tx);
    tx.Commit();
}
Check(Snapshot()=="1:committed:42203:10550:15827:15826:1:2");
Rejected(mine,0);Rejected(mine,1);
using(var tx=c.BeginTransaction(deferred:false))
{
    Apply(CoopFinanceReceipt.Parse("sc13-finance-1 42203 42203 0\n"),1,"no-finance-change",tx);
    Exec("UPDATE session_runtime SET generation=2,hash='no-finance-change' WHERE campaign_id='campaign'",tx);
    tx.Commit();
}
Check(Snapshot()=="2:no-finance-change:42203:10550:15827:15826:1:2");
// An inactive player's remaining funds are already assumed swept by the
// future observer operation, not by this income handler.
Exec("""
UPDATE coop_wallet SET treasury=treasury+(SELECT balance FROM coop_wallet_account WHERE account='B');
UPDATE coop_wallet_account SET active=0,balance=0 WHERE account='B';
""");
using(var tx=c.BeginTransaction(deferred:false))
{
    Apply(CoopFinanceReceipt.Parse("sc13-finance-1 42203 42403 1\n16 0 121 200 42403\n"),2,"one-active",tx);
    Exec("UPDATE session_runtime SET generation=3,hash='one-active' WHERE campaign_id='campaign'",tx);
    tx.Commit();
}
Check(Snapshot()=="3:one-active:42403:26426:15977:0:2:3");
Console.WriteLine("PASS SQLite actual checkpoint wallet handler: mine split, deterministic remainder, unsupported event rollback, precommit rollback, stale/retry rejection, empty journal, active-only allocation.");

// Test actual money transfer transaction with exact replay and no new native
// money. Use the same actor-scoped request keys as the real WebSocket handler.
var first=new CoopLobby.TransferRequest(1,new string('a',32),3,0,500);
CoopLobby.TransferReply Transfer(string actor,CoopLobby.TransferRequest r,bool commit=true)
{
    using var tx=c.BeginTransaction(deferred:false);
    var result=CoopLobby.TransferMoney(c,tx,"campaign",actor,r);
    if(commit)tx.Commit();else tx.Rollback();
    return result;
}
Check(Transfer("B",first).Result=="forbidden");
Check(Transfer("A",first with{DestinationSlot=1}).Result=="forbidden");
Check(Transfer("A",first with{DestinationSlot=2}).Result=="forbidden");
Check(Transfer("A",first with{Amount=15978}).Result=="insufficient");
Check(Transfer("A",first with{Epoch=2}).Result=="stale-epoch");
Check(Transfer("A",first with{Generation=2}).Result=="stale-view");
var snap=Snapshot();
Check(Transfer("A",first,false).Result=="applied"&&Snapshot()==snap);
Check(Transfer("A",first).Result=="applied");
Check(Snapshot()=="4:one-active:42403:26926:15477:0:2:3");
Check(Transfer("A",first).Generation==4&&Snapshot()=="4:one-active:42403:26926:15477:0:2:3");
Check(Transfer("A",first with{Amount=501}).Result=="conflict");
Exec("UPDATE session_runtime SET epoch=2");
Check(Transfer("A",first).Generation==4);
Exec("UPDATE coop_wallet_account SET active=1 WHERE account='B'");
var second=new CoopLobby.TransferRequest(2,new string('b',32),4,2,477);
Check(Transfer("A",second).Result=="applied");
Check(Snapshot()=="5:one-active:42403:26926:15000:477:2:3");
Check(Transfer("B",second with{DestinationSlot=1}).Result=="stale-view");
Exec("UPDATE session_runtime SET dirty=1");
Check(Transfer("B",new CoopLobby.TransferRequest(2,new string('c',32),5,1,1)).Result=="busy");
Check(Value("SELECT count(*) FROM coop_wallet_transfer")=="2");
Console.WriteLine("PASS SQLite voluntary transfers, treasury contribution, private/inactive/insufficient guards, rollback, replay across epoch, conflicts and stale generation.");

// Payroll uses the actual ordered checkpoint transaction. This unit proof
// does NOT enable paid RPC recruitment or substitute for native daily events.
Exec("UPDATE session_runtime SET dirty=0");
var employers=new Dictionary<int,CoopLobby.RpcPayrollEmployer>{{61,new("A",100)},{70,new("B",553)}};
void SalaryReject(string journal,IReadOnlyDictionary<int,CoopLobby.RpcPayrollEmployer>? map)
{
    var before=Snapshot();
    using(var tx=c.BeginTransaction(deferred:false)){
        try{CoopLobby.ApplyEconomyReceipt(c,tx,"campaign",5,"salary-reject",CoopFinanceReceipt.Parse(journal),rpcSalaryAccounts:map);}
        catch(InvalidDataException){tx.Rollback();Check(Snapshot()==before);return;}
        tx.Rollback();
    }
    throw new Exception("Unsafe RPC salary accepted.");
}
SalaryReject("sc13-finance-1 42403 41850 1\n22 70 122 -553 41850\n",employers);
SalaryReject("sc13-finance-1 42403 41500 2\n17 0 122 203 42606\n22 70 123 -1106 41500\n",employers);
SalaryReject("sc13-finance-1 42403 42404 1\n22 70 122 1 42404\n",employers);
SalaryReject("sc13-finance-1 42403 42402 1\n22 70 122 -1 42402\n",null);
SalaryReject("sc13-finance-1 42403 42402 1\n22 97 122 -1 42402\n",new Dictionary<int,CoopLobby.RpcPayrollEmployer>{{97,new("A",1)}});
SalaryReject("sc13-finance-1 42403 42402 1\n22 59 122 -1 42402\n",new Dictionary<int,CoopLobby.RpcPayrollEmployer>{{59,new("A",1)}});
SalaryReject("sc13-finance-1 42403 42402 1\n22 70 122 -1 42402\n",new Dictionary<int,CoopLobby.RpcPayrollEmployer>{{70,new("alien",1)}});
using(var tx=c.BeginTransaction(deferred:false)){
    var payroll=CoopFinanceReceipt.Parse("sc13-finance-1 42403 42053 2\n17 0 122 203 42606\n22 70 123 -553 42053\n");
    CoopLobby.ApplyEconomyReceipt(c,tx,"campaign",5,"salary-commit",payroll,rpcSalaryAccounts:employers);
    Exec("UPDATE session_runtime SET generation=6,hash='salary-commit'",tx);
    tx.Commit();
}
Check(Snapshot()=="6:salary-commit:42053:26976:15077:0:4:6");
Check(Value("SELECT treasury_delta FROM coop_wallet_event WHERE generation=6 AND code=22")=="0");
Check(Value("SELECT account||':'||amount FROM coop_wallet_share WHERE generation=6 AND ordinal=1")=="B:-553");
Console.WriteLine("PASS SQLite RPC salary: original receipt order, owner-only debit, mine income, exact funds, foreign/unknown/free/heli rejection, rollback and conserved treasury.");

// Reservation policy tests use bounded synthetic catalogue rows only; they
// are not a claim that the campaign has discovered/acquired transport.
var transport=CoopVehicleReservationPolicy.Parse("vehicle-1 1 0 1\n0 5 10 9 1 0 1 6 0 3\n").Offers.Single();
Check(CoopVehicleReservationPolicy.Decide(transport,1,0,true)=="reserved");
Check(CoopVehicleReservationPolicy.Decide(transport,2,1,true)=="reserved-by-peer");
Check(CoopVehicleReservationPolicy.Decide(transport,1,1,true)=="already-reserved");
Check(CoopVehicleReservationPolicy.Decide(transport,2,1,false)=="forbidden");
Check(CoopVehicleReservationPolicy.Decide(transport,1,1,false)=="released");
Check(CoopVehicleReservationPolicy.Decide(transport with{Moving=true,Ready=false},1,1,false)=="unavailable");
Check(CoopVehicleReservationPolicy.Decide(transport with{Occupied=1},1,1,false)=="unavailable");
Check(CoopVehicleReservationPolicy.Decide(transport with{Eligibility=1},2,0,true)=="unavailable");
Check(CoopVehicleReservationPolicy.Decide(transport,0,0,true)=="forbidden");
Check(CoopVehicleReservationPolicy.Parse("vehicle-1 2 3 0\n").Offers.Length==0);
foreach(var invalid in new[]{
    "vehicle-1 1 0 1\n0 4 10 9 1 0 1 6 0 3\n", // enemy tank
    "vehicle-1 1 0 1\n0 5 10 9 1 1 1 6 0 3\n", // moving and ready
    "vehicle-1 1 0 1\n0 5 10 9 1 0 0 6 0 3\n", // unavailable but eligible
    "vehicle-1 1 0 1\n0 5 10 9 1 0 1 6 7 3\n", // too many occupants
    "vehicle-1 1 0 2\n0 5 10 9 1 0 1 6 0 3\n0 5 11 9 1 0 1 6 0 3\n",
    "vehicle-1 1 0 2\n0 5 10 9 1 0 1 6 0 3\n1 1 10 9 1 0 1 6 0 3\n",
    "vehicle-1 1 0 1\n0 5 10 9 1 0 1 6 0 4\n"}){
    bool rejected=false;try{CoopVehicleReservationPolicy.Parse(invalid);}catch(InvalidDataException){rejected=true;}Check(rejected);
}
Console.WriteLine("PASS bounded original vehicle catalogue and exclusive reserve/release policy, occupied/moving/foreign/invalid guards.");

// Discarded concurrency contract: actual durable SQLite transactions over
// synthetic validated receipt envelopes. No campaign runtime registration,
// original save merge, or claim that the full multi-sector game works yet.
var path=Path.Combine(Path.GetTempPath(),"sc13-context-test-"+Guid.NewGuid().ToString("N")+".sqlite");
try
{
    var cs="Data Source="+path+";Foreign Keys=True";
    var fp=new string('a',64);
    byte[] initialA=[1,2],initialB=[3,4],movedA=[5,6],movedB=[7,8];
    var a=new CoopSectorContextLedger.Walk("A","request-a",1,9,"13:2:0",1,0,51,1000,1001);
    var b=new CoopSectorContextLedger.Walk("B","request-b",1,9,"13:3:0",1,0,52,2000,2001);
    CoopSectorContextLedger.Receipt Receipt(CoopSectorContextLedger.Walk w,byte[] ck,uint world=111900,string? fingerprint=null)
        =>new(w.Account,w.Id,w.Epoch,w.GlobalRevision,w.Sector,w.Lease,w.Revision,w.Actor,w.From,w.To,world,fingerprint??fp,ck);
    void Refuse(Action act){try{act();}catch(InvalidDataException){return;}catch(InvalidOperationException){return;}throw new Exception("Sector invariant not enforced");}
    using(var x=new SqliteConnection(cs))
    using(var y=new SqliteConnection(cs))
    {
        x.Open();y.Open();var l=new CoopSectorContextLedger(x);var m=new CoopSectorContextLedger(y);
        l.Create();l.Initialize(1,9,111900,fp);l.Register("13:2:0",initialA,[(51,"A",1000),(38,"A",1100)]);
        l.Register("13:3:0",initialB,[(52,"B",2000),(6,"B",2100)]);
        Refuse(()=>l.Register("13:4:0",[1],[(51,"A",1)]));
        byte[] pa=new byte[718],pb=new byte[718];pb[0]=1;
        string Hp(byte[] p)=>Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(p));
        l.RegisterProfiles("13:2:0",[(100,pa)]);
        l.RegisterProfiles("13:3:0",[(101,pb)]);
        Refuse(()=>l.RegisterProfiles("13:2:0",[(101,pb)]));

        l.OpenAdmission();
        Check(l.Begin(a with {Account="B",Id="forged"}).Result=="forbidden");
        Check(l.Begin(a with {Sector="13:3:0",Id="wrong-sector"}).Result=="forbidden");
        Check(l.Begin(a with {Epoch=2,Id="wrong-epoch"}).Result=="barrier-or-stale");
        Check(l.Begin(a).Result=="pending");
        Check(l.Begin(a).Result=="pending");
        Check(l.Begin(a with {To=1002}).Result=="conflict");
        Check(m.Begin(a with {Id="same-sector",Actor=38,From=1100,To=1101}).Result=="busy-sector");
        Check(m.Begin(b).Result=="pending"); // SAME global revision; independent sectors
        l.CloseAdmission();Refuse(()=>l.Freeze());
        Check(m.Begin(b with {Id="new",Actor=6,From=2100,To=2101}).Result=="barrier-or-stale");
        Refuse(()=>l.Complete(Receipt(a,movedA,111901)));
        Refuse(()=>l.Complete(Receipt(a,movedA,fingerprint:new string('b',64))));
        Refuse(()=>l.Complete(Receipt(a with {Actor=38},movedA)));
        Refuse(()=>l.Complete(Receipt(a,initialA))); // no movement checkpoint
        Check(l.ReadCheckpoint(a.Sector,1).SequenceEqual(initialA));
        Check(m.ReadCheckpoint(b.Sector,1).SequenceEqual(initialB));
        var paNew=(byte[])pa.Clone();paNew[0]=2;var pbNew=(byte[])pb.Clone();pbNew[0]=3;
        var changeA=new CoopSectorContextLedger.ProfileDelta(100,Hp(pa),paNew);
        var changeB=new CoopSectorContextLedger.ProfileDelta(101,Hp(pb),pbNew);
        Refuse(()=>l.Complete(Receipt(a,movedA) with {LocalProfiles=[changeA,changeB]})); // rollback first local change
        Refuse(()=>l.Complete(Receipt(a,movedA) with {LocalProfiles=[changeA with {BeforeHash=fp}]}));
        Check(m.Complete(Receipt(b,movedB) with {LocalProfiles=[changeB]}).Result=="applied"); // reverse completion order
        Check(l.ReadCheckpoint(a.Sector,1).SequenceEqual(initialA));
        Check(l.Complete(Receipt(a,movedA) with {LocalProfiles=[changeA]}).Result=="applied");
        Check(l.Complete(Receipt(a,movedA) with {LocalProfiles=[changeA]}).Revision==1);
        Refuse(()=>l.Complete(Receipt(a,movedA)));
        Refuse(()=>l.Complete(Receipt(a,[8,9])));
        var manifest=l.Freeze();
        Check(manifest.GlobalRevision==9&&manifest.World==111900&&manifest.Sectors.Length==2&&manifest.Sectors.All(h=>h.Revision==1));
        Check(manifest.Members.Count(m=>m.Grid==1001||m.Grid==2001)==2&&manifest.Members.Length==4);
        Check(manifest.ProfileHeads.Length==2&&manifest.ProfileHeads.All(p=>p.Revision==1)&&manifest.ProfileHeads.Single(p=>p.Profile==100).Hash==Hp(paNew));
        l.OpenAdmission();
        var c1=a with {Id="before-crash",Revision=1,From=1001,To=1002};
        Check(l.Begin(c1).Result=="pending");
        // Close both connections with one uncompleted request.
    }
    using(var reopened=new SqliteConnection(cs))
    {
        reopened.Open();var l=new CoopSectorContextLedger(reopened);
        l.CloseAdmission();Refuse(()=>l.Freeze());
        l.Fence(a.Sector);
        Check(l.ReadCheckpoint(a.Sector,2).SequenceEqual(movedA));Refuse(()=>l.ReadCheckpoint(a.Sector,1));
        Check(l.ReadCheckpoint(b.Sector,1).SequenceEqual(movedB));
        var old=a with {Id="before-crash",Revision=1,From=1001,To=1002};
        Check(l.Begin(old).Result=="abandoned");
        Check(l.Complete(Receipt(old,[9])).Result=="abandoned");
        Check(l.Freeze().Sectors.Single(h=>h.Sector==a.Sector).Lease==2);
        l.OpenAdmission();
        Check(l.Begin(old with {Id="old-worker"}).Result=="stale-context");
        var fresh=old with {Id="fresh",Lease=2};Check(l.Begin(fresh).Result=="pending");
        Check(l.Reject(fresh,111900,fp).Result=="rejected");
        Check(l.Begin(fresh).Result=="rejected");
        Check(l.ReadCheckpoint(a.Sector,2).SequenceEqual(movedA));
        var final=fresh with {Id="fresh-accepted"};Check(l.Begin(final).Result=="pending");
        Check(l.Complete(Receipt(final,[10,11])).Revision==2);
        l.CloseAdmission();
        Check(l.Freeze().Sectors.Single(h=>h.Sector==b.Sector).Revision==1);
        l.OpenAdmission();
        var global=final with {Id="quest-effect",Revision=2,From=1002,To=1003};
        var peer=b with {Id="draining-peer",Revision=1,From=2001,To=2002};
        Check(l.Begin(global).Result=="pending"&&l.Begin(peer).Result=="pending");
        Check(l.RequireGlobal(global,"quest-fact").Result=="global-required");
        Refuse(()=>l.RequireGlobal(global,"strategic-event"));
        Refuse(()=>l.Freeze()); // peer still pending
        Check(l.Begin(global with {Id="admission-closed"}).Result=="barrier-or-stale");
        Check(l.Complete(Receipt(global,[99])).Result=="global-required");
        Check(l.ReadCheckpoint(a.Sector,3).SequenceEqual(new byte[]{10,11})); // candidate never committed
        Check(l.Complete(Receipt(peer,[12,13])).Result=="applied");
        var barrier=l.Freeze();
        Check(barrier.GlobalIntents.Length==1&&barrier.GlobalIntents[0].Reason=="quest-fact"&&barrier.GlobalRevision==9&&barrier.World==111900);
        Check(barrier.Members.Single(m=>m.Actor==51).Grid==1002&&barrier.Members.Single(m=>m.Actor==52).Grid==2002);
        Refuse(()=>l.OpenAdmission()); // requires a genuine global resolution, not yet implemented

    }
    Console.WriteLine("PASS experimental sector ledger: overlapping independent intents, same-sector serialization, ownership, barrier drain, atomic local commits, no global revision/clock mutation, duplicate/conflict, rejected path, restart/fencing/abandonment.");
}
finally{File.Delete(path);}

// Synthetic proof of atomic authoritative publication. Candidate bytes
// are deliberately fake here; native adapter tests separately establish
// the true map/actor/NPC reconciliation domain.
var authorityPath=Path.Combine(Path.GetTempPath(),"sc13-authority-test-"+Guid.NewGuid().ToString("N")+".sqlite");
try
{
    var cs="Data Source="+authorityPath+";Foreign Keys=True";
    var fp=new string('d',64);
    byte[] authorityOriginal=[10,20],candidateA=[11,21],candidateBoth=[12,22];
    string HashA(byte[] p)=>Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(p));
    void RefuseAuthority(Action action){try{action();}catch(InvalidDataException){return;}catch(InvalidOperationException){return;}throw new Exception("Authority invariant not enforced");}
    CoopSectorContextLedger.Manifest complete;
    CoopSectorContextLedger.ReconciledSector[] proofs;
    using(var db=new SqliteConnection(cs))
    {
        db.Open();var l=new CoopSectorContextLedger(db);
        l.Create();l.Initialize(1,9,111900,fp);l.InitializeAuthority(authorityOriginal);
        l.Register("13:2:0",[1,2],[(51,"A",1000)]);l.Register("13:3:0",[3,4],[(52,"B",2000)]);
        l.RegisterProfiles("13:2:0",[(100,new byte[718])]);
        l.OpenAdmission();
        var w=new CoopSectorContextLedger.Walk("A","authority-a",1,9,"13:2:0",1,0,51,1000,1001);
        Check(l.Begin(w).Result=="pending");
        l.CloseAdmission();RefuseAuthority(()=>l.Freeze());
        Check(l.Complete(new(w.Account,w.Id,w.Epoch,w.GlobalRevision,w.Sector,w.Lease,w.Revision,w.Actor,w.From,w.To,111900,fp,[1,5])).Result=="applied");
        var old=l.Freeze();
        var pA=new CoopSectorContextLedger.ReconciledSector(old.Sectors[0],HashA(authorityOriginal),HashA(candidateA));
        var pB=new CoopSectorContextLedger.ReconciledSector(old.Sectors[1],HashA(candidateA),HashA(candidateBoth));
        RefuseAuthority(()=>l.PublishReconciled("partial",old,HashA(authorityOriginal),[pA],candidateA));
        RefuseAuthority(()=>l.PublishReconciled("broken-chain",old,HashA(authorityOriginal),[pA,pB with {BeforeCanonicalHash=HashA(authorityOriginal)}],candidateBoth));
        RefuseAuthority(()=>l.PublishReconciled("wrong-owner",old with {Members=[old.Members[0] with {Account="B"},old.Members[1]]},HashA(authorityOriginal),[pA,pB],candidateBoth));
        RefuseAuthority(()=>l.PublishReconciled("wrong-final",old,HashA(authorityOriginal),[pA,pB],candidateA));
        Check(l.ReadAuthority().Checkpoint.SequenceEqual(authorityOriginal));
        l.Fence("13:3:0");
        RefuseAuthority(()=>l.PublishReconciled("stale-lease",old,HashA(authorityOriginal),[pA,pB],candidateBoth));
        complete=l.Freeze();proofs=[pA,pB with {LocalHead=complete.Sectors[1]}];
        l.OpenAdmission();
        RefuseAuthority(()=>l.PublishReconciled("not-closed",complete,HashA(authorityOriginal),proofs,candidateBoth));
        l.CloseAdmission();
        Check(l.ReadAuthority().Checkpoint.SequenceEqual(authorityOriginal));
    }
    // Process restart before final publication must retain authorityOriginal head.
    using(var db=new SqliteConnection(cs))
    {
        db.Open();var l=new CoopSectorContextLedger(db);
        Check(l.ReadAuthority().Checkpoint.SequenceEqual(authorityOriginal));
        // Force failure at the final journal insert, AFTER the head and
        // lease updates. SQLite must roll back every write.
        using(var trigger=db.CreateCommand()){
            trigger.CommandText="CREATE TRIGGER sc13_test_abort_publish BEFORE INSERT ON sc13_context_reconciliation BEGIN SELECT RAISE(ABORT,'test rollback'); END";
            trigger.ExecuteNonQuery();
        }
        try{l.PublishReconciled("forced-failure",complete,HashA(authorityOriginal),proofs,candidateBoth);throw new Exception("Injected failure did not fire");}
        catch(SqliteException ex) when(ex.SqliteErrorCode==19){}
        Check(l.ReadAuthority().Head.GlobalRevision==9&&l.ReadAuthority().Checkpoint.SequenceEqual(authorityOriginal));
        Check(l.Freeze().Sectors.SequenceEqual(complete.Sectors));
        using(var trigger=db.CreateCommand()){trigger.CommandText="DROP TRIGGER sc13_test_abort_publish";trigger.ExecuteNonQuery();}
        var committed=l.PublishReconciled("whole-batch",complete,HashA(authorityOriginal),proofs,candidateBoth);
        Check(committed.GlobalRevision==10&&committed.Hash==HashA(candidateBoth));
        Check(l.ReadAuthority().Checkpoint.SequenceEqual(candidateBoth));
        RefuseAuthority(()=>l.OpenAdmission()); // requires re-anchor
        RefuseAuthority(()=>l.ReadCheckpoint("13:2:0",complete.Sectors[0].Lease));
        Check(l.ReadCheckpoint("13:2:0",complete.Sectors[0].Lease+1).SequenceEqual(new byte[]{1,5}));
        Check(l.PublishReconciled("whole-batch",complete,HashA(authorityOriginal),proofs,candidateBoth)==committed);
        RefuseAuthority(()=>l.PublishReconciled("whole-batch",complete,HashA(authorityOriginal),[proofs[0],proofs[1] with {AfterCanonicalHash=HashA(candidateA)}],candidateA));
    }
    using(var db=new SqliteConnection(cs))
    {
        db.Open();var l=new CoopSectorContextLedger(db);
        Check(l.ReadAuthority().Head.GlobalRevision==10&&l.ReadAuthority().Checkpoint.SequenceEqual(candidateBoth));
        Check(l.PublishReconciled("whole-batch",complete,HashA(authorityOriginal),proofs,candidateBoth).GlobalRevision==10);
        RefuseAuthority(()=>l.PublishReconciled("new-old-batch",complete,HashA(authorityOriginal),proofs,candidateBoth));
        var prior=l.ReadAuthority().Head;byte[] newCanonical=[13,23];
        var fresh=complete.Sectors.Select(h=>new CoopSectorContextLedger.FreshSector(h.Sector,[8,9],complete.Members.Where(m=>m.Sector==h.Sector).ToArray(),h.Sector=="13:3:0"?[new(101,new byte[718])]:[])).ToArray();
        var transition=new CoopSectorContextLedger.OriginalLeaseTransition(prior.Hash,HashA(newCanonical),[new(100,"13:2:0",null),new(101,null,"13:3:0")]);
        RefuseAuthority(()=>l.Reanchor("unverified",prior,111900,fp,fresh,newCanonical));
        RefuseAuthority(()=>l.Reanchor("wrong",prior,111900,fp,fresh,newCanonical,transition with{Changes=[transition.Changes[0]]}));
        RefuseAuthority(()=>l.Reanchor("owned",prior,111900,fp,[fresh[0] with{Profiles=[new(51,new byte[718])]},fresh[1]],newCanonical,transition));
        var anchor=l.Reanchor("original-entry",prior,111900,fp,fresh,newCanonical,transition);
        Check(anchor.GlobalRevision==11&&l.ActiveProfileLeases().SequenceEqual(new[]{(101,"13:3:0")}));
        using(var q=db.CreateCommand()){q.CommandText="SELECT count(*) FROM sc13_context_profile WHERE profile=100 AND active=0";Check((long)q.ExecuteScalar()! ==1);}
        Check(l.Reanchor("original-entry",prior,111900,fp,fresh,newCanonical,transition)==anchor);l.OpenAdmission();l.CloseAdmission();
        Console.WriteLine("PASS original admission lease change: exact receipt only, owned actor guarded, retired profile history retained, replay.");
    }
    Console.WriteLine("PASS atomic authority publication: complete frozen manifest, chained sector receipts, partial/wrong/stale rejection, original until commit, injected rollback, restart, exact idempotency and lease fencing.");
}
finally{File.Delete(authorityPath);}
