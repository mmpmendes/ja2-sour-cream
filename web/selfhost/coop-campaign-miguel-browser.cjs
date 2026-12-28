const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifacts,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest),cid=manifest.cid;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const contexts=[];for(const username of ['owner','Alice']){const ctx=await browser.newContext({viewport:{width:1080,height:840}});contexts.push(ctx);assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);}
  const [owner,alice]=contexts;
  await owner.addInitScript(()=>{const add=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,callback,...opts){if(type!=='message'||typeof callback!=='function')return add.call(this,type,callback,...opts);return add.call(this,type,function(e){const d=JSON.parse(e.data);window.qaState=d;if(d.roster)window.qaRoster=d.roster;if(d.alliedLocations)window.qaAllies=d.alliedLocations;if(d.questHistory)window.qaQuest=d.questHistory;return callback.call(this,e);},...opts);};});
  const b=await owner.newPage();await b.goto(base+'/coop');await b.locator('article').filter({has:b.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();await b.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});
  const a=await alice.newPage();a.on('pageerror',e=>console.error('owner error',e.message));await a.goto(base+'/coop/replica/'+cid);
  await a.locator('#replica-folder').waitFor({timeout:30000});await a.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await a.locator('#replica-folder').setInputFiles(data,{timeout:120000});await a.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await a.locator('#replica-start').click();await a.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});
  const get=()=>a.evaluate(()=>window.coopReplica.get()),other=()=>b.evaluate(()=>window.qaState),otherRoster=()=>b.evaluate(()=>window.qaRoster);
  const guideA9=process.env.SOURCREAM_COOP_INTEGRATED_GUIDE_A9_CASE==='1';const init=await get();assert(init.lastDraw,init.error||JSON.stringify(init));assert.deepEqual(init.localSector,[10,1,1]);assert.equal(await a.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);
  await a.getByText(/Ligados: 2\/2/).waitFor();await b.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();await b.waitForFunction(()=>window.qaRoster?.length===2);await a.locator('#replica-actor').selectOption('1');
  const initial=await get(),world=initial.world,beforeB=await otherRoster();assert.equal(initial.generation,manifest.generation);assert.equal(world,manifest.world);assert.equal(initial.view,2);assert(beforeB.some(m=>m.profile===0&&m.between));assert.equal((await other()).sectorView,null);assert(initial.npcStoryEnabled&&initial.state.sector[0]===10&&initial.state.sector[2]===1);
  const label=t=>Buffer.from(t.name,'hex').toString('utf8');const visible=s=>(s.state?.actors??[]).filter(t=>t.team===4&&t.owner===0).map(t=>({id:t.id,grid:t.grid,name:label(t)}));const own=s=>s.state?.actors.find(t=>t.id===1&&t.owner===2);
  const observation=()=>get().then(s=>({sector:s.localSector,actor:own(s)?.grid,contacts:visible(s)}));
  console.log('Initial original visible A10',JSON.stringify(await observation()));
  const logs=[];let moves=0,talks=0,waits=0,liveWalks=0,foundNamed=false;const tried=new Set();
  async function checkB(){const s=await other();assert.equal(s.npc,null);assert.equal(s.sectorView,null);assert.deepEqual(await otherRoster(),beforeB);}
  async function awaitCommand({allowReject=false,dialogue=false,start,choices=['1','2','7']}={}){const until=Date.now()+140000;let revision=-1,loggedRevision=-1,readyChoices=0,live=false;while(Date.now()<until){const s=await get();await checkB();if(s.commandBusy&&s.generation===start.generation){const aa=own(s),bb=own(start);if(aa&&bb&&(aa.x!==bb.x||aa.y!==bb.y))live=true;}
   if(s.npcView?.active&&s.npcView.revision!==revision){const n=s.npcView;if(n.revision!==loggedRevision){loggedRevision=n.revision;logs.push({target:n.target,ready:n.ready,talking:n.talking});console.log('Original dialogue state',n.target,n.ready,n.talking);}const action=n.talking?'8':n.ready?(choices[readyChoices]??'7'):null;if(action){const btn=a.locator(`[data-npc-choice="${action}"]`);if(await btn.isEnabled()){revision=n.revision;if(action!=='8')readyChoices++;await btn.click();}}}
   if(s.lastCommand){if(live)liveWalks++;if(allowReject&&['rejected','unavailable','stale-view'].includes(s.lastCommand.result))return s;assert.equal(s.lastCommand.result,'applied',JSON.stringify(s.lastCommand));await a.waitForFunction(g=>window.coopReplica.get().generation===g&&window.coopReplica.get().state,s.lastCommand.generation,{timeout:30000});return await get();}await new Promise(r=>setTimeout(r,150));}throw Error('original command not completed');}
  async function walk(g){const start=await get();if(g<0||g>=25600||start.state.actors.some(t=>t.grid===g)||tried.has(g))return false;tried.add(g);console.log('Original A10 requested walk',g,'from',own(start)?.grid);await a.locator('#replica-grid').fill(String(g));await a.locator('#replica-walk').click();const end=await awaitCommand({allowReject:true,start});if(end.lastCommand.result!=='applied')return false;moves++;console.log('Original A10 walk',g,JSON.stringify(visible(end)));return true;}
  const talked=new Set(),failedTalk=new Set();let sawMiguel=false,questDone=false,miguelTalks=0;const actions=[];
  const departureCase=process.env.SOURCREAM_COOP_INTEGRATED_HIDEOUT_DEPARTURE_CASE==='1';const rpcCase=process.env.SOURCREAM_COOP_INTEGRATED_RPC_CASE==='1';
  const sharedQuest=()=>b.evaluate(()=>window.qaQuest?.entries??[]);
  const completed=async()=>{const entries=await sharedQuest();return entries.some(e=>e.completed&&/Letter delivered, joined up with Rebels/i.test(e.text));};
  const distance=(x,y)=>Math.abs(x%160-y%160)+Math.abs(Math.floor(x/160)-Math.floor(y/160));
  for(let n=0;n<(departureCase?32:18);n++){
   const start=await get();if(start.localSector[2]!==1||!own(start))break;
   const actor=own(start),contacts=visible(start);
   if(departureCase){
    const offered=start.exitOffers.find(e=>e.actor===1);
    if(offered){await a.locator('#replica-exit-grid-options').selectOption(String(offered.grid));await a.locator('#replica-exit-grid').click();const after=await awaitCommand({allowReject:true,start});actions.push({exit:offered.grid,result:after.lastCommand.result,generation:after.generation});if(after.lastCommand.result==='applied'&&after.localSector[2]===0)break;}
   }
   const miguel=contacts.find(t=>t.name==='Miguel');if(miguel)sawMiguel=true;
   const fatima=contacts.find(t=>t.name==='Fatima'&&!talked.has('Fatima'));const target=rpcCase?contacts.find(t=>t.name==='Ira'&&!talked.has('Ira')):departureCase?['Ira','Dimitri','Carlos','Fatima','Miguel'].map(name=>contacts.find(t=>t.name===name&&!talked.has(name))).find(Boolean):(miguelTalks>=2&&fatima?fatima:miguel)??['Carlos','Dimitri','Ira','Fatima'].map(name=>contacts.find(t=>t.name===name&&!talked.has(name))).find(Boolean);
   if(target){
    console.log('Original hideout visible contact',target.name,target.grid,actor.grid);
    const talkKey=target.id+':'+actor.grid;
    if(distance(actor.grid,target.grid)===1&&!failedTalk.has(talkKey)){
     await a.locator('#replica-npc').selectOption(String(target.id));await a.locator('#replica-npc-talk').click();
     const after=await awaitCommand({allowReject:true,dialogue:true,start,choices:rpcCase?['5','1','5','7']:target.name==='Miguel'?['2','1','7']:['1','7']});
     console.log('Original hideout dialogue result',target.name,after.lastCommand.result,after.generation);actions.push({npc:target.name,result:after.lastCommand.result,id:after.lastCommand.requestId,generation:after.generation});
     if(after.lastCommand.result==='applied'){talks++;talked.add(target.name);if(rpcCase&&after.state?.privates?.some(p=>p.profile===59))break;if(target.name==='Miguel'){miguelTalks++;await b.waitForTimeout(500);questDone=await completed();if(questDone&&!departureCase)break;}}
     else failedTalk.add(talkKey);
     if(talks>=6&&!departureCase)break;continue;
    }
    let approached=false;for(const g of [target.grid-1,target.grid+1,target.grid-160,target.grid+160].filter(g=>g>=0&&g<25600&&!tried.has(g)&&!failedTalk.has(target.id+':'+g)&&!start.state.actors.some(t=>t.grid===g)).sort((x,y)=>distance(actor.grid,x)-distance(actor.grid,y))){if(await walk(g)){approached=true;break;}}
    if(approached)continue;
    talked.add(target.name);
   }
   // Explore only ordinary reachable map squares near the player's own
   // visible interior position. Never query concealed NPC positions.
   let moved=false;const dirs=[[0,-1],[-1,0],[1,0],[0,1],[-1,-1],[1,-1]];const rotate=n%dirs.length;
   for(const length of [4,2,1]){for(const [dx,dy] of [...dirs.slice(rotate),...dirs.slice(0,rotate)]){const x=actor.grid%160+dx*length,y=Math.floor(actor.grid/160)+dy*length;if(x<1||x>=159||y<1||y>=159)continue;if(await walk(y*160+x)){moved=true;break;}}if(moved)break;}
   if(!moved)break;
  }
  const final=await get();await checkB();questDone=questDone||await completed();assert.equal(final.world,world);const departed=departureCase&&final.localSector[2]===0;const rpcRecruited=rpcCase&&final.state?.privates?.some(p=>p.profile===59);if(rpcCase)assert(rpcRecruited,'original Ira did not join the authorized player');
  const quests=await sharedQuest();fs.writeFileSync(artifacts+'/integrated-resume-final.json',JSON.stringify({hideout:false,miguelCase:true,departureCase,departed,rpcCase,rpcRecruited,questDone,sawMiguel,generation:final.generation,epoch:final.epoch,world,moves,talks,actions,quests,sector:final.localSector,contacts:visible(final),states:[{view:1,roster:beforeB},final]}));
  console.log(rpcRecruited?'PASS original Ira recruited by authorized owner':departed?'PASS original hideout departure':departureCase?'Original hideout departure still pending':questDone?'PASS original Miguel quest completed':'Original hideout exploration/dialogue preserved',JSON.stringify({generation:final.generation,sawMiguel,questDone,moves,talks}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
