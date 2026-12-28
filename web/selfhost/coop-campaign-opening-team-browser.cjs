const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=[];for(const username of ['owner','Alice']){
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   pages.push(await ctx.newPage());
  }
  await Promise.all(pages.map(async page=>{await page.goto(base+'/coop');await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});await page.getByText(/Ligados: 2\/2/).waitFor();}));
  const view=p=>p.evaluate(()=>window.coopReplica.get());
  const initial=await Promise.all(pages.map(view));assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&s.lastDraw&&s.hostile&&!s.error));
  const fiveOpening=process.env.SOURCREAM_COOP_INTEGRATED_FIVE_OPENING==="1";
  const owned=initial.map(s=>s.state.privates.map(v=>v.profile).sort((a,b)=>a-b));if(fiveOpening){assert.equal(owned.flat().length,5);assert(owned[0].includes(51)&&owned[1].includes(52));assert(owned.every(x=>x.length===2||x.length===3));}else assert.deepEqual(owned,process.env.SOURCREAM_COOP_INTEGRATED_OPTIMIZED_OPENING==="1"?[[0,51],[8,52]]:[[0,51],[1,52]]);
  for(let i=0;i<2;i++){assert(initial[i].state.privates.every(q=>initial[i].state.actors.some(t=>t.id===q.profile&&t.owner===i+1)));assert.equal(await pages[i].evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);}
  const actions=[];let round=initial[0].round,steps=0,peaceful=false;
  let generation=manifest.generation;
  const stealthChanges=[];
  if(fiveOpening){
   for(const [i,page] of pages.entries())for(const id of owned[i]){
    if(round&&round.owner!==i+1)continue;
    await page.locator('#replica-actor').selectOption(String(id));
    await page.waitForFunction(id=>{const s=window.coopReplica.get();return s.selectedProfile===id&&s.stealthEnabled&&s.state?.privates?.find(p=>p.profile===id)?.condition?.available===true&&!s.commandBusy&&!s.request&&!document.querySelector('#replica-stealth').disabled;},id,{timeout:30000});
    const before=await view(page),prior=before.state.privates.find(p=>p.profile===id),actor=before.state.actors.find(a=>a.id===id);
    if(prior.condition.stealth===true)continue;
    const prev=before.lastCommand?.requestId??null;await page.locator('#replica-stealth').click();
    await page.waitForFunction(prev=>{const c=window.coopReplica.get().lastCommand;return c&&c.requestId!==prev;},prev,{timeout:120000});
    const reply=(await view(page)).lastCommand;assert.equal(reply.result,'applied');assert.equal(reply.outcome,'complete');assert.equal(reply.generation,before.generation+1);
    await page.waitForFunction(([g,id])=>{const s=window.coopReplica.get();return s.generation===g&&!s.request&&!s.commandBusy&&s.state?.privates?.find(p=>p.profile===id)?.condition?.stealth===true;},[reply.generation,id],{timeout:30000});
    const after=await view(page);assert.equal(after.world,before.world);assert.equal(after.state.privates.find(p=>p.profile===id).ap,prior.ap);assert.equal(after.state.actors.find(a=>a.id===id).grid,actor.grid);
    generation=reply.generation;stealthChanges.push({profile:id,slot:i+1,action:round?'combat-stealth-on':'battle-stealth-on',generation,desired:true});
    console.log('Original own stealth mode enabled',i+1,id,generation);
   }
   assert.equal(stealthChanges.length,5);
  } else if(process.env.SOURCREAM_COOP_INTEGRATED_STEALTH_RESUME==="1"){
   for(const [i,s] of initial.entries()){
    assert.equal(s.state.privates.find(p=>p.profile===51+i)?.condition?.stealth,true);
    assert.equal(s.state.privates.find(p=>p.profile===(i?8:0))?.condition?.stealth,false);
   }
   console.log('PASS both original IMP stealth states survived native checkpoint/restart; recruits unchanged');
  } else if(process.env.SOURCREAM_COOP_INTEGRATED_OPTIMIZED_OPENING==="1"){
   const combatStealth=process.env.SOURCREAM_COOP_INTEGRATED_COMBAT_STEALTH==="1";
   if(combatStealth){
    assert(round?.owner>0&&!round.interrupt);
    const wrong=pages[round.owner===1?1:0],w=await view(wrong),id=w.profile;
    await wrong.locator('#replica-actor').selectOption(String(id));
    assert(await wrong.locator('#replica-stealth').isDisabled());
    await wrong.evaluate(o=>window.coopReplica.queueCommand('combat-stealth-off',o),{turnEncounter:w.round.encounter,turnRound:w.round.round,turnIndex:w.round.index,turnGeneration:w.generation,turnInterrupt:w.round.interrupt});
    await wrong.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:20000});assert.equal((await view(wrong)).lastCommand.result,'forbidden');
    console.log('PASS original own stealth denied outside current turn');
   }
   for(const [i,page] of (combatStealth?[...pages.entries(),...pages.entries()]:pages.entries())){
    if(round&&round.owner!==i+1)continue;
    const id=51+i;
    await page.locator('#replica-actor').selectOption(String(id));
    await page.waitForFunction(id=>{const s=window.coopReplica.get();return s.selectedProfile===id&&s.stealthEnabled&&s.state?.privates?.find(p=>p.profile===id)?.condition?.available===true&&!s.commandBusy&&!s.request&&!document.querySelector('#replica-stealth').disabled;},id,{timeout:30000});
    const before=await view(page),prior=before.state.privates.find(p=>p.profile===id),actor=before.state.actors.find(a=>a.id===id);
    assert.equal(typeof prior.condition.stealth,'boolean');
    // Real authenticated request with the other player's profile must be rejected.
    const action=(before.round?'combat-':'battle-')+'stealth-'+(prior.condition.stealth?'off':'on');
    const key=before.round?{turnEncounter:before.round.encounter,turnRound:before.round.round,turnIndex:before.round.index,turnGeneration:before.generation,turnInterrupt:before.round.interrupt}:{turnGeneration:before.generation};
    await page.evaluate(o=>window.coopReplica.queueCommand(o.action,o.key),{action,key:{...key,actor:52-i}});
    await page.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:20000});assert.equal((await view(page)).lastCommand.result,'forbidden');
    await page.evaluate(()=>window.coopReplica.dropReply());
    await page.locator('#replica-stealth').click();
    await page.locator('#replica-reconnect').waitFor({timeout:125000});await page.locator('#replica-reconnect').click();
    await page.locator('#replica-retry').waitFor({timeout:40000});await page.locator('#replica-retry').click();
    await page.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:120000});
    const reply=(await view(page)).lastCommand;assert.equal(reply.result,'applied');assert.equal(reply.outcome,'complete');assert.equal(reply.generation,before.generation+1);
    await Promise.all(pages.map(p=>p.waitForFunction(g=>{const t=window.coopReplica.get();return t.generation===g&&!t.commandBusy&&!t.request&&t.state;},reply.generation,{timeout:30000})));
    await page.waitForFunction(([id,want])=>window.coopReplica.get().state.privates.find(p=>p.profile===id)?.condition?.stealth===want,[id,!prior.condition.stealth],{timeout:30000});
    const after=await view(page),now=after.state.privates.find(p=>p.profile===id);assert.equal(now.ap,prior.ap);assert.equal(after.world,before.world);assert.equal(after.state.actors.find(a=>a.id===id).grid,actor.grid);
    assert(!(await view(pages[1-i])).state.privates.some(p=>p.profile===id));
    generation=reply.generation;stealthChanges.push({profile:id,slot:i+1,action,generation,desired:now.condition.stealth});
    console.log('PASS original own stealth toggle, peer rejected, lost confirmation retried',id,now.condition.stealth,generation);
   }
   assert(stealthChanges.length>0);if(combatStealth){assert.equal(stealthChanges.length,2);assert.equal(stealthChanges[0].desired,false);assert.equal(stealthChanges[1].desired,true);}
  }
  for(const offset of (process.env.SOURCREAM_COOP_INTEGRATED_STEALTH_ONLY==="1"?[]:[2,4,6,8,10,12,16,20])){
   if(round||peaceful)break;
   for(const [i,page] of pages.entries()){
    if(round||peaceful)break;
    for(const id of owned[i]){
     const before=await view(page);if(before.round){round=before.round;break;}if(!before.hostile){peaceful=true;generation=before.generation;break;}
     await page.locator('#replica-actor').selectOption(String(id));
     await page.locator('#canvas').scrollIntoViewIfNeeded();
     await page.waitForFunction(id=>{const s=window.coopReplica.get();return s.selectedProfile===id&&s.lastDraw&&s.state&&s.lastDraw.rev===s.state.rev&&s.lastDraw.x===s.camera.x&&s.lastDraw.y===s.camera.y&&!s.request&&!s.commandBusy;},id,{timeout:15000});

     const state=await view(page),actor=state.state.actors.find(x=>x.id===id&&x.owner===i+1);assert(actor);
     for(const [dx,dy] of [[0,offset],[offset,0],[-offset,0],[0,-offset],[offset,offset],[-offset,offset]]){
      const x=actor.grid%160+dx,y=Math.floor(actor.grid/160)+dy,g=y*160+x;if(x<1||x>=159||y<1||y>=159||state.state.actors.some(t=>t.grid===g))continue;
      // Original viewport grid transform; only choose a destination actually
      // visible on the player's own renderer (no hidden map/entities).
      const position=await page.evaluate(grid=>{const n=Module._sc13ReplicaV2GridScreen(grid);if(n<0)return null;const c=document.querySelector('#canvas'),r=c.getBoundingClientRect();const x=r.left+(n>>>16)*r.width/c.width,y=r.top+(n&65535)*r.height/c.height;return document.elementFromPoint(x,y)===c?{x,y}:null;},g);
      if(!position)continue;
      const previous=(await view(page)).lastCommand?.requestId??null;
      await page.mouse.click(position.x,position.y);
      try{await page.waitForFunction(prev=>{const s=window.coopReplica.get();return s.request||s.lastCommand&&s.lastCommand.requestId!==prev;},previous,{timeout:5000});}
      catch(e){if(e.name!=='TimeoutError')throw e;console.log('No map command dispatched; trying another visible destination',i+1,id);continue;}
      await page.waitForFunction(prev=>{const c=window.coopReplica.get().lastCommand;return c&&c.requestId!==prev;},previous,{timeout:120000});
      const after=await view(page);assert.equal(after.world,manifest.world);actions.push({player:i+1,profile:id,result:after.lastCommand.result,generation:after.generation});
      console.log('Original map movement, own game actor',i+1,id,after.lastCommand.result,after.generation);
      if(after.round){round=after.round;generation=after.generation;break;}if(!after.hostile){peaceful=true;generation=after.generation;break;}
      if(after.lastCommand.result==='applied'){steps++;generation=after.generation;break;}
     }
     if(round||peaceful)break;
    }
   }
  }
  // The actual original engine must have triggered a round; the test does
  // not create a combat, set initiative or change the campaign clock.
  if(!round){
   assert(generation>manifest.generation,'No original opening progression');
   await Promise.all(pages.map(page=>page.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&!s.request&&!s.commandBusy;},generation,{timeout:30000})));
   const final=await Promise.all(pages.map(view));assert(final.every(s=>s.world===manifest.world));
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation,epoch:final[0].epoch,world:manifest.world,initialRound:false,steps,actions,stealthChanges,owned,round:null,states:final}));
   console.log(peaceful?'Original game sector no longer hostile; inspect original strategic/quest state after resume':'PARTIAL original opening progressed, natural round not yet reached; save for continuation',generation);return;
  }
  await Promise.all(pages.map(page=>page.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.round;},generation,{timeout:30000})));
  const final=await Promise.all(pages.map(view));assert.deepEqual(final[0].round,final[1].round);
  const playerTurns=final[0].round.order.filter(x=>x.kind===1);assert.equal(playerTurns.filter(x=>x.id===1).length,1);assert.equal(playerTurns.filter(x=>x.id===2).length,1);
  // Public order deliberately excludes the hidden count/agility fields.
  assert(final[0].round.order.every(t=>Object.keys(t).sort().join(',')==='id,kind'));assert(final.every(s=>s.world===manifest.world));
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation,epoch:final[0].epoch,world:manifest.world,initialRound:!!initial[0].round,steps,actions,stealthChanges,owned,round:final[0].round,states:final}));
  console.log('PASS natural original round with two independent two-merc teams',JSON.stringify({generation,steps,round:final[0].round}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
