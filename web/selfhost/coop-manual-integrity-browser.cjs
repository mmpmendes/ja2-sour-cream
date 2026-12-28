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
   const ctx=await browser.newContext(),auth=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});assert.equal(auth.status(),200);
   players.push({ctx,id:(await auth.json()).id,page:await ctx.newPage(),slot:i+1,latest:null});
  }
  const [a,b]=players,headers=p=>({Origin:base,'X-SourCream-Sync':'1','X-SourCream-Account':p.id});
  const get=async(p,part)=>{const r=await p.ctx.request.get(base+path+part,{headers:headers(p)});assert.equal(r.status(),200);return r.json();};
  const post=async(p,payload)=>{const r=await p.ctx.request.post(base+path+'/manual-saves',{headers:headers(p),data:{requestId:randomUUID().replaceAll('-',''),epoch:a.latest.epoch,generation:manifest.generation,...payload}});assert.equal(r.status(),200);return r.json();};
  await Promise.all(players.map(async p=>{p.page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(Number.isInteger(d.generation))p.latest=d;}catch{}}));await p.page.goto(base+'/coop');await p.page.locator('article').filter({has:p.page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();}));
  const until=Date.now()+60000;while(Date.now()<until&&!players.every(p=>p.latest?.manualReady&&p.latest.manualVotersPresent&&p.latest.generation===manifest.generation))await sleep(250);
  assert(players.every(p=>p.latest?.manualReady&&p.latest.manualVotersPresent&&p.latest.generation===manifest.generation));
  const initial=await get(a,'/manual-saves'),before=await Promise.all(players.map(p=>get(p,'/economy')));
  const targets=JSON.parse(fs.readFileSync(artifact+'/corrupted-targets.json','utf8'));assert(targets.length===2);
  for(const target of targets){
   assert(initial.saves.some(s=>s.id===target&&s.compatible));
   const proposal=await post(a,{action:'propose',saveId:target});assert.equal(proposal.result,'pending');
   assert.equal((await post(a,{action:'vote',ballotId:proposal.id,approve:true})).result,'pending');
   assert.equal((await post(b,{action:'vote',ballotId:proposal.id,approve:true})).result,'incompatible');
   const after=await get(a,'/manual-saves'),ballot=after.ballots.find(x=>x.id===proposal.id);
   assert.equal(after.generation,manifest.generation);assert.equal(after.saves.length,initial.saves.length);
   assert.equal(ballot.status,'pending');assert.equal(ballot.voters.find(v=>v.slot===2).vote,null);
   assert.equal((await post(b,{action:'vote',ballotId:proposal.id,approve:false})).result,'rejected');
  }
  const final=await Promise.all(players.map(p=>get(p,'/economy')));
  assert.deepEqual(final,before);
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,epoch:a.latest.epoch,world:manifest.world,corruptTargets:targets.length,wallets:final}));
  console.log('PASS corrupt payload and corrupt original checkpoint refused; current campaign and wallets unchanged, failed final votes rolled back');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
