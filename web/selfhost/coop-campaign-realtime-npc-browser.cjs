const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const dist=(a,b)=>Math.abs(a%160-b%160)+Math.abs(Math.floor(a/160)-Math.floor(b/160));
const decode=h=>Buffer.from(h==='-'?'':h,'hex').toString('utf8');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=await Promise.all(['owner','Alice'].map(async username=>{
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   const p=await ctx.newPage();await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await p.locator('#replica-folder').waitFor({timeout:30000});await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await p.locator('#replica-start').click();await p.waitForFunction(()=>{const s=window.coopReplica?.get();return s?.error||s?.engineReady&&s.epoch>0;},{},{timeout:150000});await p.getByText(/Ligados: 2\/2/).waitFor({timeout:60000});return p;
  }));
  const view=p=>p.evaluate(()=>window.coopReplica.get());
  const peaceful=process.env.SOURCREAM_COOP_INTEGRATED_PEACEFUL_NPC==='1';
  const follow=process.env.SOURCREAM_COOP_INTEGRATED_GUIDE_FOLLOW==='1';if(follow)assert(peaceful);
  await Promise.all(pages.map(p=>p.waitForFunction(m=>{const s=window.coopReplica.get();return s.generation===m.generation&&s.world===m.world&&s.hostile!==m.peaceful&&!s.round&&s.engineReady&&(s.state?!!s.lastDraw:m.peaceful)&&s.realtimeNpcEnabled&&!s.error;},{...manifest,peaceful},{timeout:45000})));
  const initial=await Promise.all(pages.map(view));
  assert(initial.some(s=>s.state)&&initial.every(s=>!s.state||s.state.privates.every(p=>p.life>=15&&p.condition.bleeding===0)));
  if(process.env.SOURCREAM_COOP_INTEGRATED_GUIDE_RELEASE_QA==='1'){
   // After the original scoped transition concludes, the other player
   // must once again be able to move an own character normally.
   assert(peaceful);const previous=initial[1],page=pages[1],unit=previous.state?.privates[0];assert(unit&&unit.life>=15&&previous.localSector.join(',')==='10,1,0');
   const actor=previous.state.actors.find(a=>a.owner===2&&a.id===unit.profile);assert(actor);
   await page.locator('#replica-squad-cards [data-profile="'+unit.profile+'"]').click();
   await page.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,unit.profile,{timeout:15000});
   let accepted=null;
   for(const g of [actor.grid-1,actor.grid+1,actor.grid-160,actor.grid+160].filter(g=>g>=0&&g<25600&&dist(g,actor.grid)===1&&!previous.state.actors.some(x=>x.grid===g))){
    await page.locator('#replica-grid').fill(String(g));await page.waitForFunction(()=>!document.querySelector('#replica-walk').disabled,{},{timeout:20000});
    const old=(await view(page)).lastCommand?.requestId??null;await page.locator('#replica-walk').click();
    await page.waitForFunction(id=>{const s=window.coopReplica.get();return s.lastCommand?.requestId&&s.lastCommand.requestId!==id;},old,{timeout:30000});
    const after=await view(page);if(after.lastCommand.result==='applied'){assert(after.state.actors.find(a=>a.owner===2&&a.id===unit.profile).grid===g);accepted={id:after.lastCommand.requestId,profile:unit.profile,grid:g};break;}assert.notEqual(after.lastCommand.result,'guide-wait');
   }
   assert(accepted);await pages[0].waitForFunction(g=>window.coopReplica.get().generation===g,manifest.generation+1,{timeout:30000});const final=await Promise.all(pages.map(view));
   assert(final.every(s=>s.generation===manifest.generation+1&&s.world===manifest.world));
   for(const a of initial[0].state.actors.filter(a=>a.owner===1))assert.equal(final[0].state.actors.find(x=>x.owner===1&&x.id===a.id).grid,a.grid);
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:final[0].generation,epoch:final[0].epoch,world:manifest.world,guideReleased:accepted,states:final}));console.log('PASS unrelated owner resumes original movement after completed guide transition');return;
  }
  if(process.env.SOURCREAM_COOP_INTEGRATED_NPC_OBSERVE_ONLY==='1'){
   assert(peaceful);for(const [i,page] of pages.entries())await page.locator('#canvas').screenshot({path:artifact+'/player-'+(i+1)+'-view.png'});
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:initial[0].generation,epoch:initial[0].epoch,world:manifest.world,observeOnly:true,states:initial}));console.log('PASS original authenticated peaceful observations without game action');return;
  }
  const npcName=process.env.SOURCREAM_COOP_INTEGRATED_REALTIME_NPC_TARGET??'Pacos',giveLetter=process.env.SOURCREAM_COOP_INTEGRATED_REALTIME_NPC_LETTER==='1';
  const recruit=process.env.SOURCREAM_COOP_INTEGRATED_RECRUIT_FREE_REBEL==='1';
  if(recruit)assert(peaceful&&!giveLetter&&!follow&&['Ira','Dimitri'].includes(npcName));
  const contact=s=>s.state?.actors.find(a=>a.owner===0&&a.team===4&&decode(a.name)===npcName);
  const start=peaceful&&giveLetter?initial.find(s=>s.state?.privates.some(p=>p.inventory.some(i=>i.item===227&&i.count===1))):initial.find(s=>contact(s));assert(start,'No authorized original quest actor');
  const p=pages[start.view-1],peer=pages[2-start.view];
  const target0=contact(start);let rememberedGrid=target0?.grid??null;
  if(peaceful&&rememberedGrid===null&&process.env.SOURCREAM_COOP_INTEGRATED_NPC_MEMORY){
   const path=process.env.SOURCREAM_COOP_INTEGRATED_NPC_MEMORY;
   const memo=JSON.parse(fs.readFileSync(path,'utf8')),meta=JSON.parse(fs.readFileSync(require('path').join(require('path').dirname(path),'integrated-state','manifest.json'),'utf8'));
   assert(meta.cid===manifest.cid&&meta.generation<manifest.generation);
   const v=memo.states.find(s=>s.view===start.view);assert(v?.state&&v.localSector.join(',')===start.localSector.join(','));
   rememberedGrid=contact(v)?.grid??null;
  }
  assert(rememberedGrid!==null,'No current or previously visible named original NPC in this own view');
  const actors=start.state.actors.filter(a=>a.owner===start.view&&a.team===0).sort((a,b)=>dist(a.grid,rememberedGrid)-dist(b.grid,rememberedGrid));
  const preferred=follow?process.env.SOURCREAM_COOP_INTEGRATED_GUIDE_ACTOR:process.env.SOURCREAM_COOP_INTEGRATED_NPC_ACTOR;
  const actorId=giveLetter?start.state.privates.find(p=>p.inventory.some(i=>i.item===227&&i.count===1))?.profile:preferred!=null?Number(preferred):actors[0].id;
  assert(actors.some(a=>a.id===actorId),'No owned actor with the original quest item in the visible view');
  const actions=[],dialogue=[],visited=new Set();let talked=false,delivered=null,recruited=null;
  await p.locator('#replica-squad-cards [data-profile="'+actorId+'"]').click();await p.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,actorId,{timeout:15000});
  let guideScopeGuard=false;
  if(process.env.SOURCREAM_COOP_INTEGRATED_GUIDE_SCOPE_QA==='1'){
   assert(follow&&peaceful);const peerStart=await view(peer),unit=peerStart.state.privates[0];assert(unit&&unit.life>=15&&peerStart.view!==start.view);
   const otherActor=peerStart.state.actors.find(a=>a.owner===peerStart.view&&a.id===unit.profile);assert(otherActor);
   await peer.locator('#replica-squad-cards [data-profile="'+unit.profile+'"]').click();
   await peer.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,unit.profile,{timeout:15000});
   const grid=[otherActor.grid-1,otherActor.grid+1,otherActor.grid-160,otherActor.grid+160].find(g=>g>=0&&g<25600&&dist(g,otherActor.grid)===1&&!peerStart.state.actors.some(x=>x.grid===g));
   assert(Number.isInteger(grid));await peer.locator('#replica-grid').fill(String(grid));
   await peer.waitForFunction(()=>!document.querySelector('#replica-walk').disabled,{},{timeout:20000});
   const old=(await view(peer)).lastCommand?.requestId??null;await peer.locator('#replica-walk').click();
   await peer.waitForFunction(id=>{const s=window.coopReplica.get();return s.lastCommand?.requestId&&s.lastCommand.requestId!==id;},old,{timeout:30000});
   const denied=await view(peer);assert.equal(denied.lastCommand.result,'guide-wait');assert.equal(denied.generation,manifest.generation);assert.equal(denied.world,manifest.world);assert.equal(denied.state.actors.find(a=>a.id===unit.profile&&a.owner===denied.view).grid,otherActor.grid);
   assert.equal((await view(p)).generation,manifest.generation);guideScopeGuard=true;console.log('PASS unrelated owner cannot advance pending original guide transition');
  }
  const own=s=>s.state?.actors.find(a=>a.owner===s.view&&a.id===actorId);
  async function result(before,label,dispatch){
   const old=before.lastCommand?.requestId??null;await dispatch();
   try{await p.waitForFunction(k=>{const s=window.coopReplica.get();return s.request||s.lastCommand?.requestId&&s.lastCommand.requestId!==k;},old,{timeout:5000});}catch(e){if(e.name==='TimeoutError')return null;throw e;}
   if(follow){
    const until=Date.now()+125000;let revision=-1;
    while(Date.now()<until){const s=await view(p),other=await view(peer);assert(!other.npcView,'Foreign original guide dialogue');
     if(s.lastCommand?.requestId&&s.lastCommand.requestId!==old)break;
     if(s.npcView?.active&&s.npcView.revision!==revision){if(s.npcView.subtitle&&dialogue.at(-1)!==s.npcView.subtitle)dialogue.push(s.npcView.subtitle);const next=s.npcView.talking?'8':s.npcView.ready?'7':null;if(next){const button=p.locator('[data-npc-choice="'+next+'"]');if(await button.isEnabled()){revision=s.npcView.revision;await button.click();}}}
     await p.waitForTimeout(150);
    }
   }
   await p.waitForFunction(k=>{const s=window.coopReplica.get();return s.lastCommand?.requestId&&s.lastCommand.requestId!==k;},old,{timeout:125000});
   const after=await view(p);assert.equal(after.world,manifest.world);assert(after.generation>=before.generation);
   actions.push({label,actor:actorId,result:after.lastCommand.result,generation:after.generation});console.log('Original realtime NPC',label,after.lastCommand.result,after.generation);
   await peer.waitForFunction(g=>window.coopReplica.get().generation===g,after.generation,{timeout:30000});return after;
  }
  const maxSteps=Number(process.env.SOURCREAM_COOP_INTEGRATED_NPC_STEPS??12);assert(Number.isInteger(maxSteps)&&maxSteps>=1&&maxSteps<=24);
  if(follow){
   assert(!giveLetter);let stationary=0;
   for(let n=0;n<maxSteps;n++){
    const s=await view(p),a=own(s),t=contact(s);if(!a||s.round||s.hostile||s.localSector.join(',')!==start.localSector.join(','))break;
    if(t)rememberedGrid=t.grid;
    if(t&&dist(a.grid,t.grid)<=1||!t&&dist(a.grid,rememberedGrid)<=1){
     const named=p.locator('#replica-npc-wait'),idle=p.locator('#replica-idle-wait');
     if(t&&await named.isEnabled()){await p.locator('#replica-npc').selectOption(String(t.id));const v=await result(s,'original wait for visible guide',()=>named.click());if(v?.lastCommand.result!=='applied')break;}
     else if(await idle.isEnabled()){const v=await result(s,'original idle wait for previously seen guide',()=>idle.click());if(v?.lastCommand.result!=='applied')break;}
     else break;
     const after=await view(p),next=contact(after);if(next)rememberedGrid=next.grid;
     console.log('Original guide wait',next?.grid??null,'own',own(after)?.grid,JSON.stringify(after.localSector));
     stationary=next?.grid===t?.grid?stationary+1:0;if(stationary>=3)break;continue;
    }
    const goal=rememberedGrid,ax=a.grid%160,ay=Math.floor(a.grid/160),vx=Math.sign(goal%160-ax),vy=Math.sign(Math.floor(goal/160)-ay);
    const candidates=[goal-1,goal+1,goal-160,goal+160].filter(g=>g>=0&&g<25600&&dist(g,goal)===1&&dist(a.grid,g)<=6);
    for(const len of [6,4,2,1])for(const [dx,dy] of [[vx,vy],[vx,0],[0,vy]]){const x=ax+dx*len,y=ay+dy*len;if((dx||dy)&&x>0&&x<159&&y>0&&y<159)candidates.push(y*160+x);}
    let moved=false;for(const g of candidates){if(visited.has(g)||dist(g,goal)>=dist(a.grid,goal)||s.state.actors.some(x=>x.grid===g))continue;visited.add(g);
     await p.locator('#canvas').scrollIntoViewIfNeeded();
     const pos=await p.evaluate(g=>{const n=Module._sc13ReplicaV2GridScreen(g);if(n<0)return null;const c=document.querySelector('#canvas'),r=c.getBoundingClientRect();const x=r.left+(n>>>16)*r.width/c.width,y=r.top+(n&65535)*r.height/c.height;return document.elementFromPoint(x,y)===c?{x,y}:null;},g);
     if(!pos)continue;const after=await result(await view(p),'original follow visible or previously seen guide',()=>p.mouse.click(pos.x,pos.y));if(after?.lastCommand.result==='applied'){moved=true;break;}
    }
    if(!moved)break;
    stationary=0;
   }
   const final=await Promise.all(pages.map(view));assert(final.every(s=>s.world===manifest.world&&!s.error));assert(final[0].generation>manifest.generation);
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:final[0].generation,epoch:final[0].epoch,world:manifest.world,follow:true,guideScopeGuard,guideVisible:!!contact(final[start.view-1]),guideGrid:contact(final[start.view-1])?.grid??null,actions,dialogue,states:final}));console.log('PASS original guide progression',JSON.stringify({generation:final[0].generation,guideVisible:!!contact(final[start.view-1]),actions:actions.length,sector:final[start.view-1].localSector}));return;
  }
  for(let n=0;n<maxSteps;n++){
   const s=await view(p),a=own(s),t=contact(s);if(!a||(!t&&!peaceful)||s.round||s.hostile===peaceful||s.state.privates.find(x=>x.profile===actorId)?.condition.bleeding>0)break;
   if(t)rememberedGrid=t.grid;
   const goal=rememberedGrid;
   visited.add(a.grid);if(t)console.log('Visible NPC',decode(t.name),t.grid,'own',a.grid);
   if(t&&dist(a.grid,t.grid)===1){
    const button=giveLetter?'#replica-npc-letter':'#replica-npc-talk';await p.waitForFunction(b=>!document.querySelector(b).disabled,button,{timeout:20000});assert(await p.locator(button).isEnabled());if(!peaceful){assert(await p.locator('#replica-npc-wait').isDisabled());assert(await p.locator('#replica-idle-wait').isDisabled());}
    await p.locator('#replica-npc').selectOption(String(t.id));const old=s.lastCommand?.requestId??null;await p.locator(button).click();
    const until=Date.now()+140000, choices=giveLetter?[7]:[1,7];let seenRev=-1,friendlyAsked=false,recruitAsked=false;
    while(Date.now()<until){const v=await view(p),other=await view(peer);assert.equal(v.world,manifest.world);assert(!other.npcView,'Opponent account received private NPC conversation');
     if(v.npcView?.active&&v.npcView.revision!==seenRev){if(v.npcView.subtitle&&dialogue.at(-1)!==v.npcView.subtitle){dialogue.push(v.npcView.subtitle);console.log('Original visible dialogue',v.npcView.subtitle);}let next=v.npcView.talking?'8':v.npcView.ready?String(choices[0]??7):null;
      if(recruit&&v.npcView.ready&&!v.npcView.talking){
       const offer=p.locator('[data-npc-choice="5"]');
       if(v.npcView.salary>0)throw Error('Unexpected paid offer; do not authorize a free-rebel recruitment');
       next=!friendlyAsked?'1':!recruitAsked&&await offer.isVisible()&&await offer.isEnabled()?'5':'7';
      }
      if(next!==null){const btn=p.locator('[data-npc-choice="'+next+'"]');if(await btn.isEnabled()){seenRev=v.npcView.revision;await btn.click();if(next==='1')friendlyAsked=true;if(next==='5')recruitAsked=true;if(next!=='8')choices.shift();}}}
     if(v.lastCommand?.requestId&&v.lastCommand.requestId!==old){actions.push({label:'original talk',actor:actorId,result:v.lastCommand.result,generation:v.generation});console.log('Original realtime NPC talk receipt',v.lastCommand.result,v.generation);talked=v.lastCommand.result==='applied'&&dialogue.length>0;if(giveLetter&&v.lastCommand.result==='applied'&&!v.state?.privates?.find(q=>q.profile===actorId)?.inventory.some(i=>i.item===227))delivered={id:v.lastCommand.requestId,profile:actorId,npc:npcName,generation:v.generation};break;}await p.waitForTimeout(150);
    }
    assert((await view(p)).lastCommand?.requestId!==old&&(await view(p)).lastCommand,'Original NPC command did not settle');
    await peer.waitForFunction(g=>window.coopReplica.get().generation===g,(await view(p)).generation,{timeout:30000});
    if(recruit){
     const current=await view(p),priorIds=new Set(start.state.privates.map(q=>q.profile));
     const added=current.state?.actors.find(a=>a.owner===start.view&&!priorIds.has(a.id)&&decode(a.name)===npcName);
     if(added){assert(recruitAsked&&current.state.privates.some(q=>q.profile===added.id));recruited={profile:added.id,slot:start.view,name:npcName,generation:current.generation};console.log('PASS original free rebel joined owned roster',JSON.stringify(recruited));}
    }
    break;
   }
   const candidates=[goal-1,goal+1,goal-160,goal+160].filter(g=>g>=0&&g<25600&&dist(g,goal)===1&&dist(a.grid,g)<=4).sort((g,h)=>dist(a.grid,g)-dist(a.grid,h));
   const vx=Math.sign(goal%160-a.grid%160),vy=Math.sign(Math.floor(goal/160)-Math.floor(a.grid/160));
   for(const len of [4,2,1])for(const [dx,dy] of [[vx,vy],[vx,0],[0,vy]]){if(dx||dy)candidates.push(a.grid+dy*160*len+dx*len);}
   let moved=false;
   for(const g of candidates){if(g<0||g>=25600||dist(g,goal)>=dist(a.grid,goal)||visited.has(g)||s.state.actors.some(x=>x.grid===g))continue;visited.add(g);
    await p.locator('#canvas').scrollIntoViewIfNeeded();
    const pos=await p.evaluate(g=>{const n=Module._sc13ReplicaV2GridScreen(g);if(n<0)return null;const c=document.querySelector('#canvas'),r=c.getBoundingClientRect();const x=r.left+(n>>>16)*r.width/c.width,y=r.top+(n&65535)*r.height/c.height;return document.elementFromPoint(x,y)===c?{x,y}:null;},g);
    if(!pos)continue;const after=await result(await view(p),'approach visible NPC',()=>p.mouse.click(pos.x,pos.y));if(after?.lastCommand.result==='applied'){moved=true;break;}
   }
   if(!moved)break;
   await p.locator('#replica-squad-cards [data-profile="'+actorId+'"]').click();
  }
  const final=await Promise.all(pages.map(view));assert(final.every(s=>s.world===manifest.world&&!s.error));assert(final[0].generation>manifest.generation);
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:final[0].generation,epoch:final[0].epoch,world:manifest.world,talked,delivered,recruited,actions,dialogue,states:final}));console.log(talked?'PASS original NPC dialogue in '+(peaceful?'peaceful sector':'hostile realtime'):'PARTIAL original approach to previously or currently visible NPC',JSON.stringify({generation:final[0].generation,talked,actions:actions.length}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
