const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifacts,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest),cid=manifest.cid;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const contexts=[];for(const username of ['owner','Alice']){const ctx=await browser.newContext({viewport:{width:1080,height:840}});contexts.push(ctx);assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);}
  const [owner,alice]=contexts;
  await owner.addInitScript(()=>{const add=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,callback,...opts){if(type!=='message'||typeof callback!=='function')return add.call(this,type,callback,...opts);return add.call(this,type,function(e){const d=JSON.parse(e.data);window.qaState=d;if(d.roster)window.qaRoster=d.roster;if(d.alliedLocations)window.qaAllies=d.alliedLocations;return callback.call(this,e);},...opts);};});
  const b=await owner.newPage();await b.goto(base+'/coop');await b.locator('article').filter({has:b.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();await b.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});
  const a=await alice.newPage();a.on('pageerror',e=>console.error('owner error',e.message));await a.goto(base+'/coop/replica/'+cid);
  await a.locator('#replica-folder').waitFor({timeout:30000});await a.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await a.locator('#replica-folder').setInputFiles(data,{timeout:120000});await a.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await a.locator('#replica-start').click();await a.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});
  const get=()=>a.evaluate(()=>window.coopReplica.get()),other=()=>b.evaluate(()=>window.qaState),otherRoster=()=>b.evaluate(()=>window.qaRoster);
  const guideA9=process.env.SOURCREAM_COOP_INTEGRATED_GUIDE_A9_CASE==='1';const init=await get();assert(init.lastDraw,init.error||JSON.stringify(init));assert.deepEqual(init.localSector,[guideA9?9:10,1,0]);assert.equal(await a.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);
  await a.getByText(/Ligados: 2\/2/).waitFor();await b.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();await b.waitForFunction(()=>window.qaRoster?.length===2);await a.locator('#replica-actor').selectOption('1');
  const initial=await get(),world=initial.world,beforeB=await otherRoster();assert.equal(initial.generation,manifest.generation);assert.equal(world,manifest.world);assert.equal(initial.view,2);assert(beforeB.some(m=>m.profile===0&&m.between));assert.equal((await other()).sectorView,null);assert(initial.npcStoryEnabled&&initial.state.sector[0]===(guideA9?9:10));
  const label=t=>Buffer.from(t.name,'hex').toString('utf8');const visible=s=>(s.state?.actors??[]).filter(t=>t.team===4&&t.owner===0).map(t=>({id:t.id,grid:t.grid,name:label(t)}));const own=s=>s.state?.actors.find(t=>t.id===1&&t.owner===2);
  const observation=()=>get().then(s=>({sector:s.localSector,actor:own(s)?.grid,contacts:visible(s)}));
  console.log('Initial original visible A10',JSON.stringify(await observation()));
  const logs=[];let moves=0,talks=0,waits=0,liveWalks=0,foundNamed=false;const tried=new Set();
  async function checkB(){const s=await other();assert.equal(s.npc,null);assert.equal(s.sectorView,null);assert.deepEqual(await otherRoster(),beforeB);}
  async function awaitCommand({allowReject=false,dialogue=false,start}={}){const until=Date.now()+140000;let revision=-1,readyChoices=0,live=false;while(Date.now()<until){const s=await get();await checkB();if(s.commandBusy&&s.generation===start.generation){const aa=own(s),bb=own(start);if(aa&&bb&&(aa.x!==bb.x||aa.y!==bb.y))live=true;}
   if(s.npcView?.active&&s.npcView.revision!==revision){const n=s.npcView;logs.push({target:n.target,ready:n.ready,talking:n.talking,subtitle:n.subtitle??''});console.log('Original dialogue state',n.target,n.ready,n.talking,(n.subtitle??'').slice(0,120));const action=n.talking?'8':n.ready?(readyChoices===0?'1':'7'):null;if(action){const btn=a.locator(`[data-npc-choice="${action}"]`);if(await btn.isEnabled()){revision=n.revision;if(action!=='8')readyChoices++;await btn.click();}}}
   if(s.lastCommand){if(live)liveWalks++;if(allowReject&&['rejected','unavailable','stale-view'].includes(s.lastCommand.result))return s;assert.equal(s.lastCommand.result,'applied',JSON.stringify(s.lastCommand));await a.waitForFunction(g=>window.coopReplica.get().generation===g&&window.coopReplica.get().state,s.lastCommand.generation,{timeout:30000});return await get();}await new Promise(r=>setTimeout(r,150));}throw Error('original command not completed');}
  async function walk(g){const start=await get();if(g<0||g>=25600||start.state.actors.some(t=>t.grid===g)||tried.has(g))return false;tried.add(g);console.log('Original A10 requested walk',g,'from',own(start)?.grid);await a.locator('#replica-grid').fill(String(g));await a.locator('#replica-walk').click();const end=await awaitCommand({allowReject:true,start});if(end.lastCommand.result!=='applied')return false;moves++;console.log('Original A10 walk',g,JSON.stringify(visible(end)));return true;}
  if(guideA9){
   // Return to the last location this player saw when giving Fatima the
   // letter. This is the player's own earlier authorized view, not a
   // query for an NPC's current hidden position.
   const memory=JSON.parse(fs.readFileSync(process.env.SOURCREAM_COOP_INTEGRATED_GUIDE_MEMORY,'utf8')).states.find(s=>s.view===2);
   const priorActor=memory.state.actors.find(x=>x.owner===2&&x.id===1),priorGuide=visible(memory).find(t=>t.name==='Fatima');assert(priorActor&&priorGuide);
   const guide=s=>visible(s).find(t=>t.name==='Fatima');let seen=!!guide(initial),lastVisible=guide(initial),initialVisible=!!lastVisible;
   if(!seen)await walk(priorActor.grid);
   for(let i=0;i<10;i++){
    const start=await get();const g=guide(start);if(g){seen=true;lastVisible=g;}
    if(g&&await a.locator('#replica-npc-wait').isEnabled()){
     await a.locator('#replica-npc').selectOption(String(g.id));await a.locator('#replica-npc-wait').click();
    }else{
     if(!await a.locator('#replica-idle-wait').isEnabled())break;await a.locator('#replica-idle-wait').click();
    }
    const end=await awaitCommand({allowReject:true,dialogue:true,start});if(end.lastCommand.result==='applied')waits++;
    const current=guide(end);console.log('Original guide wait',end.lastCommand.result,'visible',current?.grid??null,'own',own(end)?.grid);
    if(current){seen=true;lastVisible=current;}
    if(seen&&!current&&i>=1)break;
    if(current&&own(end)){
     const actor=own(end),dist=k=>Math.abs(k%160-actor.grid%160)+Math.abs(Math.floor(k/160)-Math.floor(actor.grid/160));
     for(const g of [current.grid-1,current.grid+1,current.grid-160,current.grid+160].filter(k=>k>=0&&k<25600&&!end.state.actors.some(x=>x.grid===k)).sort((x,y)=>dist(x)-dist(y)))if(await walk(g))break;
    }
   }
   const final=await get();await checkB();assert.equal(final.world,world);
   fs.writeFileSync(artifacts+'/integrated-resume-final.json',JSON.stringify({hideout:false,guideA9:true,initialVisible,seen,guideVisible:!!guide(final),lastVisible,waits,moves,generation:final.generation,epoch:final.epoch,world,states:[{view:1,roster:beforeB},final]}));
   console.log('Original A9 guide follow',JSON.stringify({generation:final.generation,seen,visible:!!guide(final),waits,moves}));return;
  }
  if(process.env.SOURCREAM_COOP_INTEGRATED_WALK_PAUSE_CASE==='1'){
   // The other fixed member leaves while the remaining player's normal
   // original path is pending. No new action, no time advance, no grant.
   const start=await get();assert.equal(own(start).grid,15223);const dest=19087;
   await a.locator('#replica-grid').fill(String(dest));await a.locator('#replica-walk').click();
   await a.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.request&&s.commandBusy;},start.generation,{timeout:15000});
   await b.close();await a.getByText(/Ligados: 1\/2/).waitFor({timeout:30000});
   await a.waitForTimeout(1000);const frozen=await get(),pos=own(frozen);assert.equal(frozen.generation,start.generation);assert(frozen.request);assert(pos);
   // This absence exceeds the old 15-second route deadline.
   await a.waitForTimeout(20000);const later=await get(),afterPos=own(later);assert.equal(later.generation,start.generation);assert.equal(later.world,world);assert(later.request&&!later.error);assert.deepEqual([afterPos.grid,afterPos.x,afterPos.y],[pos.grid,pos.x,pos.y]);
   const returned=await owner.newPage();await returned.goto(base+'/coop');await returned.locator('article').filter({has:returned.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();await returned.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor({timeout:60000});
   await a.getByText(/Ligados: 2\/2/).waitFor({timeout:60000});await a.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:125000});
   const final=await get();assert.equal(final.lastCommand.result,'applied');assert.equal(final.generation,start.generation+1);assert.equal(final.world,world);assert.equal(own(final).grid,dest);
   fs.writeFileSync(artifacts+'/integrated-resume-final.json',JSON.stringify({hideout:false,walkPause:true,lastGrid:dest,generation:final.generation,epoch:final.epoch,world,pausedMs:20000,proofId:final.lastCommand.requestId,states:[final]}));
   console.log('PASS original pending walk froze across 20-second peer absence and resumed once',JSON.stringify({generation:final.generation,grid:dest,world}));return;
  }
  if(process.env.SOURCREAM_COOP_INTEGRATED_LONG_WALK_CASE==='1'){
   // These are the earlier player's own successfully displayed waypoints
   // and the subsequent original requested tile at which the old watchdog
   // failed. Replay the normal controls, not a saved position override.
   const route=[17159,16515,17799,16511,17151,17795,15883,17163,15875,18443,17167,15235,19087,15223];
   for(const g of route)assert(await walk(g),'Original long route waypoint not reached: '+g);
   const final=await get();await checkB();assert.equal(own(final).grid,route.at(-1));assert.equal(final.world,world);
   fs.writeFileSync(artifacts+'/integrated-resume-final.json',JSON.stringify({hideout:false,longWalk:true,lastGrid:own(final).grid,generation:final.generation,epoch:final.epoch,world,moves,states:[{view:1,roster:beforeB},final]}));
   console.log('PASS original previously timed-out long walk via normal game controls',JSON.stringify({generation:final.generation,grid:own(final).grid,moves,world}));return;
  }
  const guideDimitri=process.env.SOURCREAM_COOP_INTEGRATED_GUIDE_DIMITRI_CASE==='1';
  const targets=guideDimitri?['Dimitri','Miguel','Carlos','Ira']:['Fatima','Dimitri','Miguel','Carlos','Ira','Pacos'];const target=s=>targets.map(name=>visible(s).find(t=>t.name===name)).find(Boolean);
  let candidate=target(initial);
  // The actual Fatima script may already be moving in this scene. Give the
  // original guide a short normal wait before choosing another visible tile.
  for(let i=0;i<2;i++){
   const start=await get();if(start.localSector[2]===1||!await a.locator('#replica-idle-wait').isEnabled())break;
   await a.locator('#replica-idle-wait').click();const after=await awaitCommand({allowReject:true,dialogue:true,start});if(after.lastCommand.result==='applied')waits++;candidate=target(after);if(after.localSector[2]===1)break;
  }
  // Explore the original map from the current visible actor. Small steps
  // toward general map quadrants avoid repeating the same arrival strip;
  // there is no query for hidden NPC positions. Bound this development pass.
  if(guideDimitri&&!candidate&&(await get()).localSector[2]===0){
   // In the prior original conversation the actor saw Dimitri, then saw
   // him move to the last-known visible tile. This clue was not read from
   // the checkpoint's concealed NPC state.
   const last=Number(process.env.SOURCREAM_COOP_INTEGRATED_LAST_VISIBLE_GUIDE);assert(Number.isInteger(last)&&last>=0&&last<25600);
   const actor=own(await get()),dist=g=>Math.abs(g%160-actor.grid%160)+Math.abs(Math.floor(g/160)-Math.floor(actor.grid/160));
   for(const g of [last-1,last+1,last-160,last+160].filter(g=>g>=0&&g<25600).sort((x,y)=>dist(x)-dist(y))){if(await walk(g)){candidate=target(await get());break;}}
  }
  const zones=[[80,80],[120,80],[120,40],[80,40],[40,40]];let zone=0;
  for(let n=0;n<18&&!candidate; n++){
   const start=await get();if(start.localSector[2]===1)break;const actor=own(start);if(!actor)break;
   const ax=actor.grid%160,ay=Math.floor(actor.grid/160);if(Math.abs(zones[zone][0]-ax)+Math.abs(zones[zone][1]-ay)<5)zone=(zone+1)%zones.length;
   const vx=Math.sign(zones[zone][0]-ax),vy=Math.sign(zones[zone][1]-ay);let moved=false;
   for(const length of [8,5,3,1]){
    for(const [dx,dy] of [[vx,vy],[vx,0],[0,vy],[-vx,vy],[vx,-vy],[0,-1],[1,0],[-1,0],[0,1]]){
     if(!dx&&!dy)continue;const x=ax+dx*length,y=ay+dy*length;if(x<1||x>=159||y<1||y>=159)continue;
     if(await walk(y*160+x)){moved=true;break;}
    }if(moved)break;
   }
   candidate=target(await get());if(!moved)break;
  }
  if(candidate){foundNamed=true;console.log('Named original contact',candidate.name,candidate.grid);}
  // When the guide has just started the next scripted movement, let the
  // original NPC complete it in the authenticated actor's story scope.
  if(candidate?.name==='Fatima'||candidate?.name==='Dimitri')for(let i=0;i<4;i++){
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
  const final=await get();await checkB();assert.equal(final.world,world);assert(final.generation>=manifest.generation);fs.writeFileSync(artifacts+'/integrated-resume-final.json',JSON.stringify({hideout:final.localSector[2]===1,generation:final.generation,epoch:final.epoch,world,waits,moves,talks,liveWalks,foundNamed,sector:final.localSector,contacts:visible(final),dialogue:logs.map(({target,ready,talking})=>({target,ready,talking})),ownerActor:own(final)?.grid,states:[{view:1,roster:beforeB},final]}));console.log('Original visible A10 NPC progression; underground:',final.localSector[2]===1,'dialogues:',talks);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
