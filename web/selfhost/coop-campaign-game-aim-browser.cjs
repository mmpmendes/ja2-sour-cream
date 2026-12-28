const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=[];for(const username of ['owner','Alice']){const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);pages.push(await ctx.newPage());}
  await Promise.all(pages.map(async page=>{await page.goto(base+'/coop');await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});await page.getByText(/Ligados: 2\/2/).waitFor();}));
  const view=p=>p.evaluate(()=>window.coopReplica.get()),initial=await Promise.all(pages.map(view));assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&s.round&&s.gameAimEnabled&&!s.error));
  const owner=initial[0].round.owner,page=pages[owner-1];assert(page);
  const own=s=>s.state.privates.filter(p=>p.life>=15&&p.ap>0&&p.condition?.available&&p.condition.gameRounds>0).sort((a,b)=>b.ap-a.ap);
  const contacts=s=>s.state.actors.filter(t=>t.owner===0&&(t.team===1||t.team===2));
  let proof=null;
  for(const candidate of own(await view(page))){
   const current=await view(page);if(current.round?.owner!==owner)break;
   await page.locator('#replica-actor').selectOption(String(candidate.profile));
   const s=await view(page),selected=s.state.privates.find(p=>p.profile===candidate.profile);
   if(!selected||!contacts(s).length)continue;
   const target=contacts(s)[0],key={turnEncounter:s.round.encounter,turnRound:s.round.round,turnIndex:s.round.index,turnGeneration:s.generation,turnInterrupt:s.round.interrupt};
   // Negative API input from the player's own visible game action: a
   // refinement value outside the original game's range is rejected.
   await page.evaluate(({t,k})=>window.coopReplica.queueCommand('combat-contact',{grid:t.grid,contactId:t.id,gameAim:5,...k}),{t:target,k:key});
   await page.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:30000});
   const invalid=await view(page);assert.equal(invalid.lastCommand.result,'invalid');assert.equal(invalid.generation,s.generation);
   await page.locator('#replica-contact').selectOption(String(target.id));await page.locator('#replica-game-aim').selectOption('1');assert(await page.locator('#replica-contact-use').isEnabled());
   const before=await view(page);
   await page.locator('#replica-contact-use').click();await page.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:120000});
   const after=await view(page);assert(after.world===manifest.world);
   console.log('Original game option',owner,candidate.profile,after.lastCommand.result,after.lastCommand.outcome,after.generation);
   if(after.lastCommand.result==='applied'&&after.lastCommand.outcome==='complete'){
    const original={epoch:before.epoch,rev:before.state.rev,actor:candidate.profile,requestId:after.lastCommand.requestId,grid:target.grid,contactId:target.id,gameAim:1,...key};
    // Same request ID with another game option must conflict, not execute.
    await page.evaluate(r=>window.coopReplica.queueCommand('combat-contact',{...r,gameAim:2}),original);
    await page.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:30000});
    const conflict=await view(page);assert.equal(conflict.lastCommand.result,'conflict');assert.equal(conflict.generation,after.generation);
    // Exact replay returns the same committed result with no new action.
    await page.evaluate(r=>window.coopReplica.queueCommand('combat-contact',r),original);
    await page.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:30000});
    const replay=await view(page);assert.equal(replay.lastCommand.result,'applied');assert.equal(replay.lastCommand.generation,after.generation);assert.equal(replay.generation,after.generation);
    proof={id:original.requestId,actor:original.actor,owner,level:1,before:before.generation,generation:after.generation};break;
   }
  }
  assert(proof,'No original visible game action with explicit game option completed');
  await Promise.all(pages.map(p=>p.waitForFunction(g=>window.coopReplica.get().generation===g,proof.generation,{timeout:30000})));
  const final=await Promise.all(pages.map(view));assert(final.every(s=>s.world===manifest.world));
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:proof.generation,epoch:final[0].epoch,world:manifest.world,proof,states:final}));
  console.log('PASS original game UI option and exact request replay/conflict',JSON.stringify(proof));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
