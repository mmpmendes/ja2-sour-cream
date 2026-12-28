const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const path='/api/coop/campaigns/'+manifest.cid;
  const peers=[];for(const [i,username] of ['owner','Alice'].entries()){
   const ctx=await browser.newContext({viewport:{width:1080,height:840}}),auth=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});assert.equal(auth.status(),200);
   peers.push({ctx,id:(await auth.json()).id,page:await ctx.newPage(),slot:i+1,latest:null});
  }
  const [a,b]=peers,headers=p=>({Origin:base,'X-SourCream-Sync':'1','X-SourCream-Account':p.id});
  const get=async(p,part)=>{const r=await p.ctx.request.get(base+path+part,{headers:headers(p)});assert.equal(r.status(),200);return r.json();};
  const poll=async(fn,ms=30000)=>{const end=Date.now()+ms;while(Date.now()<end){const v=await fn();if(v)return v;await sleep(250);}throw Error('Timed out waiting for combat save state');};
  const lobby=async p=>{p.latest=null;await p.page.goto(base+'/coop');p.page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(Number.isInteger(d.generation))p.latest=d;}catch{}}));await p.page.locator('article').filter({has:p.page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();};
  const ready=g=>poll(()=>peers.every(p=>p.latest?.generation===g&&p.latest.manualReady&&p.latest.manualVotersPresent&&p.latest.online===p.latest.required),60000);
  const tactical=async p=>{await p.page.locator('article').filter({has:p.page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await p.page.locator('#replica-folder').waitFor({timeout:30000});await p.page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await p.page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await p.page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await p.page.locator('#replica-start').click();await p.page.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});await p.page.getByText(/Ligados: 2\/2/).waitFor();};
  const view=p=>p.page.evaluate(()=>window.coopReplica.get());
  await Promise.all(peers.map(lobby));await ready(manifest.generation);
  await Promise.all(peers.map(tactical));const before=await Promise.all(peers.map(view));
  assert(before.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&s.round&&s.hostile&&s.lastDraw&&!s.error));
  assert.deepEqual(before[0].round,before[1].round);
  const own=s=>s.state.actors.filter(v=>v.owner===s.view).map(v=>({id:v.id,grid:v.grid,height:v.height,direction:v.direction})).sort((x,y)=>x.id-y.id);
  await Promise.all(peers.map(lobby));await ready(manifest.generation);
  await a.page.locator('#manual-name').fill('Ronda original em Omerta');await a.page.locator('#manual-save').click();await a.page.locator('#manual-result').getByText('Campanha guardada.',{exact:true}).waitFor();
  const saved=(await get(a,'/manual-saves')).saves.find(s=>s.kind==='manual');assert(saved?.generation===manifest.generation);
  const player=peers.find(p=>p.slot===before[0].round.owner);assert(player);
  await player.page.locator('#end-turn').click();await player.page.locator('#battle-entry-result').getByText('Turno confirmado.',{exact:true}).waitFor({timeout:90000});
  const generation=manifest.generation+1;await ready(generation);assert.notDeepEqual(player.latest.round,before[0].round);
  const endedRound=player.latest.round,epoch=player.latest.epoch;
  await a.page.locator('#manual-select').selectOption(saved.id);await a.page.locator('#manual-propose').click();
  await Promise.all(peers.map(p=>p.page.locator('#manual-yes').waitFor({state:'visible'})));
  await Promise.all(peers.map(p=>p.page.locator('#manual-yes').click()));
  const loaded=await poll(async()=> {const d=await get(a,'/manual-saves');return d.ballots.find(x=>x.status==='applied')?d:null;});assert(loaded.saves.length===2);
  const ballot=loaded.ballots.find(x=>x.status==='applied'),restoredGeneration=generation+1;assert.equal(ballot.resultGeneration,restoredGeneration);
  await sleep(2000);await Promise.all(peers.map(lobby));await ready(restoredGeneration);assert(a.latest.epoch>epoch);
  await Promise.all(peers.map(tactical));const final=await Promise.all(peers.map(view));
  assert(final.every(s=>s.generation===restoredGeneration&&s.world===manifest.world&&s.hostile&&!s.error&&s.lastDraw));
  for(let i=0;i<2;i++){assert.deepEqual(final[i].round,before[i].round);assert.deepEqual(final[i].state.privates,before[i].state.privates);assert.deepEqual(own(final[i]),own(before[i]));}
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:restoredGeneration,epoch:final[0].epoch,world:manifest.world,restoredHash:manifest.hash,ballot,round:before[0].round,endedRound,states:final}));
  console.log('PASS original combat turn, initiative, own health/AP/inventory and position precisely restored by unanimous vote',JSON.stringify({generation:restoredGeneration,epoch:final[0].epoch,round:before[0].round.round}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
