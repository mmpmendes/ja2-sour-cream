const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,_data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const destination=process.env.SOURCREAM_COOP_INTEGRATED_GROUP_TRAVEL_DEST??'A10',match=/^([A-P])([1-9]|1[0-6])$/.exec(destination);
 assert(match);const dest=[Number(match[2]),match[1].charCodeAt(0)-64,0],entryActor=Number(process.env.SOURCREAM_COOP_INTEGRATED_GROUP_TRAVEL_ENTRY_ACTOR??51);
 assert(Number.isInteger(entryActor)&&entryActor>=0&&entryActor<200);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=await Promise.all(['owner','Alice'].map(async username=>{
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   await ctx.addInitScript(()=>{const add=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,callback,...opts){if(type!=='message'||typeof callback!=='function')return add.call(this,type,callback,...opts);return add.call(this,type,function(e){try{const d=JSON.parse(e.data);if(d.rosterPending){window.qaRoster=null;window.qaRosterRev=null;}if(Array.isArray(d.roster)){window.qaRoster=d.roster;window.qaRosterRev=d.rosterRevision;}window.qaState=d;}catch{}return callback.call(this,e);},...opts);};});
   const page=await ctx.newPage();await page.goto(base+'/coop');await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();await page.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});return page;
  }));
  const state=p=>p.evaluate(()=>window.qaState);
  const own=p=>p.evaluate(()=>({state:window.qaState,roster:window.qaRoster,revision:window.qaRosterRev}));
  async function synchronized(){
   const until=Date.now()+60000;while(Date.now()<until){const ss=await Promise.all(pages.map(own));if(ss.every(x=>x.state&&Array.isArray(x.roster)&&x.revision===x.state.rosterRevision&&!x.state.rosterPending)&&ss[0].state.generation===ss[1].state.generation&&ss[0].state.world===ss[1].state.world)return ss;await new Promise(r=>setTimeout(r,150));}
   throw Error('Owner roster synchronization failed');
  }
  await Promise.all(pages.map(p=>p.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor({timeout:60000})));
  const initial=await synchronized();assert(initial.every((s,i)=>s.state.generation===manifest.generation&&s.state.world===manifest.world&&!s.state.round&&s.roster.every(m=>m.slot===i+1)));
  const members=initial.flatMap(s=>s.roster.filter(m=>m.state==='active'));assert(members.length>=2&&members.every(m=>m.life>=15&&m.z===0&&m.group>0&&m.assignment>=0&&m.assignment<20));
  const ownerSlot=members.find(m=>m.profile===entryActor)?.slot;assert(ownerSlot);
  const enter=pages[ownerSlot-1],actor=enter.getByLabel('Mercenário no sector',{exact:true});
  if(initial[0].state.scene===2){
   await actor.selectOption(String(entryActor));const leave=enter.getByRole('button',{name:'Voltar ao mapa estratégico',exact:true});assert(await leave.isEnabled());await leave.click();
   await enter.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:45000});await Promise.all(pages.map(p=>p.waitForFunction(()=>window.qaState.scene===1&&window.qaState.phase==='paused',{},{timeout:45000})));
  }
  const routeStart=await synchronized(),groups=[];
  for(const [i,s] of routeStart.entries()){
   const selected=new Map();for(const m of s.roster)if(m.state==='active'){
    assert(m.slot===i+1&&m.life>=15&&m.z===0&&m.assignment>=0&&m.assignment<20&&m.group>0);
    if(!selected.has(m.group))selected.set(m.group,m);
   }
   for(const m of selected.values())groups.push({owner:i+1,group:m.group,profile:m.profile,from:[m.x,m.y],already:m.between});
  }
  const routes=[];
  for(const g of groups){
   const before=await synchronized(),m=before[g.owner-1].roster.find(x=>x.profile===g.profile);assert(m&&m.group===g.group&&m.slot===g.owner);
   if(m.between){assert.equal(m.destX,dest[0]);assert.equal(m.destY,dest[1]);continue;}
   if(m.x===dest[0]&&m.y===dest[1])continue;
   const page=pages[g.owner-1],selector=page.getByLabel('Grupo próprio a pé',{exact:true}),option=selector.locator('option').getByText(new RegExp('^Grupo '+g.group+' · '));
   await option.waitFor({state:'attached',timeout:30000});const value=await option.getAttribute('value');
   assert(before[g.owner-1].roster.some(x=>x.profile===Number(value)&&x.slot===g.owner&&x.group===g.group));
   await selector.selectOption(value);await page.getByLabel('Sector destino',{exact:true}).fill(destination);
   const button=page.getByRole('button',{name:'Planear deslocação',exact:true});assert(await button.isEnabled());await button.click();
   await page.waitForFunction(()=>{const x=document.querySelector('#move-result')?.textContent;return x&&x.startsWith('Deslocação confirmada.');},{},{timeout:60000});
   await page.waitForFunction(gr=>window.qaRoster?.some(m=>m.group===gr&&m.between),g.group,{timeout:30000});
   const after=await synchronized();assert.equal(after[0].state.generation,before[0].state.generation+1);assert.equal(after[0].state.world,before[0].state.world);
   for(const other of before[2-g.owner].roster)assert.deepEqual(after[2-g.owner].roster.find(x=>x.profile===other.profile),other);
   routes.push({owner:g.owner,group:g.group,actor:Number(value),generation:after[0].state.generation});console.log('PASS original own-group route accepted',g.owner,g.group,after[0].state.generation);
  }
  const atDestination=s=>s.roster.filter(m=>m.state==='active').every(m=>m.x===dest[0]&&m.y===dest[1]&&m.z===0&&!m.between);
  let snapshot=await synchronized(),encounter=false,holds=0;
  const engaged=s=>['prebattle','tactical'].includes(s.state.encounter?.stage);
  async function speeds(v){for(const p of pages)await p.getByLabel('Velocidade estratégica',{exact:true}).selectOption(String(v));}
  async function pauseBoth(){await speeds(0);const until=Date.now()+45000;while(Date.now()<until){const ss=await synchronized();if(ss.every(x=>x.state.paused&&x.state.phase==='paused'||engaged(x)&&x.state.actualSpeed===0))return ss;if(ss.some(x=>x.state.phase==='failed'))throw Error('original route worker failed');await new Promise(r=>setTimeout(r,200));}throw Error('Original pause did not settle');}
  if(!snapshot.every(atDestination)){
   await speeds(4);const until=Date.now()+180000;
   while(Date.now()<until){
    snapshot=await synchronized();if(snapshot.every(atDestination)||snapshot.some(engaged)){encounter=snapshot.some(engaged);break;}
    if(snapshot.some(x=>x.state.phase==='failed'))throw Error('original strategic travel failed');
    if(snapshot.some(x=>x.state.phase==='native-hold')&&holds<8){holds++;snapshot=await pauseBoth();if(snapshot.some(engaged)){encounter=true;break;}await speeds(4);}
    await new Promise(r=>setTimeout(r,200));
   }
   snapshot=await pauseBoth();encounter=encounter||snapshot.some(engaged);
  }
  let entered=false,battleEntered=false;
  if(snapshot.some(x=>x.state.encounter?.stage==='prebattle')){
   // The original prebattle is not a stable save boundary. Both owners
   // actually participate if the authorized original entry mask says so.
   // No automatic combat resolution or simulated encounter completion.
   await pages[0].waitForFunction(()=>window.qaState?.encounter?.stage==='prebattle'&&window.qaState.encounter.entryMask>0&&!window.qaState.permit,{},{timeout:130000});
   const before=await state(pages[0]),mask=before.encounter.entryMask;assert(mask>0&&mask<=3);
   for(let i=0;i<pages.length;i++)if(mask&(1<<i)){const button=pages[i].locator('#battle-enter');await button.waitFor({timeout:30000});assert(await button.isEnabled());assert.equal((await button.textContent()).trim(),process.env.SOURCREAM_COOP_M3_GROUP_PLACEMENT_PROOF==='1'?'Confirmar agrupamento automático e entrada':'Confirmar distribuição automática e entrada');await button.click();}
   await Promise.all(pages.map(p=>p.waitForFunction(w=>window.qaState?.encounter?.stage==='tactical'&&window.qaState.phase==='paused'&&window.qaState.world===w,before.world,{timeout:100000})));
   snapshot=await synchronized();
   for(let i=0;i<pages.length;i++)if(!(mask&(1<<i)))assert.equal(snapshot[i].state.sectorView,null);
   battleEntered=true;encounter=true;console.log('PASS original prebattle entered by all participating owners',mask);
  }
  if(snapshot.every(atDestination)&&!encounter&&snapshot[0].state.scene===1){
   await actor.selectOption(String(entryActor));const button=enter.getByRole('button',{name:'Entrar no sector',exact:true});assert(await button.isEnabled());await button.click();
   await enter.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:60000});snapshot=await synchronized();entered=snapshot.every(x=>x.state.scene===2&&x.state.sectorView?.join(',')===dest.join(','));
   assert(entered,'Both present owners must see the original common tactical sector');
  }
  const final=await synchronized();assert(final.every((s,i)=>s.roster.every(m=>m.slot===i+1)&&s.state.world===final[0].state.world));assert(final[0].state.generation>manifest.generation);
  const original=members.map(m=>[m.profile,m.slot,m.group]).sort((a,b)=>a[0]-b[0]),actual=final.flatMap(s=>s.roster.filter(m=>m.state==='active')).map(m=>[m.profile,m.slot,m.group]).sort((a,b)=>a[0]-b[0]);
  assert.deepEqual(actual,original);
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:final[0].state.generation,epoch:final[0].state.epoch,world:final[0].state.world,dest,entered,encounter,battleEntered,routes,owner:final[0].roster,ally:final[1].roster,arrived:final.every(atDestination)}));
  console.log('PASS genuine original multi-owner travel',JSON.stringify({generation:final[0].state.generation,world:final[0].state.world,entered,encounter,routes:routes.length,arrived:final.every(atDestination)}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
