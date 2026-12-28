const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=[];for(const username of ['owner','Alice']){const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);pages.push(await ctx.newPage());}
  await Promise.all(pages.map(async page=>{await page.goto(base+'/coop');await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(()=>{const s=window.coopReplica?.get();return !!s&&(!!s.error||!!s.engineReady&&s.epoch>0);},{},{timeout:150000});}));
  await Promise.all(pages.map(p=>p.getByText(/Ligados: 2\/2/).waitFor({timeout:60000})));
  const [a,b]=pages,view=p=>p.evaluate(()=>window.coopReplica.get());await b.waitForFunction(()=>!!window.coopReplica.get().lastDraw,{},{timeout:30000});
  await Promise.all(pages.map(p=>p.waitForFunction(m=>{const s=window.coopReplica.get();return s.generation===m.generation&&s.world===m.world&&!s.hostile&&!s.round&&!s.error;},manifest,{timeout:30000})));
  const initial=await Promise.all(pages.map(view));assert.equal(initial[0].state,null);assert(initial[1].state.privates.length===2);
  // The clue is the first player's own last displayed living IMP position
  // and inventory. No corpse/ground or hidden state is read from the save.
  const memory=JSON.parse(fs.readFileSync(process.env.SOURCREAM_COOP_INTEGRATED_LETTER_MEMORY,'utf8'));
  const previous=memory.states.find(s=>s.view===1),remembered=previous.state.actors.find(x=>x.owner===1&&x.id===51);assert(remembered&&previous.state.privates.find(p=>p.profile===51&&p.inventory.some(i=>i.item===227)));
  const clue='Última posição conhecida de Alpha: '+remembered.grid+'. Levava a carta para Miguel.';
  for(const p of pages){await p.locator('#replica-comms').click();await p.getByText('Canal ativo',{exact:true}).waitFor({timeout:15000});}
  await a.locator('#chat-input').fill(clue);await a.locator('#chat-send').click();await b.locator('#chat-log').getByText(clue,{exact:true}).waitFor({timeout:15000});
  for(const p of pages)await p.locator('.chat-close').click();
  assert((await view(b)).generation===manifest.generation);
  const candidate=initial[1].state.privates.find(p=>p.life>=15&&p.profile===1)??initial[1].state.privates.find(p=>p.life>=15);assert(candidate);
  await b.locator('#replica-actor').selectOption(String(candidate.profile));await b.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,candidate.profile,{timeout:15000});
  const actions=[];let found=null;
  const verify=async(before,label)=>{await b.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:120000});const s=await view(b);assert.equal(s.world,manifest.world);if(s.lastCommand.result==='applied')assert.equal(s.generation,before.generation+1);actions.push({kind:label,before:before.generation,after:s.generation,result:s.lastCommand.result});console.log('Original campaign letter search',label,s.lastCommand.result,s.generation);return s;};
  const target=remembered.grid,spots=[target,target-1,target+1,target-160,target+160,target-161,target+161,target-159,target+159];
  for(const grid of spots){
   let s=await view(b);if(!s.state||s.hostile)break;
   const actor=s.state.actors.find(x=>x.id===candidate.profile&&x.owner===2);if(!actor)break;
   if(actor.grid!==grid){await b.locator('#replica-grid').fill(String(grid));await b.locator('#replica-walk').click();s=await verify(s,'walk to shared last-known location');if(s.lastCommand.result!=='applied')continue;}
   const now=s.state.actors.find(x=>x.id===candidate.profile&&x.owner===2);
   const letter=s.state.ground.find(g=>g.item===227&&g.count===1&&g.grid===now.grid);
   if(!letter)continue;
   const empty=await b.locator('#replica-pickup-pocket option').first().getAttribute('value');assert(empty);
   await b.locator('#replica-ground').selectOption(String(letter.id));await b.locator('#replica-pickup-pocket').selectOption(empty);assert(await b.locator('#replica-pickup').isEnabled());
   const before=s;s=await verifyAfterPickup(b,before,verify);
   if(s.lastCommand.result==='applied'){
    const own=s.state.privates.find(p=>p.profile===candidate.profile);assert.equal(own.inventory.filter(i=>i.item===227).reduce((n,i)=>n+i.count,0),1);assert(!s.state.ground.some(g=>g.id===letter.id));
    found={id:s.lastCommand.requestId,profile:candidate.profile,generation:s.generation};break;
   }
  }
  async function verifyAfterPickup(page,before,check){await page.locator('#replica-pickup').click();return check(before,'collect original quest letter');}
  const finalB=await view(b);await a.waitForFunction(g=>window.coopReplica.get().generation===g,finalB.generation,{timeout:30000});const final=await Promise.all(pages.map(view));assert(final.every(s=>s.world===manifest.world));
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:finalB.generation,epoch:finalB.epoch,world:manifest.world,found,clue,actions,states:final}));
  console.log(found?'PASS original letter found and collected through normal player actions':'Original letter not seen at searched shared location; no reconstruction',JSON.stringify({generation:finalB.generation,found}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
