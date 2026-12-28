const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const path='/api/coop/campaigns/'+manifest.cid;
  const players=[];for(const [i,username] of ['owner','Alice'].entries()){
   const ctx=await browser.newContext({viewport:{width:1080,height:840}}),auth=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});assert.equal(auth.status(),200);
   players.push({ctx,id:(await auth.json()).id,page:await ctx.newPage(),slot:i+1,latest:null});
  }
  const [a,b]=players,headers=p=>({Origin:base,'X-SourCream-Sync':'1','X-SourCream-Account':p.id});
  const get=async(p,part)=>{const r=await p.ctx.request.get(base+path+part,{headers:headers(p)});assert.equal(r.status(),200);return r.json();};
  const post=async(p,payload)=>{const r=await p.ctx.request.post(base+path+'/manual-saves',{headers:headers(p),data:{requestId:randomUUID().replaceAll('-',''),...payload}});assert.equal(r.status(),200);return r.json();};
  const poll=async(fn,ms=30000)=>{const end=Date.now()+ms;while(Date.now()<end){const v=await fn();if(v)return v;await sleep(250);}throw Error('Timed out waiting for archive restore');};
  const lobby=async p=>{p.latest=null;await p.page.goto(base+'/coop');p.page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(Number.isInteger(d.generation))p.latest=d;}catch{}}));await p.page.locator('article').filter({has:p.page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();};
  const ready=g=>poll(()=>players.every(p=>p.latest?.generation===g&&p.latest.manualReady&&p.latest.manualVotersPresent&&p.latest.online===p.latest.required),60000);
  await Promise.all(players.map(lobby));await ready(manifest.generation);
  const old=await get(a,'/manual-saves'),archive=old.saves.find(s=>s.kind==='archive');assert(archive?.compatible&&old.saves.length===2);
  const wallets=await Promise.all(players.map(p=>get(p,'/economy')));
  // A proposal bound to an exact generation cannot silently survive a new
  // accepted personal transaction. No authorization from the past is reused.
  await a.page.locator('#manual-select').selectOption(archive.id);await a.page.locator('#manual-propose').click();
  const staleBallot=await poll(async()=> (await get(b,'/manual-saves')).ballots.find(x=>x.status==='pending'));
  await a.page.getByLabel('Destino da transferência').selectOption('2');
  await a.page.getByLabel('Montante da transferência').fill('1');await a.page.getByRole('button',{name:'Transferir',exact:true}).click();
  await a.page.locator('#wallet-result').getByText('Transferência confirmada.',{exact:true}).waitFor();
  let generation=manifest.generation+1;await ready(generation);const epoch=a.latest.epoch;
  assert.equal((await post(b,{action:'vote',epoch,generation,ballotId:staleBallot.id,approve:true})).result,'stale');
  assert.equal((await get(a,'/economy')).personal,wallets[0].personal-1);
  // All two players vote concurrently through the two independent browsers.
  await a.page.locator('#manual-select').selectOption(archive.id);await a.page.locator('#manual-propose').click();
  await Promise.all(players.map(p=>p.page.locator('#manual-yes').waitFor({state:'visible'})));
  await Promise.all(players.map(p=>p.page.locator('#manual-yes').click()));
  const loaded=await poll(async()=>{const s=await get(a,'/manual-saves');return s.ballots.find(x=>x.status==='applied'&&x.resultGeneration===generation+1)?s:null;});
  const ballot=loaded.ballots.find(x=>x.status==='applied'&&x.resultGeneration===generation+1);
  assert(ballot.voters.every(v=>v.vote===true));assert(loaded.saves.length===3&&loaded.saves.some(s=>s.id===archive.id));
  generation++;await sleep(2000);await Promise.all(players.map(lobby));await ready(generation);
  assert(a.latest.epoch>epoch&&a.latest.world===archive.world&&b.latest.world===archive.world);
  const finalWallets=await Promise.all(players.map(p=>get(p,'/economy')));
  assert.equal(finalWallets[0].personal,wallets[0].personal-100);assert.equal(finalWallets[1].personal,wallets[1].personal+100);
  assert.equal(finalWallets[0].treasury,wallets[0].treasury);assert.equal(finalWallets[1].treasury,wallets[1].treasury);
  // Replaying the old vote after the original worker has restarted must not
  // create a fourth save or another generation.
  assert.equal((await post(b,{action:'vote',epoch,generation:generation-1,ballotId:ballot.id,approve:true})).result,'stale');
  const end=await get(b,'/manual-saves');assert.equal(end.generation,generation);assert.equal(end.saves.length,3);
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation,epoch:a.latest.epoch,world:archive.world,archive,ballot,staleBallot,wallets,finalWallets}));
  console.log('PASS archived original timeline restored by concurrent votes; stale proposal/replay rejected',JSON.stringify({generation,epoch:a.latest.epoch,world:archive.world}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
