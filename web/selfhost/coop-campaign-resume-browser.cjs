const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const actions=[];
 try{
  const pages=[];for(const username of ['owner','Alice']){const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);const page=await ctx.newPage();pages.push(page);await page.goto(base+'/coop');const card=page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})});const link=card.getByRole('link',{name:'Vista tática local (prova)'});assert.equal((await link.getAttribute('href')).split('/').at(-1),manifest.cid);await link.click();}
  await Promise.all(pages.map(async page=>{await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});}));
  const view=p=>p.evaluate(()=>window.coopReplica.get());
  for(const p of pages){await p.getByText(/Ligados: 2\/2/).waitFor();await p.waitForFunction(({epoch,generation})=>window.coopReplica.get().epoch===epoch&&window.coopReplica.get().generation===generation,{epoch:manifest.epoch+1,generation:manifest.generation},{timeout:30000});assert.equal(await p.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);}
  const initial=await Promise.all(pages.map(view));assert(initial.every(x=>x.world===manifest.world&&x.hostile&&x.round&&x.lastDraw));assert.deepEqual(initial[0].round,initial[1].round);
  console.log('Resumed real integrated battle',JSON.stringify(initial[0].round),'generation',manifest.generation);
  for(const [i,s] of initial.entries())if(s.state.privates.some(p=>p.condition)){assert(s.state.privates.every(p=>p.condition&&s.state.actors.some(a=>a.owner===s.view&&a.id===p.profile)));assert(s.state.actors.every(a=>!('condition' in a)));assert.match(await pages[i].locator('#replica-identity').textContent(),/Fôlego \d+ · Hemorragia \d+/);}

  const world=manifest.world,maxRounds=Number(process.env.SOURCREAM_COOP_INTEGRATED_PLAY_ROUNDS??3);let turns=0,steps=0,contacts=0,walks=0,aids=0,equips=0,reloads=0,helpGrid=null;const reloadCase=process.env.SOURCREAM_COOP_INTEGRATED_RELOAD_CASE==='1';if(reloadCase)console.log('Original own game inventory state',JSON.stringify(initial.map(s=>({view:s.view,own:s.state.privates.map(p=>({profile:p.profile,rounds:p.condition?.gameRounds,reload:p.condition?.reloadPocket,ap:p.ap}))}))));
  if(process.env.SOURCREAM_COOP_INTEGRATED_HELP_CASE==='1'){
   const injured=initial[0].state.privates.find(p=>p.profile===51);assert(injured.life>0&&injured.life<=30);const actor=initial[0].state.actors.find(a=>a.owner===1&&a.id===51);
   // Explicit communication: B learns A's *own* location from A's message,
   // not from a hidden engine view or another page's private inventory.
   const message=`Preciso de ajuda, posição ${actor.grid}, vida ${injured.life}.`;
   for(const p of pages)await p.locator('#replica-comms').click();await pages[0].locator('#chat-input').fill(message);await pages[0].locator('#chat-send').click();
   const received=pages[1].locator('#chat-log').getByText(message,{exact:true});await received.waitFor({timeout:15000});helpGrid=Number((await received.textContent()).match(/posição (\d+)/)[1]);
   for(const p of pages)await p.locator('.chat-close').click();console.log('Actual text communication received by ally, own injury and position');
  }
  const omittedCase=process.env.SOURCREAM_COOP_INTEGRATED_OMITTED_CASE==='1';if(omittedCase){const own=initial[0].state.privates.find(p=>p.profile===51);assert(own.life>0&&(own.life<15||own.condition.collapsed));assert(!initial[0].round.order.some(t=>t.kind===1&&t.id===1));}
  const cancelAidCase=process.env.SOURCREAM_COOP_INTEGRATED_CANCEL_AID_CASE==='1',selfAidCase=cancelAidCase||process.env.SOURCREAM_COOP_INTEGRATED_SELF_AID_CASE==='1';let canceled=false;if(selfAidCase){assert.equal(initial[1].round.owner,2);const own=initial[1].state.privates.find(p=>p.profile===52);assert(own.condition.bleeding>0&&(cancelAidCase?own.condition.servicing:own.condition.aidKit)&&own.ap>=own.condition.aidCost);}
  const tried=new Map();const getOwned=(s,id)=>s.state?.actors.find(a=>a.owner===s.view&&a.id===id);
  const dist=(x,y)=>Math.abs(x%160-y%160)+Math.abs(Math.floor(x/160)-Math.floor(y/160));
  async function result(page,label,previous){await page.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:120000});const s=await view(page);assert(s.world===world,'strategic world advanced in combat');const reply=s.lastCommand;actions.push({player:s.view,kind:label,before:previous.generation,after:reply.generation,result:reply.result,outcome:reply.outcome??null,round:s.round,world:s.world});fs.writeFileSync(artifact+'/integrated-actions.json',JSON.stringify(actions));if(reply.result==='applied')assert(reply.generation===previous.generation+1);console.log('Campaign action',s.view,label,reply.result,reply.outcome??'', 'gen',reply.generation);return s;}
  for(let guard=0;guard<maxRounds*2+8;guard++){
   // Both clients must acknowledge the same public generation and turn before selecting the next actor.
   let both;const deadline=Date.now()+15000;do{both=await Promise.all(pages.map(view));if(both[0].generation===both[1].generation&&JSON.stringify(both[0].round)===JSON.stringify(both[1].round)&&both.every(s=>!s.commandBusy&&!s.request))break;await new Promise(r=>setTimeout(r,100));}while(Date.now()<deadline);assert(both[0].generation===both[1].generation&&JSON.stringify(both[0].round)===JSON.stringify(both[1].round),"Both clients did not converge on public turn");
   const current=both[0].round;if(!both.some(s=>s.hostile)||!current||current.round>=initial[0].round.round+maxRounds)break;
   if(!current.owner){await new Promise(r=>setTimeout(r,200));continue;}
   const page=pages[current.owner-1];let state=await view(page);if(state.round?.owner!==state.view||state.generation!==both[0].generation)continue;
   const own=state.state.actors.filter(a=>a.owner===state.view);if(!own.length)break;
   const selected=own.find(a=>state.state.privates.some(p=>p.profile===a.id&&p.life>=15&&p.ap>0));if(!selected)break;
   await page.locator('#replica-actor').selectOption(String(selected.id));
   const key=`${current.encounter}:${current.round}:${current.owner}:${current.index}`;if(!tried.has(key))tried.set(key,new Set());const visited=tried.get(key);const stoppedContacts=new Set();
   for(let action=0;action<5;action++){
    state=await view(page);if(!state.hostile||state.round?.owner!==state.view||state.round?.round!==current.round||state.round?.index!==current.index||state.round?.interrupt!==current.interrupt)break;
    const actor=getOwned(state,selected.id),personal=state.state?.privates?.find(p=>p.profile===selected.id);if(!actor||!personal||personal.life<15||personal.ap<4)break;
    if(reloadCase&&personal.condition?.gameRounds===0&&personal.condition.reloadPocket>=6&&await page.locator('#replica-reload').isEnabled()){
     await page.locator('#replica-reload').click();const after=await result(page,'original game inventory reload',state);assert.equal(after.lastCommand.result,'applied');assert.equal(after.lastCommand.outcome,'complete');
     await page.waitForFunction(([g,id])=>{const s=window.coopReplica.get();return s.generation===g&&s.state?.privates.some(p=>p.profile===id&&p.condition.gameRounds>0);},[after.lastCommand.generation,selected.id],{timeout:30000});reloads++;steps++;console.log('Original own game item reloaded',state.view);break;
    }
    if(omittedCase)break;
    if(cancelAidCase&&state.view===2&&!canceled){
     assert(personal.condition.servicing);const peer=await view(pages[0]);
     await pages[0].evaluate(({a,r,g})=>window.coopReplica.queueCommand('combat-aid-cancel',{actor:a,turnEncounter:r.encounter,turnRound:r.round,turnIndex:r.index,turnGeneration:g,turnInterrupt:r.interrupt}),{a:selected.id,r:peer.round,g:peer.generation});
     const denied=await result(pages[0],'wrong-owner aid cancellation',peer);assert.equal(denied.lastCommand.result,'forbidden');assert.equal(denied.generation,state.generation);
     assert(await page.locator('#replica-aid-cancel').isEnabled());await page.locator('#replica-aid-cancel').click();const after=await result(page,'original cancel treatment',state);assert.equal(after.lastCommand.result,'applied');assert.equal(after.lastCommand.outcome,'complete');
     await page.waitForFunction(([g,id])=>{const s=window.coopReplica.get();return s.generation===g&&s.state?.privates.some(p=>p.profile===id&&p.condition&&!p.condition.servicing);},[after.lastCommand.generation,selected.id],{timeout:30000});const done=await view(page),ownAfter=done.state.privates.find(p=>p.profile===selected.id);assert.equal(ownAfter.ap,personal.ap);assert.deepEqual(ownAfter.inventory,personal.inventory);assert.equal(getOwned(done,selected.id).grid,actor.grid);canceled=true;steps++;continue;
    }
    if(selfAidCase){if(state.view===2&&aids===0){await page.locator('#replica-aid').selectOption(String(selected.id));assert(await page.locator('#replica-aid-use').isEnabled());const before=state;await page.locator('#replica-aid-use').click();const after=await result(page,'original self aid',before);assert.equal(after.lastCommand.result,'applied');assert.equal(after.lastCommand.outcome,'complete');aids++;steps++;}break;}
    if(helpGrid!==null&&state.view===2&&aids===0){
     const ally=state.state.actors.find(a=>a.owner===1&&a.id===51),near=ally&&dist(actor.grid,ally.grid)===1;
     if(near){
      const kit=personal.inventory.find(x=>x.item===201&&x.count===1);
      if(kit&&kit.slot!==5){await page.locator('#replica-equip').selectOption(String(kit.slot));await page.locator('#replica-equip-use').click();const after=await result(page,'original equip medical kit',state);if(after.lastCommand.result==='applied'){equips++;steps++;continue;}}
      else if(kit){await page.locator('#replica-aid').selectOption('51');if(!await page.locator('#replica-aid-use').isEnabled()){assert(personal.condition);console.log('Original own first aid availability',await page.locator('#replica-aid-status').textContent());break;}await page.locator('#replica-aid-use').click();const after=await result(page,'original ally aid',state);if(after.lastCommand.result==='applied'&&after.lastCommand.outcome==='complete'){aids++;steps++;break;}}
     }
     const destination=ally?.grid??helpGrid;const vx=Math.sign(destination%160-actor.grid%160),vy=Math.sign(Math.floor(destination/160)-Math.floor(actor.grid/160));let aidMove=false;
     for(const n of [3,2,1]){for(const [dx,dy] of [[vx,vy],[vx,0],[0,vy],[-vx,vy],[vx,-vy]]){if(!dx&&!dy)continue;const x=actor.grid%160+dx*n,y=Math.floor(actor.grid/160)+dy*n,g=y*160+x;if(x<1||x>=159||y<1||y>=159||g===destination||visited.has(g)||state.state.actors.some(t=>t.grid===g))continue;visited.add(g);await page.locator('#replica-grid').fill(String(g));await page.locator('#replica-walk').click();const after=await result(page,'original approach to ally',state);if(after.lastCommand.result==='applied'){walks++;steps++;aidMove=true;break;}}if(aidMove)break;}
     if(aidMove)continue;
    }
    const visible=state.state.actors.filter(a=>a.owner===0&&a.team===1&&!stoppedContacts.has(a.id)).sort((a,b)=>dist(a.grid,actor.grid)-dist(b.grid,actor.grid));let acted=false;
    if(visible.length&&personal.ap>=5){const target=visible[0];await page.locator('#replica-contact').selectOption(String(target.id));await page.locator('#replica-contact-use').click();const after=await result(page,'original contact',state);if(after.lastCommand.result==='applied'){contacts++;steps++;if(after.lastCommand.outcome==='complete'){acted=true;continue;}stoppedContacts.add(target.id);continue;}else stoppedContacts.add(target.id);}
    const directions=visible.length?[[Math.sign(visible[0].grid%160-actor.grid%160),Math.sign(Math.floor(visible[0].grid/160)-Math.floor(actor.grid/160))],[0,1],[1,0],[-1,0],[0,-1]]:[[0,1],[1,1],[-1,1],[1,0],[-1,0],[0,-1]];
    for(const n of [3,2,1]){for(const [dx,dy] of directions){if(!dx&&!dy)continue;const x=actor.grid%160+dx*n,y=Math.floor(actor.grid/160)+dy*n,g=y*160+x;if(x<1||x>=159||y<1||y>=159||visited.has(g)||state.state.actors.some(t=>t.grid===g))continue;visited.add(g);await page.locator('#replica-grid').fill(String(g));await page.locator('#replica-walk').click();const after=await result(page,'original walk',state);if(after.lastCommand.result==='applied'){walks++;steps++;acted=true;break;}}
     if(acted)break;}
    if(!acted)break;
   }
   state=await view(page);if(state.hostile&&state.round?.owner===state.view&&state.round?.round===current.round&&state.round?.index===current.index){await page.locator('#replica-end-turn').click();const end=await result(page,'original end-turn',state);assert.equal(end.lastCommand.result,'applied');turns++;}
   if(turns>=maxRounds*2+4)break;
  }
  const final=await Promise.all(pages.map(view));const generation=Math.max(...final.map(s=>s.generation));assert(generation>manifest.generation&&turns>0);if(reloadCase)assert(reloads>0,'original actual reload not reached');if(selfAidCase){assert.equal(aids,1);if(cancelAidCase)assert(canceled);const before=initial[1].state.privates.find(p=>p.profile===52),after=final[1].state.privates.find(p=>p.profile===52);assert(after.condition.bleeding<before.condition.bleeding);}fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({cid:manifest.cid,generation,world,turns,steps,contacts,walks,equips,aids,reloads,canceled,states:final}));console.log('PASS genuine original battle progression after original campaign restart',JSON.stringify({turns,steps,contacts,walks,equips,aids,reloads,canceled,generation,round:final[0].round??final[1].round}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
