const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const [base,password,_data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const peers=await Promise.all(['owner','Alice'].map(async(username,index)=>{
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});
   assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   await ctx.addInitScript(()=>{const send=WebSocket.prototype.send;WebSocket.prototype.send=function(data){try{const m=JSON.parse(data);if(m.account&&m.op){window.qaTrainSocket=this;window.qaTrainAccount=m.account;if(m.op==='squad-assign')window.qaTrainWire=data;}}catch{}return send.call(this,data)}});
   const page=await ctx.newPage(),frames=[];let roster=null,revision=-1,inventory=null,epoch=0,live=null;
   page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(!d.epoch||d.epoch<manifest.epoch+1||d.epoch<epoch)return;if(Number.isInteger(d.world))live=d;if(d.epoch>epoch){epoch=d.epoch;roster=null;revision=-1;inventory=null;}if(d.rosterPending){roster=null;revision=-1;return;}if(d.inventoryPending)inventory=null;if(Array.isArray(d.inventory))inventory=d.inventory;if(Array.isArray(d.roster)){roster=d.roster;revision=d.rosterRevision;}if(roster&&revision===d.rosterRevision&&inventory&&!d.inventoryPending)frames.push({...d,roster,inventory});}catch{}}));
   const enter=async()=>{await page.goto(base+'/coop');await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();};
   await enter();return {page,frames,slot:index+1,enter,live:()=>live};
  }));
  const last=p=>p.frames.at(-1),speed=p=>p.page.getByLabel('Velocidade estratégica',{exact:true});
  async function waitFor(test,ms=45000){const end=Date.now()+ms;while(Date.now()<end){const s=peers.map(last);if(s.every(Boolean)&&test(s))return s;await sleep(150)}throw Error('original training progression timed out');}
  const settled=()=>waitFor(s=>s.every(x=>x.phase==='paused'&&x.effectiveSpeed===0&&x.online===x.required)&&s[0].generation===s[1].generation&&s[0].world===s[1].world);
  let s=await settled();assert(s.every(x=>x.scene===1&&x.generation===manifest.generation&&!x.observer));
  const candidates=s.flatMap((f,i)=>f.roster.filter(m=>m.state==='active'&&m.between===false&&m.assignment>=0&&m.assignment<20&&m.agility>0&&m.agility<85&&m.life>=15).map(m=>({index:i,m}))).sort((a,b)=>a.m.agility-b.m.agility);
  assert(candidates.length,'no original eligible agility trainee');
  const {index,m:trainee}=candidates[0],peer=1-index,a=peers[index],b=peers[peer],beforeGen=s[0].generation,beforeWorld=s[0].world;
  const instructor=s[peer].roster.find(m=>m.state==='active'&&m.assignment>=0&&m.assignment<20&&m.agility>trainee.agility&&m.x===trainee.x&&m.y===trainee.y);assert(instructor,'no original eligible instructor');
  const peerBefore=s[peer].roster,ownedInventory=s[index].inventory,peerInventory=s[peer].inventory;
  const wallet=p=>p.page.locator('#wallet-balances').textContent(),walletBefore=await Promise.all(peers.map(wallet));
  const forged=await b.page.evaluate(({epoch,generation,rosterRev,actor,group})=>new Promise((resolve,reject)=>{
   const ws=window.qaTrainSocket,id=crypto.randomUUID().replaceAll('-','');
   if(!ws)return reject(Error('test socket unavailable'));
   const timer=setTimeout(()=>{ws.removeEventListener('message',onMessage);reject(Error('missing forged reply'));},15000);
   function onMessage(e){try{const d=JSON.parse(e.data);if(d.squad?.requestId===id){clearTimeout(timer);ws.removeEventListener('message',onMessage);resolve(d.squad.result)}}catch{}}
   ws.addEventListener('message',onMessage);ws.send(JSON.stringify({account:window.qaTrainAccount,op:'squad-assign',squad:{epoch,requestId:id,generation,rosterRev,actor,group,action:'train-learn',target:2}}));
  }),{epoch:s[peer].epoch,generation:beforeGen,rosterRev:s[peer].rosterRevision,actor:trainee.profile,group:trainee.group});
  assert.equal(forged,'forbidden');assert.equal(last(a).generation,beforeGen);
  const selector=a.page.getByLabel('Mercenário a reorganizar',{exact:true});
  await selector.selectOption(String(trainee.profile));await a.page.getByLabel('Atributo a treinar',{exact:true}).selectOption('2');
  const train=a.page.getByRole('button',{name:'Aprender com instrutor',exact:true});assert(await train.isEnabled());await train.click();
  await a.page.waitForFunction(()=>document.querySelector('#squad-result')?.textContent.startsWith('Grupo confirmado:'),{},{timeout:20000});
  s=await waitFor(s=>s.every(x=>x.phase==='paused'&&x.generation===beforeGen+1&&x.world===beforeWorld));
  const trained=f=>f.roster.find(x=>x.profile===trainee.profile);
  assert.equal(trained(s[index]).assignment,29);assert.equal(trained(s[index]).trainingStat,2);
  assert.deepEqual(s[peer].roster,peerBefore);assert.deepEqual(s[index].inventory,ownedInventory);assert.deepEqual(s[peer].inventory,peerInventory);
  assert.deepEqual(await Promise.all(peers.map(wallet)),walletBefore);
  assert(!s[peer].alliedLocations?.some(x=>'trainingStat' in x));
  // The peer explicitly chooses the complementary instructor assignment.
  const teacherSelector=b.page.getByLabel('Mercenário a reorganizar',{exact:true});
  await teacherSelector.selectOption(String(instructor.profile));await b.page.getByLabel('Atributo a treinar',{exact:true}).selectOption('2');
  const teach=b.page.getByRole('button',{name:'Ensinar aliados',exact:true});assert(await teach.isEnabled());await teach.click();
  await b.page.waitForFunction(()=>document.querySelector('#squad-result')?.textContent.startsWith('Grupo confirmado:'),{},{timeout:20000});
  s=await waitFor(s=>s.every(x=>x.phase==='paused'&&x.generation===beforeGen+2&&x.world===beforeWorld));
  const instructorRow=f=>f.roster.find(x=>x.profile===instructor.profile);
  assert.equal(instructorRow(s[peer]).assignment,28);assert.equal(instructorRow(s[peer]).trainingStat,2);
  assert.equal(trained(s[index]).assignment,29);assert.equal(trained(s[index]).trainingStat,2);
  assert.deepEqual(s[index].inventory,ownedInventory);assert.deepEqual(s[peer].inventory,peerInventory);
  assert.deepEqual(await Promise.all(peers.map(wallet)),walletBefore);
  console.log('PASS original separate consent through learner and instructor own assignments',trainee.profile,instructor.profile,beforeGen+2);
  // Real browser reconnect reads back the original selected stat; no
  // manual or synthetic attribute changes, no alternate save.
  a.frames.length=0;await a.enter();s=await settled();
  assert.equal(s[0].generation,beforeGen+2);assert.equal(trained(s[index]).trainingStat,2);assert.equal(trained(s[index]).assignment,29);
  assert((await selector.locator('option[value="'+trainee.profile+'"]').textContent()).includes('Aprender: Agilidade'));
  const worldStart=s[0].world,initialAgility=trainee.agility,initialGain=trained(s[index]).trainingGain;
  assert(Number.isInteger(initialGain));
  const improved=f=>trained(f).agility>initialAgility||trained(f).agility===initialAgility&&trained(f).trainingGain>initialGain;
  // Strategic progress is only sent as a committed private roster; pause
  // between short normal time-compression intervals to observe it.
  for(let n=0;n<6&&!improved(s[index]);n++){
   const start=s[0].world;
   await Promise.all(peers.map(p=>speed(p).selectOption('4')));
   const until=Date.now()+18000;
   while(Date.now()<until){const live=peers.map(p=>p.live());if(live.every(Boolean)){
    if(live.some(f=>f.encounter&&f.encounter.stage!=='none'))break;
    if(live.every(f=>f.world-start>=4*3600))break;
   }await sleep(200)}
   await Promise.all(peers.map(async p=>{if(await speed(p).isEnabled())await speed(p).selectOption('0')}));
   s=await settled();
   console.log('Original training interval',n+1,s[0].world,trained(s[index]).agility,trained(s[index]).trainingGain);
   if(s[0].world<=start||s.some(f=>f.encounter&&f.encounter.stage!=='none'))break;
  }
  assert(improved(s[index]),'original training did not yet earn agility progress');
  assert.equal(trained(s[index]).assignment,29);assert.equal(trained(s[index]).trainingStat,2);
  assert.equal(instructorRow(s[peer]).agility,instructor.agility);assert.equal(instructorRow(s[peer]).assignment,28);
  const trainedGeneration=s[0].generation,trainedWorld=s[0].world,afterAgility=trained(s[index]).agility,afterGain=trained(s[index]).trainingGain;
  const returnSelector=a.page.getByLabel('Mercenário a reorganizar',{exact:true});await returnSelector.selectOption(String(trainee.profile));
  const back=a.page.getByRole('button',{name:'Separar em novo grupo',exact:true});assert(await back.isEnabled());await back.click();
  await a.page.waitForFunction(()=>document.querySelector('#squad-result')?.textContent.startsWith('Grupo confirmado:'),{},{timeout:20000});
  s=await waitFor(s=>s.every(x=>x.phase==='paused'&&x.generation===trainedGeneration+1&&x.world===trainedWorld));
  assert(trained(s[index]).assignment>=0&&trained(s[index]).assignment<20&&trained(s[index]).trainingStat==null);
  await teacherSelector.selectOption(String(instructor.profile));const teacherBack=b.page.getByRole('button',{name:'Separar em novo grupo',exact:true});assert(await teacherBack.isEnabled());await teacherBack.click();
  await b.page.waitForFunction(()=>document.querySelector('#squad-result')?.textContent.startsWith('Grupo confirmado:'),{},{timeout:20000});s=await waitFor(s=>s.every(x=>x.phase==='paused'&&x.generation===trainedGeneration+2&&x.world===trainedWorld));
  assert(instructorRow(s[peer]).assignment>=0&&instructorRow(s[peer]).assignment<20&&instructorRow(s[peer]).trainingStat==null);
  const final={generation:s[0].generation,world:s[0].world,training:{actor:trainee.profile,slot:index+1,instructor:instructor.profile,stat:2,beforeGen,assigned:beforeGen+1,teachAssigned:beforeGen+2,trainedGeneration,learnerReturned:trainedGeneration+1,returned:s[0].generation,initialAgility,afterAgility,initialGain,afterGain,beforeWorld,afterWorld:trainedWorld}};
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify(final));
  console.log('PASS original hourly instruction progression, independently consenting learner and teacher returned to own squads',JSON.stringify(final.training));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
