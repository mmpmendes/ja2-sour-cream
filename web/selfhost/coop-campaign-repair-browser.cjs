const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const [base,password,_data,artifact,rawManifest,qaRoot]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 assert(qaRoot);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const peers=await Promise.all(['owner','Alice'].map(async(username,index)=>{
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});
   assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   await ctx.addInitScript(()=>{const send=WebSocket.prototype.send;WebSocket.prototype.send=function(data){try{const m=JSON.parse(data);if(m.account&&m.op){window.qaRepairSocket=this;window.qaRepairAccount=m.account;if(m.op==='squad-assign')window.qaRepairWire=data;}}catch{}return send.call(this,data)}});
   const page=await ctx.newPage();let roster=null,revision=-1,inventory=null;const frames=[];
   page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(d.epoch!==manifest.epoch+1)return;if(d.rosterPending){roster=null;revision=-1;return;}if(d.inventoryPending)inventory=null;if(Array.isArray(d.inventory))inventory=d.inventory;if(Array.isArray(d.roster)){roster=d.roster;revision=d.rosterRevision;}if(roster&&revision===d.rosterRevision&&inventory&&!d.inventoryPending)frames.push({...d,roster,inventory});}catch{}}));
   await page.goto(base+'/coop');await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();return {page,frames,slot:index+1};
  }));
  const [a,b]=peers,last=p=>p.frames.at(-1),speed=p=>p.page.getByLabel('Velocidade estratégica',{exact:true});
  async function waitFor(test,ms=45000){const end=Date.now()+ms;while(Date.now()<end){const s=peers.map(last);if(s.every(Boolean)&&test(s))return s;await sleep(150)}throw Error('original repair progression timed out');}
  const settled=()=>waitFor(s=>s.every(x=>x.phase==='paused'&&x.effectiveSpeed===0&&x.online===x.required)&&s[0].generation===s[1].generation&&s[0].world===s[1].world);
  let s=await settled();assert(s.every(x=>x.scene===1&&x.generation===manifest.generation&&!x.observer));
  assert(s[0].roster.some(x=>x.profile===38&&x.slot===1)&&s[1].roster.some(x=>x.profile===14&&x.slot===2));
  const candidates=fs.readdirSync(qaRoot).filter(n=>n.startsWith('session-proof-')&&fs.existsSync(qaRoot+'/'+n+'/ipc/roster'));assert.equal(candidates.length,1);
  const ipc=qaRoot+'/'+candidates[0]+'/ipc';
  fs.writeFileSync(ipc+'/qa-departure','repair-qa\n',{flag:'wx'});
  await Promise.all(peers.map(p=>speed(p).selectOption('2')));
  await waitFor(s=>s[0].generation>manifest.generation&&fs.existsSync(ipc+'/qa-repair-items'));
  await Promise.all(peers.map(p=>speed(p).selectOption('0')));s=await settled();
  const [kit,item]=fs.readFileSync(ipc+'/qa-repair-items','utf8').trim().split(' ').map(Number);
  assert(kit>0&&item>0&&kit!==item);
  const condition=(state,profile,id)=>{const items=state.inventory.filter(x=>x.profile===profile&&x.item===id);assert.equal(items.length,1);return items[0].condition;};
  const own=s[0].roster.find(x=>x.profile===38),other=s[1].roster.find(x=>x.profile===14),initialOwn=condition(s[0],38,item),initialOther=condition(s[1],14,item);
  assert.equal(initialOwn,95);assert.equal(initialOther,40);assert.equal(condition(s[0],38,kit),100);
  const wallet=p=>p.page.locator('#wallet-balances').textContent();
  const walletBefore=await Promise.all(peers.map(wallet)),beforeWorld=s[0].world,beforeGen=s[0].generation;
  // A foreign repair assignment is never admitted, even with a valid
  // authenticated envelope and the other player's real roster generation.
  const forged=await b.page.evaluate(({epoch,generation,rosterRev,actor,group})=>new Promise((resolve,reject)=>{
   const ws=window.qaRepairSocket,id=crypto.randomUUID().replaceAll('-','');
   if(!ws)return reject(Error('test socket unavailable'));
   const timer=setTimeout(()=>{ws.removeEventListener('message',onMessage);reject(Error('missing forged reply'));},15000);
   function onMessage(e){try{const d=JSON.parse(e.data);if(d.squad?.requestId===id){clearTimeout(timer);ws.removeEventListener('message',onMessage);resolve(d.squad.result)}}catch{}}
   ws.addEventListener('message',onMessage);ws.send(JSON.stringify({account:window.qaRepairAccount,op:'squad-assign',squad:{epoch,requestId:id,generation,rosterRev,actor,group,action:'repair',target:-1}}));
  }),{epoch:s[1].epoch,generation:beforeGen,rosterRev:s[1].rosterRevision,actor:own.profile,group:own.group});
  assert.equal(forged,'forbidden');assert.equal(last(a).generation,beforeGen);
  const selector=a.page.getByLabel('Mercenário a reorganizar',{exact:true});
  await selector.selectOption('38');
  const repair=a.page.getByRole('button',{name:'Reparar equipamento próprio',exact:true});assert(await repair.isEnabled());await repair.click();
  await a.page.waitForFunction(()=>document.querySelector('#squad-result')?.textContent.startsWith('Grupo confirmado:'),{},{timeout:20000});
  s=await waitFor(s=>s.every(x=>x.phase==='paused'&&x.generation===beforeGen+1&&x.world===beforeWorld));
  assert.equal(s[0].roster.find(x=>x.profile===38).assignment,25);
  assert.deepEqual(s[1].roster.find(x=>x.profile===14),other);
  assert.deepEqual(await Promise.all(peers.map(wallet)),walletBefore);
  assert.equal(condition(s[0],38,item),95);assert.equal(condition(s[1],14,item),40);
  console.log('PASS original equipment repair assignment and foreign actor refusal',s[0].generation);
  await Promise.all(peers.map(p=>speed(p).selectOption('4')));
  await waitFor(s=>condition(s[0],38,item)===100,100000);
  await Promise.all(peers.map(p=>speed(p).selectOption('0')));s=await settled();
  assert.equal(condition(s[0],38,item),100);assert.equal(condition(s[1],14,item),40);
  assert(condition(s[0],38,kit)<=100&&s[0].world>beforeWorld);assert.deepEqual(await Promise.all(peers.map(wallet)),walletBefore);
  const repairGeneration=s[0].generation,repairWorld=s[0].world;
  await selector.selectOption('38');const back=a.page.getByRole('button',{name:'Separar em novo grupo',exact:true});assert(await back.isEnabled());await back.click();
  await a.page.waitForFunction(()=>document.querySelector('#squad-result')?.textContent.startsWith('Grupo confirmado:'),{},{timeout:20000});
  s=await waitFor(s=>s.every(x=>x.phase==='paused'&&x.generation===repairGeneration+1&&x.world===repairWorld));
  assert(s[0].roster.some(x=>x.profile===38&&x.assignment>=0&&x.assignment<20));assert.equal(condition(s[1],14,item),40);
  const final={generation:s[0].generation,world:s[0].world,repair:{actor:38,item,kit,beforeGen,assigned:beforeGen+1,repairGeneration,returned:s[0].generation,initialOwn,finalOwn:100,initialOther,finalOther:40,beforeWorld,afterWorld:repairWorld}};
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify(final));
  console.log('PASS original hourly own equipment repaired, foreign unchanged, returned to own squad',JSON.stringify(final.repair));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
