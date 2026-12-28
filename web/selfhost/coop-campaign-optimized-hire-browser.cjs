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
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});
   const auth=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});assert.equal(auth.status(),200);
   const p={ctx,id:(await auth.json()).id,page:await ctx.newPage(),slot:index+1,latest:null,catalogue:null,roster:null};
   p.page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(!Number.isInteger(d.generation))return;if(p.latest?.epoch!==d.epoch){p.catalogue=null;p.roster=null;}if(d.catalogue)p.catalogue=d.catalogue;if(d.roster)p.roster=d.roster;p.latest=d;}catch{}}));peers.push(p);
  }
  const [a,b]=peers;
  const lobby=async p=>{p.latest=null;p.catalogue=null;p.roster=null;await p.page.goto(base+'/coop');await p.page.locator('article').filter({has:p.page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();};
  const all=async(predicate,timeout=60000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(peers.some(p=>p.latest?.phase==='failed'))throw Error('original worker failed');const r=await predicate();if(r)return r;await sleep(150);}throw Error('timed out waiting for original prehire state');};
  const get=async(p,part)=>{const r=await p.ctx.request.get(base+'/api/coop/campaigns/'+manifest.cid+part,{headers:{Origin:base,'X-SourCream-Sync':'1','X-SourCream-Account':p.id}});assert.equal(r.status(),200);return r.json();};
  const wallet=()=>Promise.all(peers.map(p=>get(p,'/economy')));
  const stable=()=>all(()=>peers.every(p=>p.latest?.phase==='paused'&&p.latest.paused&&p.latest.online===2)&&a.latest.generation===b.latest.generation&&a.latest.epoch===b.latest.epoch?a.latest:null);
  await Promise.all(peers.map(lobby));await stable();assert.equal(a.latest.generation,manifest.generation);
  await all(()=>peers.every(p=>p.latest.manualReady&&p.latest.manualVotersPresent));
  let ballot=null,restored;
  if(manifest.generation===0){
    restored=await stable();assert(restored.world===90000&&restored.generation===0);
  }else{
    const saved=(await get(a,'/manual-saves')).saves.find(s=>s.kind==='manual'&&s.name==='Início da campanha'&&s.generation===0);assert(saved?.compatible,'original manual save not compatible with current motor');
    // Normal unanimous load of the original starting save: no engine edits.
    await a.page.locator('#manual-select').selectOption(saved.id);await a.page.locator('#manual-propose').click();
    await Promise.all(peers.map(p=>p.page.locator('#manual-yes').waitFor({state:'visible'})));
    await a.page.locator('#manual-yes').click();await b.page.locator('#manual-yes').click();
    ballot=await all(async()=>{const d=await get(a,'/manual-saves');return d.ballots.find(x=>x.status==='applied'&&x.resultGeneration===manifest.generation+1);});
    await sleep(2000);await Promise.all(peers.map(lobby));restored=await stable();assert(restored.epoch>manifest.epoch+1&&restored.world===90000&&restored.generation===manifest.generation+1);
  }
  const initialWallet=await wallet();assert.deepEqual(initialWallet.map(w=>[w.personal,w.treasury]),[[15750,10500],[15750,10500]]);
  await all(()=>peers.every(p=>p.catalogue?.offers?.length));
  // These are the game's public AIM offers available at the same moment.
  const options=a.catalogue.offers.filter(o=>o.available&&o.stats&&o.oneWeek>0&&o.oneWeek+o.gear<=8000&&o.stats.health>=55&&o.stats.agility>=50&&o.stats.marksmanship>=50);
  assert(options.length>=2);
  assert(a.catalogue.offers.every(o=>o.available===Boolean(o.stats)));assert(b.catalogue.offers.every(o=>o.available===Boolean(o.stats)));
  const night=o=>[o.stats.traitA,o.stats.traitB].filter(t=>t===4||t===9).length;
  const price=o=>o.oneWeek+o.gear;
  const score=(m,n)=>{const x=m.stats,y=n.stats;
    return 2.2*Math.min(85,Math.max(x.mechanical,y.mechanical))+2.2*Math.min(85,Math.max(x.explosives,y.explosives))+
      1.1*(x.marksmanship+y.marksmanship)+.35*(x.agility+y.agility+x.health+y.health)+.20*(x.wisdom+y.wisdom)+
      12*(night(m)+night(n))- (price(m)+price(n))/300;
  };
  const ranked=options.flatMap(m=>options.filter(n=>n.profile>m.profile).map(n=>({m,n,score:score(m,n)}))).sort((x,y)=>y.score-x.score||x.m.profile-y.m.profile||x.n.profile-y.n.profile);
  const {m,n}=ranked[0];const ordered=m.stats.mechanical+m.stats.explosives>=n.stats.mechanical+n.stats.explosives?[m,n]:[n,m];
  const medicMarks=process.env.SOURCREAM_COOP_INTEGRATED_MEDIC_MARKS_OPENING==='1';
  let plans=ordered.map((pick,i)=>({pick,slot:i+1}));
  if(medicMarks){
   const publicOptions=a.catalogue.offers.filter(o=>o.available&&o.stats&&o.gear>0&&o.oneWeek>0&&price(o)<=10000&&o.stats.health>=55);
   const qualifiedMedics=publicOptions.filter(o=>/Fox|M\.?D\.?\b|Michael Dawson/i.test(o.name)&&o.stats.medical>=50&&price(o)<=initialWallet[0].personal-4000);
   const medicalScore=o=>o.stats.medical*.8+o.stats.agility*.5+o.stats.marksmanship*.5-(price(o))/300;
   const medic=qualifiedMedics.sort((u,v)=>medicalScore(v)-medicalScore(u))[0];assert(medic,'no original affordable permanent medic');
   const fighters=publicOptions.filter(o=>o.profile!==medic.profile&&o.stats.agility>=70&&o.stats.marksmanship>=70&&price(o)<=initialWallet[1].personal-4000);
   const fightScore=o=>1.2*o.stats.marksmanship+1.2*o.stats.agility+.3*o.stats.health+.15*o.stats.wisdom+10*night(o)-price(o)/250;
   const pairs=fighters.flatMap(u=>fighters.filter(v=>v.profile>u.profile&&price(u)+price(v)<=initialWallet[1].personal-4000).map(v=>({picks:[u,v],score:fightScore(u)+fightScore(v)}))).sort((u,v)=>v.score-u.score);
   const picks=pairs.length?pairs[0].picks:[fighters.sort((u,v)=>fightScore(v)-fightScore(u))[0]];assert(picks.every(Boolean),'no affordable original fighter');
   plans=[{pick:medic,slot:1},...picks.map(pick=>({pick,slot:2}))];
  }
  console.log('Selected public AIM plan',JSON.stringify(plans.map(({pick:o,slot})=>({slot,name:o.name,profile:o.profile,price:price(o),stats:o.stats}))));
  let generation=restored.generation;const hires=[];
  for(const {pick,slot} of plans){
    const i=slot-1,p=peers[i],select=p.page.getByLabel('Mercenário AIM'),duration=p.page.getByLabel('Duração do contrato'),gear=p.page.getByLabel('Comprar equipamento');
    await all(()=>p.catalogue?.offers.some(o=>o.profile===pick.profile&&o.available&&o.stats));
    const before=await wallet();
    await select.selectOption(String(pick.profile));await duration.selectOption('7');if(pick.gear>0)await gear.check();
    await p.page.locator('#aim-profile-stats').waitFor({state:'visible'});assert.match(await p.page.locator('#aim-profile-stats').textContent(),new RegExp('Pontaria '+pick.stats.marksmanship));
    const text=await p.page.locator('#aim-quote').textContent();assert.equal(Number(text.match(/Cotação: \$(\d+)/)?.[1]),price(pick));
    await p.page.getByRole('button',{name:'Contratar',exact:true}).click();
    await p.page.getByText('Contratação confirmada.',{exact:true}).waitFor({timeout:120000});
    generation++;await all(()=>peers.every(x=>x.latest?.generation===generation&&x.latest.phase==='paused'));
    const after=await wallet();assert.equal(after[i].personal,before[i].personal-price(pick));assert.equal(after[1-i].personal,before[1-i].personal);assert.equal(after[0].treasury,before[0].treasury);
    await all(()=>peers.every(x=>{const o=x.catalogue?.offers.find(y=>y.profile===pick.profile);return o&&!o.available&&o.stats==null;}));
    assert(p.roster?.some(x=>x.profile===pick.profile&&x.slot===p.slot));assert(!peers[1-i].roster?.some(x=>x.profile===pick.profile));
    hires.push({slot:p.slot,profile:pick.profile,name:pick.name,days:7,gear:pick.gear>0,total:price(pick),stats:pick.stats,generation});
    console.log('Original hire confirmed; personal debit and public catalogue now hides unavailable stats',pick.name,price(pick));
  }
  const final=await stable();assert.equal(final.world,90000);
  const after=await wallet();
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:final.generation,epoch:final.epoch,world:final.world,ballot,hires,initialWallet:initialWallet.map(w=>w.personal),wallet:after.map(w=>w.personal),treasury:after[0].treasury,candidates:options.map(o=>({name:o.name,profile:o.profile,total:price(o),stats:o.stats}))}));
  console.log('PASS original pre-arrival hires with public AIM stats and individual budgets');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
