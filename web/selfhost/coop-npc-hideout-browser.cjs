const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,data,artifacts]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const contexts=[];for(const username of ['owner','Alice']){const ctx=await browser.newContext({viewport:{width:1080,height:840}});contexts.push(ctx);assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);}
  const [owner,alice]=contexts;
  await alice.addInitScript(()=>{const add=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,callback,...opts){if(type!=='message'||typeof callback!=='function')return add.call(this,type,callback,...opts);return add.call(this,type,function(e){const d=JSON.parse(e.data);window.qaState=d;if(d.roster)window.qaRoster=d.roster;if(d.alliedLocations)window.qaAllies=d.alliedLocations;return callback.call(this,e);},...opts);};});
  const b=await alice.newPage();await b.goto(base+'/coop');await b.locator('article').filter({has:b.getByRole('heading',{name:'Tactical projection QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();await b.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});
  const a=await owner.newPage();a.on('pageerror',e=>console.error('owner error',e.message));await a.goto(base+'/coop/replica/'+cid);
  await a.locator('#replica-folder').waitFor({timeout:30000});await a.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await a.locator('#replica-folder').setInputFiles(data,{timeout:120000});await a.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await a.locator('#replica-start').click();await a.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});
  const get=()=>a.evaluate(()=>window.coopReplica.get()),other=()=>b.evaluate(()=>window.qaState),otherRoster=()=>b.evaluate(()=>window.qaRoster);
  const init=await get();assert(init.lastDraw,init.error||JSON.stringify(init));assert.deepEqual(init.localSector,[10,1,0]);assert.equal(await a.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);
  await a.getByText(/Ligados: 2\/2/).waitFor();await b.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();await b.waitForFunction(()=>window.qaRoster?.length===2);await a.locator('#replica-actor').selectOption('51');
  const initial=await get(),world=initial.world,beforeB=await otherRoster();assert.equal((await other()).sectorView,null);assert(initial.npcStoryEnabled&&initial.state.sector[0]===10);
  const label=t=>Buffer.from(t.name,'hex').toString('utf8');const visible=s=>(s.state?.actors??[]).filter(t=>t.team===4&&t.owner===0).map(t=>({id:t.id,grid:t.grid,name:label(t)}));const own=s=>s.state?.actors.find(t=>t.id===51);
  const observation=()=>get().then(s=>({sector:s.localSector,actor:own(s)?.grid,contacts:visible(s)}));
  console.log('Initial original visible A10',JSON.stringify(await observation()));
  const logs=[];let moves=0,talks=0,waits=0,liveWalks=0,foundNamed=false;const tried=new Set();
  async function checkB(){const s=await other();assert.equal(s.npc,null);assert.equal(s.sectorView,null);assert.deepEqual(await otherRoster(),beforeB);}
  async function awaitCommand({allowReject=false,dialogue=false,start}={}){const until=Date.now()+140000;let revision=-1,readyChoices=0,live=false;while(Date.now()<until){const s=await get();await checkB();if(s.commandBusy&&s.generation===start.generation){const aa=own(s),bb=own(start);if(aa&&bb&&(aa.x!==bb.x||aa.y!==bb.y))live=true;}
   if(s.npcView?.active&&s.npcView.revision!==revision){const n=s.npcView;logs.push({target:n.target,ready:n.ready,talking:n.talking,subtitle:n.subtitle??''});console.log('Original dialogue state',n.target,n.ready,n.talking,(n.subtitle??'').slice(0,120));const action=n.talking?'8':n.ready?(readyChoices++===0?'1':'7'):null;if(action){const btn=a.locator(`[data-npc-choice="${action}"]`);if(await btn.isEnabled()){revision=n.revision;await btn.click();}}}
   if(s.lastCommand){if(live)liveWalks++;if(allowReject&&['rejected','unavailable','stale-view'].includes(s.lastCommand.result))return s;assert.equal(s.lastCommand.result,'applied',JSON.stringify(s.lastCommand));await a.waitForFunction(g=>window.coopReplica.get().generation===g&&window.coopReplica.get().state,s.lastCommand.generation,{timeout:30000});return await get();}await new Promise(r=>setTimeout(r,150));}throw Error('original command not completed');}
  async function walk(g){const start=await get();if(g<0||g>=25600||start.state.actors.some(t=>t.grid===g)||tried.has(g))return false;tried.add(g);await a.locator('#replica-grid').fill(String(g));await a.locator('#replica-walk').click();const end=await awaitCommand({allowReject:true,start});if(end.lastCommand.result!=='applied')return false;moves++;console.log('Original A10 walk',g,JSON.stringify(visible(end)));return true;}
  const targets=['Fatima','Dimitri','Miguel','Carlos','Ira','Pacos'];const target=s=>targets.map(name=>visible(s).find(t=>t.name===name)).find(Boolean);
  const center=own(initial).grid;let candidate=target(initial);
  // Explore legal locations relative to the actual visible arrival point,
  // not concealed NPC positions. Stop as soon as a named rebel is visible.
  for(const d of [4,8,12,16,20,24,32,40]){if(candidate)break;for(const [dx,dy] of [[d,-d],[d,0],[0,-d],[d,d],[-d,-d],[-d,0],[0,d],[-d,d]]){const x=center%160+dx,y=Math.floor(center/160)+dy;if(x<1||x>=159||y<1||y>=159)continue;await walk(y*160+x);candidate=target(await get());if(candidate)break;}}
  assert(candidate,'no named original rebel found by visible exploration');foundNamed=true;console.log('Named original contact',candidate.name,candidate.grid);
  // When the guide has just started the next scripted movement, let the
  // original NPC complete it in the authenticated actor's story scope.
  if(process.env.SOURCREAM_COOP_M2_NPC_GUIDED_WAIT_FIRST==='1')for(let i=0;i<4;i++){
    const start=await get();if(start.localSector[2]===1)break;await a.locator('#replica-idle-wait').click();const after=await awaitCommand({allowReject:true,dialogue:true,start});if(after.lastCommand.result==='applied')waits++;console.log('Original guided opening wait',after.lastCommand.result,JSON.stringify(after.localSector),JSON.stringify(visible(after)));if(after.localSector[2]===1)break;
  }
  const used=new Set();for(let attempt=0;attempt<20;attempt++){
   const start=await get();if(start.localSector[2]===1)break;candidate=target(start);if(!candidate)break;const startGrid=candidate.grid;
   const actor=own(start),neighbors=[candidate.grid-1,candidate.grid+1,candidate.grid-160,candidate.grid+160,candidate.grid-161,candidate.grid-159,candidate.grid+159,candidate.grid+161];
   if(!neighbors.includes(actor.grid)||used.has(actor.grid)){let success=false;const dist=g=>Math.abs(g%160-actor.grid%160)+Math.abs(Math.floor(g/160)-Math.floor(actor.grid/160));for(const g of neighbors.filter(g=>g>=0&&g<25600&&!used.has(g)&&!start.state.actors.some(t=>t.grid===g)).sort((x,y)=>dist(x)-dist(y)))if(await walk(g)){success=true;break;}if(!success)break;}
   const current=await get();candidate=target(current);if(!candidate)continue;
   // Follow the moving original script without repeatedly clicking Talk on a
   // contact that has already moved. Waiting retains the issuing owner's
   // original script scope while the NPC executes its own next action.
   if(candidate.grid!==startGrid){await a.locator('#replica-idle-wait').click();const after=await awaitCommand({allowReject:true,dialogue:true,start:current});if(after.lastCommand.result==='applied')waits++;console.log('Original guided wait',candidate.name,after.lastCommand.result,JSON.stringify(after.localSector));if(after.localSector[2]===1)break;continue;}
   used.add(own(current).grid);await a.locator('#replica-npc').selectOption(String(candidate.id));await a.locator('#replica-npc-talk').click();const after=await awaitCommand({allowReject:true,dialogue:true,start:current});console.log('Original rebel talk',candidate.name,after.lastCommand.result,JSON.stringify(after.localSector));if(after.lastCommand.result==='applied'){talks++;if(after.localSector[2]===1)break;if(talks>=3)break;}
  }
  const final=await get();await checkB();assert(foundNamed,'named NPC not found');assert.equal(final.world,world);assert(moves>0||talks>0||waits>0);fs.writeFileSync(artifacts+'/npc-follow-final.json',JSON.stringify({hideout:true,generation:final.generation,world,waits,moves,talks,liveWalks,sector:final.localSector,contacts:visible(final),dialogue:logs.map(({target,ready,talking})=>({target,ready,talking})),ownerActor:own(final)?.grid}));console.log('PASS actual original visible A10 NPC progression; underground:',final.localSector[2]===1,'dialogues:',talks);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
