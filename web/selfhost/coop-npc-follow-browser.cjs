const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const [base,password,cid,data,artifacts]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const pages=[],diagnostics=[];
 try{
   for(const username of ['owner','Alice']){
     const ctx=await browser.newContext({viewport:{width:1080,height:840}});
     const login=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});
     assert.equal(login.status(),200);
     const p=await ctx.newPage();pages.push(p);
     p.on('pageerror',e=>diagnostics.push(username+': '+e.message));
     p.on('console',m=>{if(m.type()==='error')console.error(username,m.text().slice(0,200));});
     await p.goto(base+'/coop/replica/'+cid);
     await p.locator('#replica-folder').waitFor({timeout:30000});
     await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});
     await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});
     await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});
     await p.locator('#replica-start').click();
     await p.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});
     const init=await p.evaluate(()=>window.coopReplica.get());assert(init.lastDraw,init.error||JSON.stringify(init));
     assert.equal(await p.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);
   }
   const [a,b]=pages;
   const state=p=>p.evaluate(()=>window.coopReplica.get());
   await a.getByText(/Ligados: 2\/2/).waitFor();await b.getByText(/Ligados: 2\/2/).waitFor();
   const fs=require('node:fs');const aa=await state(a),bb=await state(b);assert(aa.npcStoryEnabled&&bb.npcStoryEnabled);
   await a.locator('#replica-actor').selectOption('51');const original=await state(a),world=original.world;
   // This is the original saved letter checkpoint (not an injected quest
   // flag). The original Fatima contact ID comes from the previous test.
   const id=1117;let last=original.state.actors.find(x=>x.id===id);const idleCase=process.env.SOURCREAM_COOP_M2_NPC_IDLE_CASE==='1',searchCase=process.env.SOURCREAM_COOP_M2_NPC_SEARCH_CASE==='1';if(!idleCase&&!searchCase)assert(last,'original Fatima is not currently visible');const originalGrid=last?.grid??null;
   let waits=0,moves=0,moved=false,vanished=false,transientMoves=0;
   const seen=[];
   async function awaitResult(startGeneration,allowReject=false){const deadline=Date.now()+140000;let revision=-1;
     while(Date.now()<deadline){const s=await state(a),other=await state(b);assert.equal(other.npcView,null);
       const contact=s.state?.actors.find(x=>x.id===id);
       if(contact&&contact.grid!==last?.grid){if(s.generation===startGeneration&&s.npcBusy){transientMoves++;assert(s.commandBusy);assert(await a.locator('#replica-walk').isDisabled());assert(await b.locator('#replica-walk').isDisabled());seen.push({grid:contact.grid,rev:s.state.rev,generation:s.generation});}last=contact;moved ||= contact.grid!==originalGrid;}
       if(s.lastCommand){if(allowReject&&['rejected','unavailable','stale-view'].includes(s.lastCommand.result))return s;assert.equal(s.lastCommand.result,'applied',JSON.stringify(s.lastCommand));await a.waitForFunction(g=>window.coopReplica.get().generation===g&&window.coopReplica.get().state,s.lastCommand.generation,{timeout:20000});return await state(a);}
       if(s.npcView?.active&&s.npcView.revision!==revision){const action=s.npcView.talking?'8':s.npcView.ready?'7':null;if(action){const btn=a.locator(`[data-npc-choice="${action}"]`);if(await btn.isEnabled()){revision=s.npcView.revision;await btn.click();}}}
       await new Promise(r=>setTimeout(r,200));
     }throw Error('original wait did not complete');
   }
   if(searchCase){
     // The only previous NPC position known to this UI conductor is the
     // last visible contact from the audited live-projection browser run.
     // Search from it, never from the private original inspector.
     const lastSeenGrid=11134,center=[lastSeenGrid%160,Math.floor(lastSeenGrid/160)];
     const tried=new Set();let searches=0,talks=0,liveWalks=0;const actualContactGrids=new Set();
     const findContact=s=>s.state?.actors.find(t=>t.id===id);
     async function tryWalk(g){const start=await state(a);if(g===start.state.actors.find(x=>x.id===51)?.grid||start.state.actors.some(x=>x.grid===g)||g<0||g>=25600)return false;
       await a.locator('#replica-grid').fill(String(g));await a.locator('#replica-walk').click();
       let end;const deadline=Date.now()+35000;let live=false;
       while(Date.now()<deadline){end=await state(a);if(end.lastCommand)break;
         const visible=findContact(end);if(visible){actualContactGrids.add(visible.grid);last=visible;}
         if(end.commandBusy&&end.generation===start.generation){const beforeActor=start.state.actors.find(x=>x.id===51),actor=end.state?.actors.find(x=>x.id===51);if(actor&&(actor.x!==beforeActor.x||actor.y!==beforeActor.y)){live=true;assert(await a.locator('#replica-walk').isDisabled());}}
         await new Promise(r=>setTimeout(r,100));}
       assert(end?.lastCommand,'original movement response timed out');if(live)liveWalks++;
       if(['rejected','unavailable','stale-view'].includes(end.lastCommand.result))return false;
       assert.equal(end.lastCommand.result,'applied',JSON.stringify(end.lastCommand));assert.equal(end.world,world);
       await a.waitForFunction(({g,gen})=>window.coopReplica.get().generation===gen&&window.coopReplica.get().state?.actors.some(t=>t.id===51&&t.grid===g),{g,gen:end.lastCommand.generation},{timeout:20000});
       moves++;console.log('Original search walk',g,'visible',Boolean(findContact(await state(a))));return true;
     }
     for(const d of [4,8,12,16,20,24]){
       if(findContact(await state(a)))break;
       for(const [dx,dy] of [[d,-d],[d,0],[0,-d],[d,d],[-d,-d],[-d,0],[0,d],[-d,d]]){
         const [x,y]=[center[0]+dx,center[1]+dy];if(x<0||x>=160||y<0||y>=160)continue;
         const g=y*160+x;if(tried.has(g))continue;tried.add(g);searches++;await tryWalk(g);if(findContact(await state(a)))break;
       }
     }
     let contact=findContact(await state(a));assert(contact,'NPC not reacquired through original visible search');
     assert.equal(contact.team,4);actualContactGrids.add(contact.grid);last=contact;console.log('Original NPC reacquired',contact.grid);
     // Interact only once the actual contact is again visible and reachable.
     const attemptedAdjacency=new Set();
     for(let step=0;step<12&&!talks;step++){
       const start=await state(a);contact=findContact(start);
       if(!contact){
         if(!last||!await tryWalk(last.grid))break;
         contact=findContact(await state(a));if(!contact)break;
       }
       actualContactGrids.add(contact.grid);last=contact;
       const own=start.state.actors.find(x=>x.id===51),neighbors=[contact.grid-1,contact.grid+1,contact.grid-160,contact.grid+160,contact.grid-161,contact.grid-159,contact.grid+159,contact.grid+161];
       if(!neighbors.includes(own.grid)||attemptedAdjacency.has(own.grid)){
         const dist=g=>Math.abs(g%160-own.grid%160)+Math.abs(Math.floor(g/160)-Math.floor(own.grid/160));
         const ordered=neighbors.filter(g=>g>=0&&g<25600&&!attemptedAdjacency.has(g)&&!start.state.actors.some(x=>x.grid===g)).sort((x,y)=>dist(x)-dist(y));
         let success=false;for(const g of ordered)if(await tryWalk(g)){success=true;break;}else attemptedAdjacency.add(g);if(!success)break;
       }
       const curr=await state(a);contact=findContact(curr);if(!contact)continue;
       const actorGrid=curr.state.actors.find(x=>x.id===51).grid;attemptedAdjacency.add(actorGrid);
       await a.locator('#replica-npc').selectOption(String(id));await a.locator('#replica-npc-talk').click();const after=await awaitResult(curr.generation,true);assert.equal(after.world,world);
       console.log('Original dialogue attempt',actorGrid,contact.grid,after.lastCommand.result);
       if(after.lastCommand.result==='applied')talks++;
     }
     const final=await state(a);assert(moves>=2&&actualContactGrids.size>=2,'original NPC was not followed after reacquisition');assert(liveWalks>0,'walk not rendered during uncommitted animation');fs.writeFileSync(artifacts+'/npc-follow-final.json',JSON.stringify({generation:final.generation,world,waits:0,search:true,searches,moves,talks,liveWalks,transientMoves,seen,actualContactGrids:[...actualContactGrids],lastGrid:last?.grid}));console.log('PASS original NPC reacquired, original own movement rendered and actual visible progress followed; dialogues applied:',talks);return;
   }
   if(idleCase){
     assert(!last,'idle QA starting contact should be out of view');
     const ap=original.state.privates.find(x=>x.profile===51);let idleWaits=0;
     // Forged hidden target is never accepted; a generic wait has no target.
     await a.evaluate(({id})=>window.coopReplica.queueCommand('npc-wait',{grid:0,contactId:id,turnGeneration:window.coopReplica.get().generation}),{id});
     await a.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:20000});
     assert(['unavailable','rejected'].includes((await state(a)).lastCommand.result));
     for(let round=0;round<8;round++){
       const start=await state(a);await a.locator('#replica-idle-wait').click();
       const end=await awaitResult(start.generation);assert.equal(end.world,world);assert.equal(end.generation,start.generation+1);idleWaits++;
       assert.deepEqual(end.state.privates.find(x=>x.profile===51).inventory,ap.inventory);
       console.log('Original untargeted wait',idleWaits,end.generation);
     }
     const final=await state(a);fs.writeFileSync(artifacts+'/npc-follow-final.json',JSON.stringify({generation:final.generation,world,waits:idleWaits,idle:true,moves:0,transientMoves,seen}));console.log('PASS original peaceful wait without access to hidden NPC');return;
   }
   for(let round=0;round<8;round++){
     const before=await state(a),target=before.state.actors.find(x=>x.id===id);
     if(target){
     await a.locator('#replica-npc').selectOption(String(id));await a.locator('#replica-npc-wait').click();const after=await awaitResult(before.generation);waits++;assert.equal(after.world,world);
     const next=after.state.actors.find(x=>x.id===id);if(!next)vanished=true;
     console.log('original NPC wait',waits,'grid',target.grid,'→',next?.grid??'out of view');if(next){moved ||= next.grid!==originalGrid;last=next;}
     }else vanished=true;
     const after=await state(a),next=last;
     const own=after.state.actors.find(x=>x.id===51);let walked=false;
     const candidates=[next.grid,next.grid-1,next.grid+1,next.grid-160,next.grid+160].filter(g=>g>=0&&g<25600&&!after.state.actors.some(t=>t.grid===g));
     for(const g of candidates){await a.locator('#replica-grid').fill(String(g));await a.locator('#replica-walk').click();await a.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:30000});const r=(await state(a)).lastCommand;if(r.result==='rejected')continue;assert.equal(r.result,'applied',JSON.stringify(r));moves++;walked=true;await a.waitForFunction(g=>window.coopReplica.get().generation===g&&window.coopReplica.get().state,r.generation,{timeout:15000});break;}
     if(!walked&&own.grid===after.state.actors.find(x=>x.id===51).grid)break;
   }
   const final=await state(a);assert(waits>0);assert(moved&&transientMoves>0,'original NPC movement not projected before commit');assert(moves>0,'no original follow movement');assert.equal(final.world,world);fs.writeFileSync(artifacts+'/npc-follow-final.json',JSON.stringify({generation:final.generation,world,waits,moves,moved,vanished,originalGrid,lastGrid:last.grid,transientMoves,seen}));console.log('PASS actual original NPC realtime progress with strategic clock frozen');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
