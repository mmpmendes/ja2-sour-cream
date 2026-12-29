using Microsoft.Data.Sqlite;
using System.Reflection;
using System.Text.Json;

// Invoke the production parser and serializer, without starting its web
// host, database, native engine or a listener. All records below are synthetic.
var lobby=Assembly.Load("SourCream.SelfHost").GetType("CoopLobby",throwOnError:true)!;
const BindingFlags StaticPrivate=BindingFlags.Static|BindingFlags.NonPublic;
var parseRoster=lobby.GetMethod("ParseRoster",StaticPrivate)!;
var parseTactical=lobby.GetMethod("ParseTacticalMulti",StaticPrivate)!;
var message=lobby.GetMethod("MultiProjectionMessage",StaticPrivate)!;
var assignment=lobby.GetNestedType("ProfileAssignment",BindingFlags.NonPublic)!;
object Owner(int slot,int profile)=>Activator.CreateInstance(assignment,new object[]{slot,"fixture-"+slot,profile})!;
object? Call(MethodInfo method,params object?[] args)
{
    try {return method.Invoke(null,args);}
    catch(TargetInvocationException e) when(e.InnerException is not null){throw e.InnerException;}
}
object Roster(int z=0)=>Call(parseRoster,$"roster-1 7 4\n165 1 imp active 80 90 70 9 1 {z} 0 1 0\n166 2 imp active 80 90 70 9 1 {z} 0 2 0\n")!;
const string A="A 165 1 0 0 15282 825 955 1 0 1 6 0 1 200 41 42 43 44 45\nA 166 2 0 0 15283 825 955 1 0 1 6 0 1 200 41 42 43 44 45\n";
string Data(string records="",int rev=2,int profile=165,int z=0)=>$"{rev} v2 4 7 9 1 {z}\n"+A+$"P {profile} 80 8\n"+records;
object? Parse(string rows,bool boxes=true,bool doors=true,bool rooms=true,bool ground=true,int slot=1,int profile=165,int z=0,long save=4,bool containerItems=false)=>Call(parseTactical,rows,Owner(slot,profile),Roster(z),save,true,true,false,false,false,false,false,doors,rooms,ground,boxes,containerItems);
JsonElement Dto(object? before,object after)=>JsonSerializer.SerializeToElement(Call(message,before,after),new JsonSerializerOptions(JsonSerializerDefaults.Web));
void Check(bool value,string reason){if(!value)throw new Exception(reason);}
int passed=0;
void Pass(string name,Action test){test();Console.WriteLine("PASS "+name);passed++;}
void Reject(string name,Action test)=>Pass(name,()=>{try{test();}catch(InvalidDataException){return;}throw new Exception("Expected InvalidDataException: "+name);});
var enabled=Parse(Data("D 500 0\nB 865 0\nB 866 1\nR 2\n"))!;
var snap=Dto(null,enabled);
Pass("bounded typed owner container snapshot",()=>{
    Check(snap.GetProperty("kind").GetString()=="snapshot","not snapshot");
    Check(snap.GetProperty("view").GetInt32()==1,"wrong owner");
    var boxes=snap.GetProperty("containers");
    Check(boxes.GetArrayLength()==2&&boxes[0].GetProperty("id").GetInt32()==865&&!boxes[0].GetProperty("open").GetBoolean(),"wrong B");
    Check(boxes[1].EnumerateObject().Count()==2&&boxes[1].GetProperty("open").GetBoolean(),"unexpected B metadata");
});
Pass("default flag off omits field",()=>{
    var legacy=Parse(Data("D 500 0\nR 2\n"),boxes:false)!;
    Check(!Dto(null,legacy).TryGetProperty("containers",out _),"legacy capability leaked");
});
Pass("empty enabled box list is explicit",()=>Check(Dto(null,Parse(Data())!).GetProperty("containers").GetArrayLength()==0,"missing capability"));
Pass("owner projection cannot be switched by private rows",()=>Check(Dto(null,Parse(Data("B 999 1\n",profile:166),slot:2,profile:166)!).GetProperty("view").GetInt32()==2,"second owner"));
Reject("B blocked when flag off",()=>Parse(Data("B 865 0\n"),boxes:false));
Reject("B requires door FOV",()=>Parse(Data(),doors:false));
Reject("B requires room FOV",()=>Parse(Data(),rooms:false));
Reject("B requires ground FOV",()=>Parse(Data(),ground:false));
Reject("B malformed bool",()=>Parse(Data("B 865 2\n")));
Reject("B negative grid",()=>Parse(Data("B -1 1\n")));
Reject("B out of bounds grid",()=>Parse(Data("B 25600 1\n")));
Reject("B extra private fields",()=>Parse(Data("B 865 1 42\n")));
Reject("B duplicate grid",()=>Parse(Data("B 865 1\nB 865 0\n")));
Reject("B cap exceeded",()=>Parse(Data(string.Concat(Enumerable.Range(0,65).Select(i=>$"B {i} 0\n")))));
Reject("B conflicts with D",()=>Parse(Data("D 865 1\nB 865 0\n")));
Reject("D may not follow B",()=>Parse(Data("B 865 0\nD 500 1\n")));
Reject("G may not follow B",()=>Parse(Data("B 865 0\nG 2 15282 0 1 1\n")));
Reject("B may not follow R",()=>Parse(Data("R 2\nB 865 1\n")));
Reject("B underground",()=>Parse(Data("B 865 1\n",z:1),z:1));
Reject("foreign private profile",()=>Parse(Data("B 865 0\n",profile:166)));
Pass("stale save rejected without projection",()=>Check(Parse(Data("B 865 0\n"),save:5)==null,"stale save accepted"));
Pass("delta updates known box and removes old visibility",()=>{
    var after=Parse(Data("D 500 0\nB 866 0\nR 2\n",rev:3))!;
    var dto=Dto(enabled,after);
    Check(dto.GetProperty("kind").GetString()=="delta"&&dto.GetProperty("base").GetInt32()==2,"not delta");
    var change=dto.GetProperty("containers");
    Check(change.GetProperty("remove")[0].GetInt32()==865&&change.GetProperty("upsert")[0].GetProperty("id").GetInt32()==866&&!change.GetProperty("upsert")[0].GetProperty("open").GetBoolean(),"wrong revocation");
});
Pass("capability change forces full snapshot",()=>{
    var after=Parse(Data("D 500 0\nR 2\n",rev:3),boxes:false)!;
    var dto=Dto(enabled,after);
    Check(dto.GetProperty("kind").GetString()=="snapshot"&&!dto.TryGetProperty("containers",out _),"capability delta");
});
Pass("clear revokes container projection",()=>{
    var clear=Parse("3 v2 4 7 none\n")!;
    var dto=Dto(enabled,clear);
    Check(dto.GetProperty("kind").GetString()=="clear"&&!dto.TryGetProperty("containers",out _),"clear leaked B");
});
Pass("different owner gets fresh snapshot, no previous owner's B",()=>{
    var second=Parse(Data("B 999 0\n",rev:3,profile:166),slot:2,profile:166)!;
    var dto=Dto(enabled,second);
    Check(dto.GetProperty("kind").GetString()=="snapshot"&&dto.GetProperty("containers").GetArrayLength()==1&&dto.GetProperty("containers")[0].GetProperty("id").GetInt32()==999,"owner mixed");
});
var lootView=Parse(Data("B 865 1\nL 15 865 243 1\n"),containerItems:true)!;
Pass("L is separate from G and requires opened B",()=>{var d=Dto(null,lootView);Check(d.GetProperty("containerItems").GetArrayLength()==1&&d.GetProperty("ground").GetArrayLength()==0,"L leaked to G");});
Reject("L absent when pickup capability off",()=>Parse(Data("B 865 1\nL 15 865 243 1\n")));
Reject("L requires B capability",()=>Parse(Data(),boxes:false,containerItems:true));
Reject("L rejects hidden closed container",()=>Parse(Data("B 865 0\nL 15 865 243 1\n"),containerItems:true));
Reject("L rejects unobserved container",()=>Parse(Data("B 865 1\nL 15 866 243 1\n"),containerItems:true));
Reject("L rejects shared ground identity",()=>Parse(Data("G 15 865 0 243 1\nB 865 1\nL 15 865 243 1\n"),containerItems:true));
Reject("L rejects multiple or stack item",()=>Parse(Data("B 865 1\nL 15 865 243 2\n"),containerItems:true));
Reject("L rejects multiple singleton rows at same grid",()=>Parse(Data("B 865 1\nL 15 865 243 1\nL 16 865 243 1\n"),containerItems:true));
Pass("L delta revokes contents together with B",()=>{var after=Parse(Data(rev:3),containerItems:true)!;var d=Dto(lootView,after);Check(d.GetProperty("containerItems").GetProperty("remove")[0].GetInt32()==15&&d.GetProperty("containers").GetProperty("remove")[0].GetInt32()==865,"L revocation failed");});
var receipt=lobby.GetMethod("ValidateContainerReceipt",StaticPrivate)!;
void Receipt(string text,string outcome="complete",int afterGrid=100,int beforeAP=8,int afterAP=8,bool combat=false)=>Call(receipt,text,7L,165,101,123u,outcome,100,afterGrid,beforeAP,afterAP,combat);
const string opened="container-action-1 7 165 101 0 1 123";
Pass("receipt binds original opening in peaceful phase",()=>Receipt(opened));
Pass("receipt binds original opening in combat phase",()=>Receipt(opened,afterAP:5,combat:true));
Reject("reject stale original serial",()=>Receipt(opened.Replace(" 7 "," 6 ")));
Reject("reject foreign original actor",()=>Receipt(opened.Replace(" 165 "," 166 ")));
Reject("reject different target",()=>Receipt(opened.Replace(" 101 "," 102 ")));
Reject("reject changed clock",()=>Receipt(opened.Replace(" 123"," 124")));
Reject("reject observation before callback",()=>Receipt("container-action-1 7 165 101 0 0 123"));
Reject("reject already-open replay",()=>Receipt("container-action-1 7 165 101 1 1 123"));
Reject("reject movement during adjacent action",()=>Receipt(opened,afterGrid:99));
Reject("reject no AP deduction in combat",()=>Receipt(opened,combat:true));
Reject("reject AP grant in peaceful action",()=>Receipt(opened,afterAP:9));
Reject("reject contradictory stopped outcome",()=>Receipt(opened,outcome:"stopped"));
Pass("original stopped action remains closed",()=>Receipt("container-action-1 7 165 101 0 0 123",outcome:"stopped"));
// Actual durable command ledger and commit transaction, isolated synthetic
// checkpoint bytes. Native animation persistence is a separate integration gate.
var cmdType=lobby.GetNestedType("CommandRequest",BindingFlags.NonPublic)!;
var pendingType=lobby.GetNestedType("PendingCommand",BindingFlags.NonPublic)!;
var planType=lobby.GetNestedType("CombatPlan",BindingFlags.NonPublic)!;
var combatReceiptType=lobby.GetNestedType("CombatReceipt",BindingFlags.NonPublic)!;
var lookDirection=lobby.GetMethod("OriginalLookDirection",StaticPrivate)!;
int Dir(int from,int to)=>(int)Call(lookDirection,from,to)!;
Pass("eight original atan8 octants and near-octant boundaries",()=>{
    const int g=15282;
    int[] offsets=[-160,-159,1,161,160,159,-1,-161];
    Check(offsets.Select(off=>Dir(g,g+off)).SequenceEqual(Enumerable.Range(0,8)),"original directions differ");
    Check(Dir(g,g-160+2)==1&&Dir(g,g-160+3)==2,"original nearest-octant rounding differs");
    Check(Dir(g,g+160-2)==5&&Dir(g,g+160-3)==6,"negative original angle rounding differs");
});
Reject("look direction rejects same grid",()=>Dir(15282,15282));
Reject("look direction rejects invalid world grid",()=>Dir(15282,25600));
var validateLook=lobby.GetMethod("ValidateCombatLookFrame",StaticPrivate)!;
var validateActionAP=lobby.GetMethod("ValidateCombatActionAP",StaticPrivate)!;
object LookRoster(long save=5,long rev=7,int x=9)=>Call(parseRoster,$"roster-1 {rev} {save}\n165 1 imp active 80 90 70 {x} 1 0 0 1 0\n166 2 imp active 80 90 70 {x} 1 0 0 2 0\n")!;
object LookFrame(int direction=2,int ap=8,int grid=15282,int height=6,long save=5,long rev=3,long rosterRev=7,int view=1,int sector=9){
    var rows=$"{rev} v2 {save} {rosterRev} {sector} 1 0\nA 165 1 0 0 {grid} 825 955 {direction} 0 1 {height} 0 1 200 41 42 43 44 45\nA 166 2 0 0 15283 825 955 1 0 1 6 0 1 200 41 42 43 44 45\nP {(view==1?165:166)} 80 {ap}\n";
    return Call(parseTactical,rows,Owner(view,view==1?165:166),LookRoster(save,rosterRev,sector),save,true,true,false,false,false,false,false,true,true,true,true,false)!;
}
object LookPlan(bool turnBased=true)=>Activator.CreateInstance(planType,new object?[]{FirstForLook(enabled,"Actors"),FirstForLook(enabled,"Privates"),123u,turnBased,null,null,null,null,null})!;
object FirstForLook(object frame,string prop)=>((System.Collections.IEnumerable)frame.GetType().GetProperty(prop)!.GetValue(frame)!).Cast<object>().First();
object LookReceipt(int target=15283,int ap=8,int profile=165,int grid=15282,int height=6,uint world=123)=>Activator.CreateInstance(combatReceiptType,new object?[]{profile,"combat-look",target,15282,8,6,grid,ap,height,"complete",world})!;
void LookProof(object frame,object receipt,long save=5,long priorRev=2,object? prior=null,object? roster=null,object? plan=null,object? lifecycle=null)=>Call(validateLook,plan??LookPlan(),receipt,frame,prior??LookRoster(4,6),roster??LookRoster(),lifecycle??LookRoster(5,1),save,priorRev);
Pass("combat look native free rotation admitted only with exact owned frame",()=>LookProof(LookFrame(),LookReceipt()));
Pass("combat look native paid rotation and AP match admitted",()=>LookProof(LookFrame(ap:7),LookReceipt(ap:7)));
Reject("combat look rejects no-op unchanged direction",()=>LookProof(LookFrame(direction:1),LookReceipt(target:15123)));
Reject("combat look rejects an unchanged frame for different target",()=>LookProof(LookFrame(direction:1),LookReceipt()));
Reject("combat look rejects wrong direction",()=>LookProof(LookFrame(direction:6),LookReceipt()));
Reject("combat look rejects AP gain",()=>LookProof(LookFrame(ap:9),LookReceipt(ap:9)));
Reject("combat look rejects contradictory frame AP",()=>LookProof(LookFrame(ap:7),LookReceipt(ap:8)));
Reject("combat look rejects moved frame",()=>LookProof(LookFrame(grid:15283),LookReceipt()));
Reject("combat look rejects moved receipt",()=>LookProof(LookFrame(grid:15283),LookReceipt(grid:15283)));
Reject("combat look rejects posture change",()=>LookProof(LookFrame(height:3),LookReceipt(height:3)));
Reject("combat look rejects foreign receipt actor",()=>LookProof(LookFrame(),LookReceipt(profile:166)));
Reject("combat look rejects foreign projection",()=>LookProof(LookFrame(view:2),LookReceipt()));
Reject("combat look rejects stale checkpoint projection",()=>LookProof(LookFrame(save:4),LookReceipt()));
Reject("combat look rejects old projection revision",()=>LookProof(LookFrame(rev:2),LookReceipt()));
Reject("combat look rejects wrong roster revision",()=>LookProof(LookFrame(rosterRev:8),LookReceipt()));
Reject("combat look rejects wrong prior checkpoint",()=>LookProof(LookFrame(),LookReceipt(),prior:LookRoster(3)));
Reject("combat look rejects non-advancing published roster revision",()=>LookProof(LookFrame(),LookReceipt(),prior:LookRoster(4,7)));
Reject("combat look rejects published roster not reconciled to immutable lifecycle",()=>LookProof(LookFrame(),LookReceipt(),lifecycle:LookRoster(5,1,10)));
Reject("combat look rejects wrong immutable lifecycle save or revision",()=>LookProof(LookFrame(),LookReceipt(),lifecycle:LookRoster(4,1)));
Reject("combat look rejects wrong immutable lifecycle revision",()=>LookProof(LookFrame(),LookReceipt(),lifecycle:LookRoster(5,2)));
Reject("combat look rejects sector change",()=>LookProof(LookFrame(sector:10),LookReceipt(),roster:LookRoster(x:10)));
Reject("combat look rejects clock mismatch",()=>LookProof(LookFrame(),LookReceipt(world:124)));
Reject("combat look rejects non-turn plan",()=>LookProof(LookFrame(),LookReceipt(),plan:LookPlan(false)));
foreach(var kind in new[]{"combat-walk","combat-crouch","combat-prone","combat-contact","combat-reload","combat-door-open","combat-container-open","combat-container-pickup"}){
    Reject($"unchanged combat AP still rejected for {kind}",()=>Call(validateActionAP,kind,"complete",true,8,8));
    Pass($"paid original combat action still accepted for {kind}",()=>Call(validateActionAP,kind,"complete",true,8,7));
}
// Opt-in level-aware actor/offer and exact committed original climb proof.
var parseRoof=lobby.GetMethod("ParseTacticalMultiRoof",StaticPrivate)!;
var validateRoof=lobby.GetMethod("ValidateRoofFrame",StaticPrivate)!;
string RoofRows(int level=0,int grid=15282,int offer=15283,int cost=10,int ap=22,int z=0,long save=4,long rev=2,long rosterRev=6,int profile=165,int height=6)=>
    $"{rev} v2 {save} {rosterRev} 9 1 {z}\nA 165 1 0 0 {grid} 825 955 1 0 1 {height} {level} 1 200 41 42 43 44 45\nA 166 2 0 0 15283 825 955 1 0 1 6 0 1 200 41 42 43 44 45\nP {profile} 80 {ap} 0 90 0 5 0 1 0 -1 -1 0 {offer} {cost}\n";
object? ParseRoof(string rows,bool roof=true,int z=0,long save=4,long rev=6)=>Call(parseRoof,rows,Owner(1,165),Call(parseRoster,$"roster-1 {rev} {save}\n165 1 imp active 80 90 70 9 1 {z} 0 1 0\n166 2 imp active 80 90 70 9 1 {z} 0 2 0\n"),save,true,true,false,true,false,false,false,true,true,true,true,false,roof);
var roofBefore=ParseRoof(RoofRows())!;
var roofAfter=ParseRoof(RoofRows(level:1,grid:15283,offer:15282,cost:8,ap:12,save:5,rev:3,rosterRev:7,height:3),save:5,rev:7)!;
Pass("own negotiated roof offer and actual roof actor are projected",()=>{
    var dto=Dto(null,roofAfter);Check(dto.GetProperty("actors")[0].GetProperty("level").GetInt32()==1&&dto.GetProperty("privates")[0].GetProperty("condition").GetProperty("roofGrid").GetInt32()==15282,"roof projection");
    Check(dto.GetProperty("privates").GetArrayLength()==1,"foreign roof offer");
});
Reject("roof level and offer rejected without negotiated proof",()=>ParseRoof(RoofRows(level:1),roof:false));
Reject("roof offer must be adjacent cardinal original tile",()=>ParseRoof(RoofRows(offer:14640)));
Reject("roof offer impossible sentinel pair",()=>ParseRoof(RoofRows(offer:-1,cost:10)));
Reject("foreign private roof offer",()=>ParseRoof(RoofRows(profile:166)));
Reject("roof actor rejected underground",()=>ParseRoof(RoofRows(level:1,z:1),z:1));
Pass("stale roof frame discarded",()=>Check(ParseRoof(RoofRows(),save:5,rev:7)==null,"stale accepted"));
object MakeRoofPlan(object frame,bool combat=true)=>Activator.CreateInstance(planType,new object?[]{FirstForLook(frame,"Actors"),FirstForLook(frame,"Privates"),123u,combat,null,null,null,null,null})!;
object RoofReceipt(int beforeGrid=15282,int afterGrid=15283,int beforeAp=22,int afterAp=12,int profile=165,string outcome="complete",int target=15283,string kind="combat-roof-climb",int beforeHeight=6,int afterHeight=3)=>Activator.CreateInstance(combatReceiptType,new object?[]{profile,kind,target,beforeGrid,beforeAp,beforeHeight,afterGrid,afterAp,afterHeight,outcome,123u})!;
void RoofProof(object frame,object receipt,int level=1,object? before=null,object? prior=null,object? roster=null,object? life=null,long save=5,long prevRev=2)=>Call(validateRoof,before??MakeRoofPlan(roofBefore),receipt,frame,prior??LookRoster(4,6),roster??LookRoster(),life??LookRoster(5,1),save,prevRev,level);
Pass("original climb receipt reconciles owned tile, level and AP",()=>RoofProof(roofAfter,RoofReceipt()));
Reject("roof action rejects unchanged level on claimed arrival",()=>RoofProof(roofAfter,RoofReceipt(),level:0));
Reject("roof action rejects wrong destination",()=>RoofProof(roofAfter,RoofReceipt(afterGrid:15284)));
Reject("roof action rejects wrong AP",()=>RoofProof(roofAfter,RoofReceipt(afterAp:13)));
Reject("roof action rejects foreign owner",()=>RoofProof(roofAfter,RoofReceipt(profile:166)));
Reject("roof action rejects changed immutable lifecycle",()=>RoofProof(roofAfter,RoofReceipt(),life:LookRoster(5,1,10)));
Reject("roof action rejects stale revision",()=>RoofProof(roofAfter,RoofReceipt(),prevRev:3));
var roofDown=ParseRoof(RoofRows(level:0,grid:15282,offer:15283,cost:10,ap:4,save:6,rev:4,rosterRev:8,height:6),save:6,rev:8)!;
Pass("original descent reconciles own actor to ground",()=>RoofProof(roofDown,RoofReceipt(beforeGrid:15283,afterGrid:15282,beforeAp:12,afterAp:4,target:15282,beforeHeight:3,afterHeight:6),level:0,before:MakeRoofPlan(roofAfter),prior:LookRoster(5,7),roster:LookRoster(6,8),life:LookRoster(6,1),save:6,prevRev:3));
const BindingFlags InstancePrivate=BindingFlags.Instance|BindingFlags.NonPublic;
object? Invoke(object o,string method,params object?[] args){try{return lobby.GetMethod(method,InstancePrivate)!.Invoke(o,args);}catch(TargetInvocationException ex) when(ex.InnerException!=null){throw ex.InnerException;}}
object MakeRequest(string rid,int target=865,long generation=4,long epoch=2,int actor=165)=>Activator.CreateInstance(cmdType,new object?[]{epoch,rid,2L,actor,"container-open",target,null,null,null,null,null,null,generation,null,null,null,null})!;
object Get(object o,string prop)=>o.GetType().GetProperty(prop)!.GetValue(o)!;
object First(object arr)=>((System.Collections.IEnumerable)arr).Cast<object>().First();
var dir=Directory.CreateTempSubdirectory("sc13-container-ledger-");
try{
    object NewLobby(){var o=Activator.CreateInstance(lobby,new object?[]{dir.FullName,null,"qa",(Func<bool>)(()=>true)})!;lobby.GetField("combatActionsEnabled",InstancePrivate)!.SetValue(o,true);return o;}
    var instance=NewLobby();
    using var db=new SqliteConnection($"Data Source={Path.Combine(dir.FullName,"coop-lobby.sqlite3")};Foreign Keys=True");db.Open();
    void Sql(string sql){using var c=db.CreateCommand();c.CommandText=sql;c.ExecuteNonQuery();}
    object Scalar(string sql){using var c=db.CreateCommand();c.CommandText=sql;return c.ExecuteScalar()!;}
    Sql("CREATE TABLE session_runtime(campaign_id TEXT PRIMARY KEY REFERENCES campaign(id),epoch INTEGER NOT NULL,generation INTEGER NOT NULL,world INTEGER,hash TEXT NOT NULL,checkpoint BLOB NOT NULL,dirty INTEGER NOT NULL DEFAULT 0); INSERT INTO campaign(id,creator,request_id,name,capacity) VALUES('qa','owner1','campaign','fixture',2); INSERT INTO session_runtime VALUES('qa',2,4,123,'before',X'00',0)");
    Invoke(instance,"CreateCommandLedger",db);Invoke(instance,"CreateCombatActionLedger",db);
    string rid=Guid.NewGuid().ToString("N");var req=MakeRequest(rid);
    var actor=First(Get(enabled,"Actors"));var priv=First(Get(enabled,"Privates"));var box=First(Get(enabled,"Containers"));
    var plan=Activator.CreateInstance(planType,new object?[]{actor,priv,123u,false,null,null,null,box,null})!;
    var p=Activator.CreateInstance(pendingType,new object?[]{"owner1",req,7L,0L,true,null,0,plan,null,null,null})!;
    var cr=Activator.CreateInstance(combatReceiptType,new object?[]{165,"container-open",865,15282,8,6,15282,8,6,"complete",123u})!;
    Pass("actual ledger begins one pending command",()=>Check((bool)Invoke(instance,"BeginCommand","qa","owner1",req,4L,false,false,false)!&&Scalar("SELECT dirty FROM session_runtime").Equals(1L),"not pending"));
    Pass("retry sees pending; other owner no receipt",()=>{Check((string)Get(Invoke(instance,"FindCommand","qa","owner1",req)!,"Result")=="pending","not pending");Check(Invoke(instance,"FindCommand","qa","owner2",req)==null,"receipt leaked");});
    Pass("pending blocks additional request",()=>Check(!(bool)Invoke(instance,"BeginCommand","qa","owner1",MakeRequest(Guid.NewGuid().ToString("N")),4L,false,false,false)!,"accepted second"));
    Pass("durable original-action transaction commits once",()=>{Check((long)Invoke(instance,"FinishCommand","qa",p,4L,"applied",123u,new byte[]{1,2,3},null,null,null,cr,null,null,null)! == 5L,"generation");Check(Scalar("SELECT count(*) FROM coop_combat_action").Equals(1L)&&Scalar("SELECT world FROM session_runtime").Equals(123L)&&Scalar("SELECT dirty FROM session_runtime").Equals(0L),"transaction result");});
    Pass("reopen ledger and retry returns same committed receipt",()=>{var reopened=NewLobby();var reply=Invoke(reopened,"FindCommand","qa","owner1",req)!;Check((long)Get(reply,"Generation")==5L&&(string)Get(reply,"Result")=="applied"&&(string)Get(reply,"Outcome")=="complete","not same commit");Check(Scalar("SELECT count(*) FROM coop_combat_action").Equals(1L),"duplicate receipt");});
    Pass("same request ID with changed target or epoch conflicts",()=>{foreach(var changed in new[]{MakeRequest(rid,866),MakeRequest(rid,epoch:3)})Check((string)Get(Invoke(instance,"FindCommand","qa","owner1",changed)!,"Result")=="conflict","not conflict");});
    Pass("stale generation cannot begin a new command",()=>Check(!(bool)Invoke(instance,"BeginCommand","qa","owner1",MakeRequest(Guid.NewGuid().ToString("N")),4L,false,false,false)!,"stale accepted"));
    // Exercise actual production Submit admission against an isolated
    // synthetic paused worker state. No background loop is launched and
    // there is no native process, so this tests host guards, not combat AI.
    var workerType=lobby.GetNestedType("SessionWorker",BindingFlags.NonPublic)!;
    var worker=System.Runtime.CompilerServices.RuntimeHelpers.GetUninitializedObject(workerType);
    void Set(string n,object? v)=>workerType.GetField(n,InstancePrivate)!.SetValue(worker,v);
    object Create(string name,params object?[] values)=>Activator.CreateInstance(lobby.GetNestedType(name,BindingFlags.NonPublic)!,values)!;
    Array ArrayOf(string name,params object[] items){var t=lobby.GetNestedType(name,BindingFlags.NonPublic)!;var a=Array.CreateInstance(t,items.Length);for(int i=0;i<items.Length;i++)a.SetValue(items[i],i);return a;}
    Set("owner",instance);Set("id","qa");Set("gate",new object());Set("epoch",2L);Set("generation",5L);Set("lastSave",4L);
    Set("clock",System.Diagnostics.Stopwatch.StartNew());Set("combatActionsTracking",true);Set("containerActionTracking",true);
    Set("profiles",ArrayOf("ProfileAssignment",Create("ProfileAssignment",1,"owner1",165),Create("ProfileAssignment",2,"owner2",166)));
    var present=(System.Collections.IDictionary)Activator.CreateInstance(workerType.GetField("present",InstancePrivate)!.FieldType)!;
    var presenceType=workerType.GetNestedType("Presence",BindingFlags.NonPublic)!;
    present.Add("owner1",Activator.CreateInstance(presenceType,new object[]{"qa-1",0L})!);present.Add("owner2",Activator.CreateInstance(presenceType,new object[]{"qa-2",0L})!);Set("present",present);
    Set("currentRoster",Roster());Set("state",Create("NativeState","paused",0L,123u,4L,true,0,0,2,0));
    Set("currentRound",Create("RoundView",123u,4L,0,false,1,Create("RoundState",1UL,1u,1u,0,ArrayOf("RoundTurn",Create("RoundTurn",1,1,80,1,1UL),Create("RoundTurn",1,2,60,1,2UL)))));
    Set("currentEncounter",Create("EncounterFrame",123u,4L,Create("EncounterSector",1,9,1,0),ArrayOf("EncounterWaiting"),"tactical",0,0,0,false));
    var views=(System.Collections.IDictionary)Activator.CreateInstance(workerType.GetField("tacticalViews",InstancePrivate)!.FieldType)!;
    object CombatView(int ap=8)=>Call(parseTactical,$"2 v2 4 7 9 1 0\n"+A+$"P 165 80 {ap} 0 90 0 4 0 1 0 -1 -1 0\nB 865 0\nB 866 1\nR 2\n",Owner(1,165),Roster(),4L,true,true,false,true,false,false,false,true,true,true,true,false)!;
    views.Add("owner1",CombatView());Set("tacticalViews",views);
    string Submit(string account="owner1",int actor=165,int grid=865,long epoch=2,long generation=5,long revision=2,uint round=1){
        var request=Activator.CreateInstance(cmdType,new object?[]{epoch,Guid.NewGuid().ToString("N"),revision,actor,"combat-container-open",grid,null,null,null,1u,round,0u,generation,false,null,null,null})!;
        try{return (string)Get(workerType.GetMethod("Submit")!.Invoke(worker,new[]{(object)account,request})!,"Result");}catch(TargetInvocationException ex) when(ex.InnerException!=null){throw ex.InnerException;}
    }
    Pass("actual Submit rejects wrong turn before dispatch",()=>Check(Submit(account:"owner2",actor:166)=="forbidden","wrong turn accepted"));
    Pass("actual Submit rejects stale epoch",()=>Check(Submit(epoch:1)=="stale-epoch","old epoch accepted"));
    Pass("actual Submit rejects stale round and generation",()=>Check(Submit(round:2)=="stale-view"&&Submit(generation:4)=="stale-view","stale turn accepted"));
    Pass("actual Submit rejects stale projection",()=>Check(Submit(revision:1)=="stale-view","old projection accepted"));
    Pass("actual Submit rejects control of other owner's merc",()=>Check(Submit(actor:166)=="forbidden","foreign actor accepted"));
    Pass("actual Submit rejects hidden or already-open container",()=>Check(Submit(grid:867)=="forbidden"&&Submit(grid:866)=="unavailable","unobserved/replay accepted"));
    views["owner1"]=CombatView(2);
    Pass("actual Submit rejects insufficient combat AP",()=>Check(Submit()=="unavailable","low AP accepted"));
    views["owner1"]=CombatView();
    string LookSubmit(string account="owner1",int actor=165,int grid=15283,long epoch=2,long generation=5,long revision=2){
        var request=Activator.CreateInstance(cmdType,new object?[]{epoch,Guid.NewGuid().ToString("N"),revision,actor,"look",grid,null,null,null,null,null,null,generation,null,null,null,null})!;
        try{return (string)Get(workerType.GetMethod("Submit")!.Invoke(worker,new[]{(object)account,request})!,"Result");}catch(TargetInvocationException ex) when(ex.InnerException!=null){throw ex.InnerException;}
    }
    string CombatLookSubmit(string account="owner1",int actor=165,int grid=15123,long epoch=2,long generation=5,long revision=2,uint round=1){
        var request=Activator.CreateInstance(cmdType,new object?[]{epoch,Guid.NewGuid().ToString("N"),revision,actor,"combat-look",grid,null,null,null,1u,round,0u,generation,false,null,null,null})!;
        try{return (string)Get(workerType.GetMethod("Submit")!.Invoke(worker,new[]{(object)account,request})!,"Result");}catch(TargetInvocationException ex) when(ex.InnerException!=null){throw ex.InnerException;}
    }
    Pass("combat look rejects same original direction and same grid without ledger or worker",()=>{
        var before=Scalar("SELECT count(*) FROM session_command");
        Check(CombatLookSubmit()=="unavailable"&&CombatLookSubmit(grid:15282)=="unavailable","look no-op admitted");
        Check(Scalar("SELECT count(*) FROM session_command").Equals(before)&&Scalar("SELECT dirty FROM session_runtime").Equals(0L)&&workerType.GetField("pendingCommand",InstancePrivate)!.GetValue(worker)==null,"no-op created pending command");
    });
    Pass("combat look rejects wrong owner and turn",()=>Check(CombatLookSubmit(account:"owner2",actor:166)=="forbidden"&&CombatLookSubmit(actor:166)=="forbidden","foreign look accepted"));
    Pass("combat look rejects stale epoch, generation, round and frame",()=>Check(CombatLookSubmit(epoch:1)=="stale-epoch"&&CombatLookSubmit(generation:4)=="stale-view"&&CombatLookSubmit(round:2)=="stale-view"&&CombatLookSubmit(revision:1)=="stale-view","stale look accepted"));
    Pass("peaceful look is refused during actual combat",()=>Check(LookSubmit()=="stale-view","peaceful look admitted in combat"));
    string RoofSubmit(string account="owner1",int actor=165,int target=15283,long e=2,long g=5,long rev=2,uint round=1,bool interrupt=false){
        var req=Activator.CreateInstance(cmdType,new object?[]{e,Guid.NewGuid().ToString("N"),rev,actor,"combat-roof-climb",target,null,null,null,1u,round,0u,g,interrupt,null,null,null})!;
        try{return (string)Get(workerType.GetMethod("Submit")!.Invoke(worker,new[]{(object)account,req})!,"Result");}catch(TargetInvocationException ex) when(ex.InnerException!=null){throw ex.InnerException;}
    }
    object RoofSubmitView(int apl=22,int offer=15283,int cost=10,int level=0)=>ParseRoof(RoofRows(level:level,offer:offer,cost:cost,ap:apl,rosterRev:7),rev:7)!;
    var oldView=views["owner1"];
    views["owner1"]=RoofSubmitView();
    Pass("roof command disabled by default even if an offer appears",()=>Check(RoofSubmit()=="invalid","flag off command allowed"));
    Set("roofTracking",true);
    Pass("roof command rejects wrong owner and turn",()=>Check(RoofSubmit(account:"owner2",actor:166)=="forbidden"&&RoofSubmit(actor:166)=="forbidden","foreign roof command accepted"));
    Pass("roof command rejects stale epoch, view, generation and round",()=>Check(RoofSubmit(e:1)=="stale-epoch"&&RoofSubmit(rev:1)=="stale-view"&&RoofSubmit(g:4)=="stale-view"&&RoofSubmit(round:2)=="stale-view","stale roof command accepted"));
    Pass("roof command rejects tile other than projected original offer",()=>Check(RoofSubmit(target:15282)=="unavailable"&&RoofSubmit(target:15284)=="unavailable","arbitrary roof tile accepted"));
    views["owner1"]=RoofSubmitView(apl:3);
    Pass("roof command rejects insufficient original AP",()=>Check(RoofSubmit()=="unavailable","unaffordable roof command"));
    views["owner1"]=RoofSubmitView(offer:-1,cost:0);
    Pass("roof command rejects missing original adjacency offer",()=>Check(RoofSubmit()=="unavailable","missing offer accepted"));
    views["owner1"]=RoofSubmitView(level:1);
    Pass("roof actor cannot use the existing ground-only container command",()=>Check(Submit()=="unavailable","roof bypassed ground-only container"));
    var roofAction=lobby.GetMethod("AllowedRoofActorAction",StaticPrivate)!;
    Pass("roof actor scope leaves unsupported original ground interactions closed",()=>{
        foreach(var kind in new[]{"combat-aid","battle-aid","combat-aid-cancel","combat-door-open","combat-door-close","combat-container-open","combat-container-pickup","combat-retreat","battle-retreat","npc-talk","pickup","drop","look"})Check(!(bool)Call(roofAction,kind)!,"roof action enabled: "+kind);
        foreach(var kind in new[]{"combat-contact","combat-roof-climb","roof-climb","combat-walk","combat-look"})Check((bool)Call(roofAction,kind)!,"roof scope missing: "+kind);
    });
    views["owner1"]=oldView;Set("roofTracking",false);
    var savedRound=workerType.GetField("currentRound",InstancePrivate)!.GetValue(worker);
    var savedEncounter=workerType.GetField("currentEncounter",InstancePrivate)!.GetValue(worker);
    Set("currentRound",null);Set("currentEncounter",null);
    Pass("peaceful look rejects stale epoch, generation and projection",()=>Check(LookSubmit(epoch:1)=="stale-epoch"&&LookSubmit(generation:4)=="stale-view"&&LookSubmit(revision:1)=="stale-view","stale peaceful look accepted"));
    Pass("peaceful look rejects foreign actor",()=>Check(LookSubmit(actor:166)=="forbidden","foreign look accepted"));
    Pass("peaceful look rejects same grid and nonadjacent target",()=>Check(LookSubmit(grid:15282)=="unavailable"&&LookSubmit(grid:15290)=="unavailable","invalid direction accepted"));
    Set("combatActionsTracking",false);Pass("peaceful look feature remains disabled with actions proof off",()=>Check(LookSubmit()=="invalid","disabled look accepted"));Set("combatActionsTracking",true);
    Set("currentRound",savedRound);Set("currentEncounter",savedEncounter);
    Pass("actual Submit admits only current owner's valid action to pending",()=>Check(Submit()=="pending"&&Scalar("SELECT dirty FROM session_runtime").Equals(1L)&&Scalar("SELECT count(*) FROM coop_combat_action").Equals(1L),"invalid pending/early receipt"));

}finally{SqliteConnection.ClearAllPools();dir.Delete(true);}
Console.WriteLine($"{passed}/{passed} production container contract checks passed.");
