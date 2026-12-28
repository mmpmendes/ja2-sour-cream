const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);const expanded=process.env.SOURCREAM_COOP_INTEGRATED_MEDIC_MARKS_OPENING==='1';const validCount=p=>p.roster?.length===2||expanded&&p.roster?.length===3;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const peers=[];
  for(const [index,username] of ['owner','Alice'].entries()){
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});
   const auth=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});assert.equal(auth.status(),200);
   const p={ctx,id:(await auth.json()).id,page:await ctx.newPage(),slot:index+1,latest:null,roster:null,revision:-1};
   p.page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(!Number.isInteger(d.generation))return;if(d.rosterPending){p.roster=null;p.revision=-1;}if(d.roster){p.roster=d.roster;p.revision=d.rosterRevision;}p.latest=d;}catch{}}));peers.push(p);
  }
  const get=async p=>{const r=await p.ctx.request.get(base+'/api/coop/campaigns/'+manifest.cid+'/economy',{headers:{Origin:base,'X-SourCream-Sync':'1','X-SourCream-Account':p.id}});assert.equal(r.status(),200);return r.json();};
  const poll=async(fn,ms=60000)=>{const end=Date.now()+ms;while(Date.now()<end){if(peers.some(p=>p.latest?.phase==='failed'))throw Error('original engine failed');const v=await fn();if(v)return v;await sleep(150);}throw Error('timed out waiting for original opening');};
  await Promise.all(peers.map(async p=>{await p.page.goto(base+'/coop');await p.page.locator('article').filter({has:p.page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();}));
  await poll(()=>peers.every(p=>p.latest?.generation===manifest.generation&&p.latest.phase==='paused'&&p.latest.online===2&&validCount(p)&&p.revision===p.latest.rosterRevision));
  const before=await Promise.all(peers.map(get)),expected=peers.map(p=>p.roster.map(r=>r.profile).sort((a,b)=>a-b));
  assert(peers.every(p=>p.roster.every(r=>r.slot===p.slot)&&p.roster.some(r=>r.kind==='imp')&&p.roster.some(r=>r.kind==='aim')));assert(peers.reduce((n,p)=>n+p.roster.length,0)<=(expanded?5:4));
  const speed=p=>p.page.getByLabel('Velocidade estratégica',{exact:true});
  await Promise.all(peers.map(p=>speed(p).selectOption('4')));
  let lastLog='',releases=0;
  await poll(async()=>{
   const all=peers.map(p=>p.latest);const roster=peers.map(p=>p.roster?.map(r=>[r.profile,r.assignment,r.x,r.y,r.group]));
   const key=JSON.stringify(all.map((s,i)=>[s?.generation,s?.world,s?.phase,roster[i]]));
   if(key!==lastLog){lastLog=key;console.log('Opening original arrivals',key);}
   if(peers.every(p=>p.latest?.generation>manifest.generation&&validCount(p)&&p.revision===p.latest.rosterRevision&&p.roster.every(r=>r.assignment<20&&r.group>0&&r.x===9&&r.y===1&&!r.between)))return true;
   if(all.every(s=>s?.phase==='paused'&&s.generation>manifest.generation&&s.effectiveSpeed===0&&s.scene===1)&&releases<3){
    releases++;await Promise.all(peers.map(p=>speed(p).selectOption('4')));
   }
   return false;
  },240000);
  await Promise.all(peers.map(async p=>{if(await speed(p).isEnabled())await speed(p).selectOption('0');}));
  const settled=await poll(()=>{const s=peers.map(p=>p.latest);return s.every(v=>v?.phase==='paused'&&v.actualSpeed===0&&!v.permit&&v.online===2)&&s[0].generation===s[1].generation&&s[0].world===s[1].world&&peers.every(p=>validCount(p)&&p.revision===p.latest.rosterRevision)?s[0]:null;},90000);
  const after=await Promise.all(peers.map(get));assert.deepEqual(after.map(w=>[w.personal,w.treasury]),before.map(w=>[w.personal,w.treasury]));
  assert.deepEqual(peers.map(p=>p.roster.map(r=>r.profile).sort((a,b)=>a-b)),expected);
  assert(peers.every(p=>p.roster.every(r=>r.slot===p.slot&&r.assignment<20&&r.x===9&&r.y===1)));
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:settled.generation,epoch:settled.epoch,world:settled.world,arrival:peers.map(p=>({slot:p.slot,roster:p.roster,scene:p.latest.scene})),wallet:after.map(w=>w.personal),treasury:after[0].treasury}));
  console.log('PASS actual original arrivals, both optimized IMPs plus owned reinforcements, same sector');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
