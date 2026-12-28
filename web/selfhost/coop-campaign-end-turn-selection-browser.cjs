const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=[];for(const username of ['owner','Alice']){const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);pages.push(await ctx.newPage());}
  await Promise.all(pages.map(async page=>{await page.goto(base+'/coop');await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});await page.getByText(/Ligados: 2\/2/).waitFor();}));
  const view=p=>p.evaluate(()=>window.coopReplica.get()),initial=await Promise.all(pages.map(view));assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&s.round&&!s.error));
  const owner=initial[0].round.owner,page=pages[owner-1];assert(page);
  const candidate=(await view(page)).state.privates.find(p=>p.life>0&&p.life<15&&p.condition?.collapsed);assert(candidate,'Original owned incapacitated actor required');
  await page.locator('#replica-actor').selectOption(String(candidate.profile));
  await page.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,candidate.profile,{timeout:15000});
  const before=await view(page);assert.equal(before.generation,manifest.generation);assert.equal(before.round.owner,owner);
  // Ending a player's turn is deliberately not a mercenary action.
  assert(await page.locator('#replica-end-turn').isEnabled());
  await page.locator('#replica-end-turn').click();await page.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:125000});
  const after=await view(page);assert.equal(after.lastCommand.result,'applied');assert.equal(after.generation,before.generation+1);assert.equal(after.world,before.world);
  assert(!after.round||after.round.owner!==owner||after.round.round>before.round.round||after.round.index!==before.round.index);
  await Promise.all(pages.map(p=>p.waitForFunction(g=>window.coopReplica.get().generation===g,after.generation,{timeout:30000})));
  const final=await Promise.all(pages.map(view));assert(final.every(s=>s.world===manifest.world));
  const proof={id:after.lastCommand.requestId,actor:candidate.profile,owner,life:candidate.life,before:before.generation,generation:after.generation};
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:proof.generation,epoch:final[0].epoch,world:manifest.world,proof,states:final}));
  console.log('PASS original player end-turn independent of selected incapacitated own mercenary',JSON.stringify(proof));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
