const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=await Promise.all(['owner','Alice'].map(async username=>{
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   await ctx.addInitScript(()=>{
    const send=WebSocket.prototype.send;WebSocket.prototype.send=function(data){try{const m=JSON.parse(data);if(m.command?.action==='battle-wait'){window.qaWaitWire=data;window.qaWaitSocket=this;}}catch{}return send.call(this,data);};
    const listen=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,cb,...opts){if(type!=='message'||typeof cb!=='function')return listen.call(this,type,cb,...opts);return listen.call(this,type,function(e){try{const d=JSON.parse(e.data);if(d.command)(window.qaWaitReplies??=[]).push(d.command);}catch{}return cb.call(this,e);},...opts);};
   });
   const p=await ctx.newPage();await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await p.locator('#replica-folder').waitFor({timeout:30000});await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await p.locator('#replica-start').click();await p.waitForFunction(()=>{const s=window.coopReplica?.get();return s?.error||s?.engineReady&&s.epoch>0;},{},{timeout:150000});await p.getByText(/Ligados: 2\/2/).waitFor({timeout:60000});return p;
  }));
  const [a,b]=pages,view=p=>p.evaluate(()=>window.coopReplica.get());
  await Promise.all(pages.map(p=>p.waitForFunction(m=>{const s=window.coopReplica.get();return s.generation===m.generation&&s.world===m.world&&s.hostile&&!s.round&&s.lastDraw&&s.realtimeWaitEnabled&&!s.error;},manifest,{timeout:45000})));
  const before=await Promise.all(pages.map(view));assert(before.every(s=>s.state.privates.some(p=>p.condition.available&&!p.condition.servicing)));
  const actor=before[0].state.privates.find(p=>p.condition.available&&!p.condition.servicing);await a.locator('#replica-actor').selectOption(String(actor.profile));
  await a.waitForFunction(()=>!document.querySelector('#replica-battle-wait').disabled,{},{timeout:20000});const start=Date.now();await a.locator('#replica-battle-wait').click();
  let resumedAt=null;
  if(process.env.SOURCREAM_COOP_INTEGRATED_WAIT_DISCONNECT_QA==='1'){
   await a.waitForFunction(()=>{const s=window.coopReplica.get();return s.request?.action==='battle-wait'&&s.commandBusy;},{},{timeout:15000});
   await b.evaluate(()=>window.coopReplica.disconnect());
   await a.getByText(/Ligados: 1\/2/).waitFor({timeout:20000});
   await new Promise(resolve=>setTimeout(resolve,6500));
   const held=await view(a);assert.equal(held.generation,manifest.generation);assert.equal(held.world,manifest.world);assert(held.request?.action==='battle-wait');
   resumedAt=Date.now();
   await b.locator('#replica-reconnect').click();
   await Promise.all(pages.map(p=>p.getByText(/Ligados: 2\/2/).waitFor({timeout:30000})));
  }
  await a.waitForFunction(()=>{const r=window.coopReplica.get().lastCommand;return r&&r.result!=='pending';},{},{timeout:125000});
  const after=await view(a);assert.equal(after.lastCommand.result,'applied');assert.equal(after.generation,manifest.generation+1);assert.equal(after.world,manifest.world);
  if(after.hostile&&!after.round&&after.lastCommand.outcome==="complete"){
   assert(Date.now()-start>=4500,'Wait returned before the original tactical heartbeat');
   if(resumedAt!==null){assert(Date.now()-resumedAt>=4500,'Disconnected time was counted toward the tactical heartbeat');console.log('PASS original wait held during disconnection and restarted the heartbeat on reconnection');}
  }
  await b.waitForFunction(g=>window.coopReplica.get().generation===g,after.generation,{timeout:30000});
  if(after.round){assert(await a.locator('#replica-battle-wait').isHidden());assert(await b.locator('#replica-battle-wait').isHidden());}
  const prior=await a.evaluate(()=>{const c=JSON.parse(window.qaWaitWire).command;const receipts=window.qaWaitReplies.filter(x=>x.requestId===c.requestId&&x.result==='applied');if(!receipts.length)throw Error('Missing wait receipt');window.qaWaitSocket.send(window.qaWaitWire);return {id:c.requestId,count:receipts.length,receipt:receipts.at(-1)};});
  await a.waitForFunction(({id,count})=>(window.qaWaitReplies??[]).filter(x=>x.requestId===id&&x.result==='applied').length>count,prior,{timeout:20000});const replay=await a.evaluate(id=>window.qaWaitReplies.filter(x=>x.requestId===id&&x.result==='applied').at(-1),prior.id);assert.deepEqual(replay,prior.receipt);
  const firstWait={id:prior.id,profile:actor.profile,elapsed:Date.now()-start,outcome:after.lastCommand.outcome,generation:after.generation},waits=[firstWait];
  const repeats=Number(process.env.SOURCREAM_COOP_INTEGRATED_REALTIME_WAIT_REPEATS??1);assert(Number.isInteger(repeats)&&repeats>=1&&repeats<=8);
  let gen=after.generation;
  for(let i=1;i<repeats;i++){
   const both=await Promise.all(pages.map(view));assert(both.every(s=>s.generation===gen&&s.world===manifest.world&&!s.error));
   if(both.some(s=>s.round||!s.hostile||s.state.privates.some(p=>p.condition.bleeding>0||p.life<55)))break;
   const page=pages[i%2],s=both[i%2],unit=s.state.privates.find(p=>p.condition.available&&!p.condition.servicing);if(!unit)break;
   await page.locator('#replica-actor').selectOption(String(unit.profile));await page.waitForFunction(()=>!document.querySelector('#replica-battle-wait').disabled,{},{timeout:20000});
   const priorId=(await view(page)).lastCommand?.requestId??null;const t=Date.now();await page.locator('#replica-battle-wait').click();
   await page.waitForFunction(k=>{const c=window.coopReplica.get().lastCommand;return c?.requestId&&c.requestId!==k;},priorId,{timeout:125000});
   const next=await view(page);assert.equal(next.lastCommand.result,'applied');assert.equal(next.generation,gen+1);assert.equal(next.world,manifest.world);
   if(next.hostile&&!next.round&&next.lastCommand.outcome==="complete")assert(Date.now()-t>=4500);gen=next.generation;
   waits.push({id:next.lastCommand.requestId,profile:unit.profile,elapsed:Date.now()-t,outcome:next.lastCommand.outcome,generation:gen});
   await Promise.all(pages.map(p=>p.waitForFunction(g=>window.coopReplica.get().generation===g,gen,{timeout:30000})));
   console.log('Original realtime wait',gen,next.lastCommand.outcome,JSON.stringify(next.round));
  }
  const final=await Promise.all(pages.map(view));assert(final.every(s=>s.generation===gen&&s.world===manifest.world&&!s.error));assert.deepEqual(final[0].round,final[1].round);
  let noiseProof=null;
  if(process.env.SOURCREAM_COOP_INTEGRATED_ORIGINAL_NOISE_QA==='1'){
   const own=final[0].state.privates.filter(p=>p.noise),peer=final[1].state.privates.filter(p=>p.noise);
   assert(own.length===1&&own[0].profile===38&&peer.length===0);
   const report=Buffer.from(own[0].noise,'hex').toString('utf8');assert(report.length>0&&report.length<=256);
   assert(await a.locator('#replica-noise').isVisible());assert((await a.locator('#replica-noise').textContent()).includes(report));
   assert(await b.locator('#replica-noise').isHidden());
   noiseProof={owner:true,peer:false};
   console.log('PASS authentic original hearing notice visible only to the authenticated owner');
  }
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:gen,epoch:after.epoch,world:after.world,wait:firstWait,waits,states:final,noiseProof}));console.log('PASS original bounded realtime wait, exact replay, no strategic clock advance',JSON.stringify({generation:gen,round:final[0].round,hostile:final[0].hostile,waits:waits.length}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
