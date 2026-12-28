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
  try{await Promise.all(pages.map(p=>p.waitForFunction(m=>{const s=window.coopReplica.get();return s.generation===m.generation&&s.world===m.world&&s.round?.owner===2&&!s.error;},manifest,{timeout:30000})));}catch(e){console.log('Withdrawal resumed diagnostic',JSON.stringify((await Promise.all(pages.map(view))).map(s=>({view:s.view,epoch:s.epoch,generation:s.generation,world:s.world,round:s.round,hostile:s.hostile,error:s.error,state:s.state!==null,lastDraw:s.lastDraw}))));throw e;}
  const initial=await Promise.all(pages.map(view));assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&s.round?.owner===2&&!s.error));assert.equal(initial[0].state,null);assert(initial[1].state.privates.length===2);
  assert(await a.locator('#replica-squad-cards').isHidden());assert.equal(await a.locator('#replica-inventory').textContent(),'');
  await a.locator('#replica-observe').selectOption('2');
  await a.waitForFunction(()=>{const s=window.coopReplica.get();return s.observeSlot===2&&!!s.observedFrame&&s.lastDraw?.observed===2;},{},{timeout:30000});
  const watched=await view(a);assert.equal(watched.state,null);assert(!('privates' in watched.observedFrame));assert(await a.locator('#replica-squad-cards').isHidden());assert.equal(await a.locator('#replica-inventory').textContent(),'');
  const beforeCamera=(await view(b)).camera;const draw=watched.lastDraw.seq;await a.locator('#pan-right').click();await a.waitForFunction(seq=>window.coopReplica.get().lastDraw?.seq>seq,draw,{timeout:15000});assert.deepEqual((await view(b)).camera,beforeCamera);
  console.log('PASS out-of-sector ally observation, independent camera, no private inventory');
  // Use the ordinary return-to-lobby flow rather than a second socket
  // for the same account. The active ally remains in the tactical view.
  let roster=null,last=null;
  a.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(d.epoch!==manifest.epoch+1)return;if(Array.isArray(d.roster))roster=d.roster;if(d.generation>=manifest.generation&&roster&&d.online===d.required&&!d.rosterPending)last={world:d.world,generation:d.generation,observer:d.observer,round:d.round,roster};}catch{}}));
  await a.locator('#replica-exit').click();await a.waitForURL('**/coop');
  await a.locator('article').filter({has:a.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();
  try{await a.locator('#own-roster [data-profile="0"]').waitFor({timeout:60000});}
  catch(e){console.log('Strategic roster diagnostic',JSON.stringify({phase:await a.locator('#session-phase').textContent().catch(()=>null),wallet:await a.locator('#wallet-balances').textContent().catch(()=>null),checkpoint:await a.locator('#session-checkpoint').textContent().catch(()=>null),last:last&&{world:last.world,generation:last.generation,observer:last.observer,round:last.round,own:last.roster.map(m=>({profile:m.profile,state:m.state,slot:m.slot}))}}));throw e;}
  for(let n=0;n<100&&!last;n++)await a.waitForTimeout(100);
  assert(last&&last.world===manifest.world&&last.observer===false&&last.round.owner===2);assert(last.roster.every(m=>m.slot===1));
  const member=last.roster.find(m=>m.profile===0);assert(member&&member.state==='active'&&(member.between||member.x!==9||member.y!==1));
  const route={profile:member.profile,slot:member.slot,group:member.group,x:member.x,y:member.y,z:member.z,between:member.between,nextX:member.nextX,nextY:member.nextY};
  assert((await a.locator('#own-roster [data-profile="0"]').textContent()).includes('AIM'));assert.equal((await view(b)).world,manifest.world);
  try{await a.waitForFunction(()=>document.querySelector('#wallet-balances')?.textContent.includes('Saldo pessoal:'),{},{timeout:20000});}
  catch(e){const resp=await a.context().request.get(base+'/api/coop/campaigns/'+manifest.cid+'/economy',{headers:{'X-SourCream-Sync':'1',Origin:base}});console.log('Strategic wallet diagnostic',JSON.stringify({status:resp.status(),ui:await a.locator('#wallet-balances').textContent(),last:last&&{world:last.world,generation:last.generation,observer:last.observer}}));throw e;}
  console.log('PASS withdrawn own roster and confirmed wallet, original strategic clock unchanged',JSON.stringify(route));
  await b.getByText(/Ligados: 2\/2/).waitFor({timeout:30000});
  const before=await view(b),own=before.state.privates.find(p=>p.life>=15);assert(own);await b.locator('#replica-actor').selectOption(String(own.profile));await b.locator('#replica-end-turn').click();await b.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:125000});
  const after=await view(b);assert.equal(after.lastCommand.result,'applied');assert.equal(after.generation,before.generation+1);assert.equal(after.world,before.world);
  for(let n=0;n<100&&last?.generation!==after.generation;n++)await a.waitForTimeout(100);
  assert(last&&last.generation===after.generation&&last.world===manifest.world&&last.observer===false);assert(last.roster.every(m=>m.slot===1));
  const proof={id:after.lastCommand.requestId,owner:2,before:before.generation,generation:after.generation,route};
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:proof.generation,epoch:after.epoch,world:manifest.world,proof,states:[{view:1,world:last.world,generation:last.generation,round:last.round,route},after]}));
  console.log('PASS withdrawn active player private roster, ally observation, independent camera, original remaining turn and frozen clock',JSON.stringify(proof));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
