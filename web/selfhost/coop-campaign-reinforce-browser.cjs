const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const peers=[];
  for(const [index,username] of ['owner','Alice'].entries()){
   const ctx=await browser.newContext({viewport:{width:1080,height:840}}),auth=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});assert.equal(auth.status(),200);
   const p={ctx,id:(await auth.json()).id,page:await ctx.newPage(),slot:index+1,latest:null,catalogue:null,roster:null};
   p.page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(!Number.isInteger(d.generation))return;if(d.catalogue)p.catalogue=d.catalogue;if(d.rosterPending)p.roster=null;else if(Array.isArray(d.roster))p.roster=d.roster;p.latest=d;}catch{}}));peers.push(p);
  }
  const [a,b]=peers;
  const all=async(predicate,timeout=60000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(peers.some(p=>p.latest?.phase==='failed'))throw Error('original worker failed');const r=await predicate();if(r)return r;await sleep(150);}throw Error('timed out waiting for original campaign UI');};
  const get=async(p,part)=>{const r=await p.ctx.request.get(base+'/api/coop/campaigns/'+manifest.cid+part,{headers:{Origin:base,'X-SourCream-Sync':'1','X-SourCream-Account':p.id}});assert.equal(r.status(),200);return r.json();};
  const wallet=()=>Promise.all(peers.map(p=>get(p,'/economy')));
  await Promise.all(peers.map(async p=>{await p.page.goto(base+'/coop');await p.page.locator('article').filter({has:p.page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();}));
  await all(()=>peers.every(p=>p.latest?.phase==='paused'&&p.latest.generation===manifest.generation&&p.latest.online===2&&p.catalogue?.offers?.length&&p.roster));
  assert.equal(a.latest.world,manifest.world);assert.equal(b.latest.world,manifest.world);
  const initialWallet=await wallet(),initialRoster=peers.map(p=>p.roster.map(x=>x.profile));
  const names=/Fox|M\.?D\.?\b|Michael Dawson|Ivan|Shadow/i;
  const catalogue=a.catalogue.offers.filter(o=>names.test(o.name)).map(o=>({name:o.name,profile:o.profile,available:o.available,stats:o.stats??null,oneDay:o.oneDay,oneWeek:o.oneWeek,gear:o.gear,total:o.oneWeek+o.gear}));
  assert(catalogue.some(x=>/Fox|M\.?D\.?\b|Michael Dawson/i.test(x.name)));
  console.log('Original public AIM candidate quotes',JSON.stringify(catalogue));
  fs.writeFileSync(artifact+'/public-aim-candidates.json',JSON.stringify(catalogue));
  // Original A group has no medical kit. Keep at least $4000 personal
  // reserve (future renewal), and hire just one permanent medical partner.
  const available=a.catalogue.offers.filter(o=>/Fox|M\.?D\.?\b|Michael Dawson/i.test(o.name)&&o.available&&o.stats?.medical>=50&&o.gear>0&&o.oneWeek+o.gear<=initialWallet[0].personal-4000);
  const rank=o=>o.stats.medical*.8+o.stats.agility*.5+o.stats.marksmanship*.5-(o.oneWeek+o.gear)/300;
  const pick=available.sort((x,y)=>rank(y)-rank(x))[0];const hires=[];
  let generation=manifest.generation;
  if(pick&&!a.latest.round){
   const select=a.page.getByLabel('Mercenário AIM'),duration=a.page.getByLabel('Duração do contrato'),gear=a.page.getByLabel('Comprar equipamento'),buy=a.page.getByRole('button',{name:'Contratar',exact:true});
   await select.selectOption(String(pick.profile));await duration.selectOption('7');await gear.check();
   const quote=Number((await a.page.locator('#aim-quote').textContent()).match(/Cotação: \$(\d+)/)?.[1]);assert.equal(quote,pick.oneWeek+pick.gear);
   await a.page.locator('#aim-profile-stats').waitFor({state:'visible'});
   if(await buy.isEnabled()){
    await buy.click();await a.page.waitForFunction(()=>{const t=document.querySelector('#aim-result')?.textContent;return t&&t!=='Contratação por confirmar…'&&t!=='Contratação por confirmar da sessão anterior.';},{},{timeout:120000});
    const result=await a.page.locator('#aim-result').textContent();console.log('Original AIM medical offer result',pick.name,result);
    if(result==='Contratação confirmada.'){
     generation++;await all(()=>peers.every(p=>p.latest?.generation===generation&&p.latest.phase==='paused'&&p.roster));
     const after=await wallet();assert.equal(after[0].personal,initialWallet[0].personal-quote);assert.equal(after[1].personal,initialWallet[1].personal);assert.equal(after[0].treasury,initialWallet[0].treasury);
     assert(a.roster.some(x=>x.profile===pick.profile&&x.slot===1&&x.assignment===24));assert.deepEqual(b.roster.map(x=>x.profile),initialRoster[1]);
     await all(()=>peers.every(p=>p.catalogue.offers.some(o=>o.profile===pick.profile&&!o.available&&o.stats==null)));
     hires.push({slot:1,profile:pick.profile,name:pick.name,days:7,price:quote,stats:pick.stats,generation});
    }else console.log('Native recruitment deferred; no alternate spend');
   }
  }
  const finalWallet=await wallet();if(!hires.length)assert.deepEqual(finalWallet.map(w=>[w.personal,w.treasury]),initialWallet.map(w=>[w.personal,w.treasury]));
  assert(peers.every(p=>p.latest.world===manifest.world));
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation,epoch:a.latest.epoch,world:manifest.world,hires,catalogue,initialWallet:initialWallet.map(w=>w.personal),wallet:finalWallet.map(w=>w.personal),treasury:finalWallet[0].treasury}));
  console.log(hires.length?'PASS original permanent additional medic hired with individual reserve':'Original public AIM comparison completed; no eligible/accepted hire');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
