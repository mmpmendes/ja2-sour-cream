const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=[];for(const username of ['owner','Alice']){const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);pages.push(await ctx.newPage());}
  await Promise.all(pages.map(async page=>{await page.goto(base+'/coop');await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});await page.getByText(/Ligados: 2\/2/).waitFor();}));
  const view=p=>p.evaluate(()=>window.coopReplica.get()),initial=await Promise.all(pages.map(view));assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&s.round&&s.pathStopEnabled&&!s.error));
  const owner=initial[0].round.owner,page=pages[owner-1],peer=pages[owner===1?1:0];assert(page&&initial.every(x=>x.pathStopEnabled));
  const candidate=(await view(page)).state.privates.find(p=>p.condition?.pausedMove);assert(candidate,'Original suspended path required');
  await page.locator('#replica-actor').selectOption(String(candidate.profile));await page.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,candidate.profile,{timeout:15000});
  const before=await view(page),actor=before.state.actors.find(x=>x.id===candidate.profile&&x.owner===owner),key={turnEncounter:before.round.encounter,turnRound:before.round.round,turnIndex:before.round.index,turnGeneration:before.generation,turnInterrupt:before.round.interrupt};
  assert.equal(candidate.condition.available,false);assert(await page.locator('#replica-stop-path').isEnabled());assert(await peer.locator('#replica-stop-path').isHidden()||await peer.locator('#replica-stop-path').isDisabled());
  // The other authenticated account cannot cancel this actor's movement.
  await peer.evaluate(k=>window.coopReplica.queueCommand('combat-stop-path',k),key);await peer.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:30000});
  const denied=await view(peer);assert.equal(denied.lastCommand.result,'forbidden');assert.equal(denied.generation,before.generation);
  await page.locator('#replica-stop-path').click();await page.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:125000});
  const after=await view(page);assert.equal(after.lastCommand.result,'applied');assert.equal(after.lastCommand.outcome,'complete');assert.equal(after.generation,before.generation+1);assert.equal(after.world,before.world);
  await page.waitForFunction(id=>{const s=window.coopReplica.get(),p=s.state?.privates?.find(x=>x.profile===id);return p?.condition?.pausedMove===false&&p.condition.available===true;},candidate.profile,{timeout:30000});
  const settled=await view(page),p=settled.state.privates.find(x=>x.profile===candidate.profile),a=settled.state.actors.find(x=>x.id===candidate.profile&&x.owner===owner);assert.equal(p.ap,candidate.ap);assert.equal(a.grid,actor.grid);assert.equal(a.height,actor.height);assert(await page.locator('#replica-stop-path').isHidden());
  const orig={epoch:before.epoch,rev:before.state.rev,actor:candidate.profile,requestId:after.lastCommand.requestId,...key};await page.evaluate(r=>window.coopReplica.queueCommand('combat-stop-path',r),orig);await page.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:30000});
  const replay=await view(page);assert.equal(replay.lastCommand.result,'applied');assert.equal(replay.generation,after.generation);assert.equal(replay.lastCommand.outcome,'complete');
  // New request after cancelling has no path to cancel.
  await page.evaluate(k=>window.coopReplica.queueCommand('combat-stop-path',k),{...key,turnGeneration:after.generation});await page.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:30000});
  const repeat=await view(page);assert.equal(repeat.lastCommand.result,'unavailable');assert.equal(repeat.generation,after.generation);
  await peer.waitForFunction(g=>window.coopReplica.get().generation===g,after.generation,{timeout:30000});
  const final=await Promise.all(pages.map(view));assert(final.every(s=>s.world===manifest.world));
  const proof={id:orig.requestId,owner,actor:candidate.profile,before:before.generation,generation:after.generation,ap:candidate.ap,grid:actor.grid};
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:proof.generation,epoch:final[0].epoch,world:manifest.world,proof,states:final}));
  console.log('PASS original paused path explicit cancellation, no AP/grid change, other owner rejected, replay safe',JSON.stringify(proof));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
