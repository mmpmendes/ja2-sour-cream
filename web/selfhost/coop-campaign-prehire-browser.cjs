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
   peers.push({ctx,id:(await auth.json()).id,page:await ctx.newPage(),slot:i+1,latest:null,roster:null,revision:-1});
  }
  const [a,b]=peers,headers=p=>({Origin:base,'X-SourCream-Sync':'1','X-SourCream-Account':p.id});
  const get=async(p,part)=>{const r=await p.ctx.request.get(base+path+part,{headers:headers(p)});assert.equal(r.status(),200);return r.json();};
  const poll=async(fn,ms=30000)=>{const end=Date.now()+ms;while(Date.now()<end){const v=await fn();if(v)return v;await sleep(250);}throw Error('Timed out waiting for original prehire campaign');};
  const lobby=async p=>{p.latest=null;p.roster=null;p.revision=-1;await p.page.goto(base+'/coop');p.page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(!Number.isInteger(d.generation))return;if(d.rosterPending){p.roster=null;p.revision=-1;}if(Array.isArray(d.roster)){p.roster=d.roster;p.revision=d.rosterRevision;}p.latest=d;}catch{}}));await p.page.locator('article').filter({has:p.page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();};
  const ready=g=>poll(()=>peers.every(p=>p.latest?.generation===g&&p.latest.manualReady&&p.latest.manualVotersPresent&&p.latest.online===p.latest.required),60000);
  await Promise.all(peers.map(lobby));await ready(manifest.generation);
  const initial=await get(a,'/manual-saves'),start=initial.saves.find(s=>s.generation===0&&s.kind==='manual');
  assert(start?.compatible&&start.world<manifest.world);
  await a.page.locator('#manual-select').selectOption(start.id);await a.page.locator('#manual-propose').click();
  await Promise.all(peers.map(p=>p.page.locator('#manual-yes').waitFor({state:'visible'})));
  await Promise.all(peers.map(p=>p.page.locator('#manual-yes').click()));
  const loaded=await poll(async()=> {const d=await get(a,'/manual-saves');return d.ballots.find(x=>x.status==='applied')?d:null;});
  let generation=manifest.generation+1;assert(loaded.ballots.some(x=>x.resultGeneration===generation));
  await sleep(2000);await Promise.all(peers.map(lobby));await ready(generation);
  assert(peers.every(p=>p.latest.world===start.world&&p.latest.scene===1));
  console.log('Original before arrival restored by both players',generation,start.world);
  const hires=[];
  for(const p of peers){
   const page=p.page,merc=page.getByLabel('Mercenário AIM',{exact:true}),duration=page.getByLabel('Duração do contrato',{exact:true}),gear=page.getByLabel('Comprar equipamento',{exact:true}),buy=page.getByRole('button',{name:'Contratar',exact:true});
   await page.waitForFunction(()=>document.querySelector('#wallet-balances')?.textContent.includes('Saldo pessoal: $15750'),null,{timeout:30000});
   if(hires.length)await merc.locator(`option[value="${hires[0].profile}"]:disabled`).waitFor({state:'attached',timeout:20000});
   await duration.selectOption('7');
   const options=await merc.locator('option:not([disabled])').evaluateAll(xs=>xs.map(x=>({profile:Number(x.value),name:x.textContent})));
   let chosen;for(const opt of options){await merc.selectOption(String(opt.profile));if(await gear.isDisabled())continue;await gear.check();const quote=await page.locator('#aim-quote').textContent(),price=Number(quote.match(/Cotação: \$(\d+)/)?.[1]);if(price>0&&price<=10000){chosen={...opt,price};break;}}
   assert(chosen&&!hires.some(h=>h.profile===chosen.profile));await buy.click();
   await page.waitForFunction(()=>document.querySelector('#aim-result')?.textContent==='Contratação confirmada.',null,{timeout:120000});
   generation++;await ready(generation);hires.push({...chosen,slot:p.slot,generation});
   assert.equal((await get(p,'/economy')).personal,15750-chosen.price);
   console.log('Original before-arrival hiring',JSON.stringify(hires.at(-1)));
  }
  const speed=p=>p.page.getByLabel('Velocidade estratégica',{exact:true});
  await Promise.all(peers.map(p=>speed(p).selectOption('4')));
  let arrival=null,lastLog=0,chosenAgain=0;const until=Date.now()+240000;
  while(Date.now()<until){
   const ss=peers.map(p=>p.latest);if(ss.some(x=>x?.phase==='failed'))throw Error('Original engine failed');
   const complete=peers.every(p=>p.latest?.generation>generation&&p.latest.phase==='paused'&&p.roster&&p.revision===p.latest.rosterRevision&&p.roster.some(r=>r.kind==='imp'&&r.assignment<20&&r.group>0)&&p.roster.some(r=>r.kind==='aim'&&r.assignment<20&&r.group>0));
   if(complete){arrival=peers.map(p=>({slot:p.slot,world:p.latest.world,generation:p.latest.generation,scene:p.latest.scene,encounter:p.latest.encounter,roster:p.roster}));break;}
   if(ss.every(x=>x?.phase==='paused'&&x.generation>generation&&x.effectiveSpeed===0&&x.scene===1)&&chosenAgain<2){chosenAgain++;await Promise.all(peers.map(p=>speed(p).selectOption('4')));}
   if(Date.now()-lastLog>10000){lastLog=Date.now();console.log('Opening original arrivals',JSON.stringify(peers.map(p=>({slot:p.slot,phase:p.latest?.phase,world:p.latest?.world,gen:p.latest?.generation,roster:p.roster?.map(x=>[x.kind,x.assignment,x.group])}))));}
   await sleep(150);
  }
  await Promise.all(peers.map(async p=>{if(await speed(p).isEnabled())await speed(p).selectOption('0');}));
  assert(arrival,'Both IMPs and both recruited mercenaries did not all arrive');
  assert(arrival.every(p=>p.roster.length===2&&p.roster.every(r=>r.slot===p.slot)));
  // The roster can arrive in the same native publication as a new
  // checkpoint. Wait for both PUBLIC generation acknowledgements rather
  // than the initial captured roster frame; opening hold is allowed.
  const finalDeadline=Date.now()+35000;let lastGen=0;
  while(Date.now()<finalDeadline){
   const ss=peers.map(p=>p.latest);
   if(ss.every(x=>x&&x.generation>generation&&x.online===x.required&&!x.permit&&x.effectiveSpeed===0&&x.phase!=='failed')&&ss[0].generation===ss[1].generation&&ss[0].world===ss[1].world&&peers.every(p=>p.roster&&p.revision===p.latest.rosterRevision&&p.roster.length===2&&p.roster.every(r=>r.group>0&&r.assignment<20))){lastGen=ss[0].generation;break;}
   await sleep(250);
  }
  console.log('Settled opening public state',JSON.stringify(peers.map(p=>({slot:p.slot,generation:p.latest?.generation,phase:p.latest?.phase,world:p.latest?.world,manualReady:p.latest?.manualReady,permit:p.latest?.permit,speed:p.latest?.effectiveSpeed,scene:p.latest?.scene,encounter:p.latest?.encounter,revision:p.revision}))));
  assert(lastGen>generation,'Opening arrival acknowledgement not settled');
  arrival=peers.map(p=>({slot:p.slot,world:p.latest.world,generation:p.latest.generation,scene:p.latest.scene,encounter:p.latest.encounter,roster:p.roster}));

  const wallets=await Promise.all(peers.map(p=>get(p,'/economy')));
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:lastGen,epoch:a.latest.epoch,world:a.latest.world,arrival,hires,wallets,start}));
  console.log('PASS original four-merc opening arrival with two individually owned squads',JSON.stringify({generation:lastGen,world:a.latest.world,hires:hires.map(h=>h.profile)}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
