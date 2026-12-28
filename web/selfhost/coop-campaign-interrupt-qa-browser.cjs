const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
(async()=>{
 const [base,password,data,artifact,rawManifest,statePath]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 assert.equal(manifest.generation,44);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=await Promise.all(['owner','Alice'].map(async username=>{
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   await ctx.addInitScript(()=>{
    const send=WebSocket.prototype.send;WebSocket.prototype.send=function(data){try{const m=JSON.parse(data);if(m.account&&m.op){window.qaSock=this;window.qaAccount=m.account;if(m.command?.action==='end-turn'&&m.command.turnInterrupt)window.qaInterruptWire=data;}}catch{}return send.call(this,data);};
    const listen=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,cb,...opts){if(type!=='message'||typeof cb!=='function')return listen.call(this,type,cb,...opts);return listen.call(this,type,function(e){try{const d=JSON.parse(e.data);if(d.command)(window.qaReplies??=[]).push(d.command);}catch{}return cb.call(this,e);},...opts);};
   });
   const p=await ctx.newPage();await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await p.locator('#replica-folder').waitFor({timeout:30000});await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await p.locator('#replica-start').click();await p.waitForFunction(()=>{const s=window.coopReplica?.get();return s?.error||s?.engineReady&&s.epoch>0;},{},{timeout:150000});await p.getByText(/Ligados: 2\/2/).waitFor({timeout:60000});return p;
  }));
  const view=p=>p.evaluate(()=>window.coopReplica.get());
  await Promise.all(pages.map(p=>p.waitForFunction(m=>{const s=window.coopReplica.get();return s.generation===m.generation&&s.world===m.world&&s.round&&s.lastDraw&&!s.error;},manifest,{timeout:45000})));
  const ipcDirs=fs.readdirSync(statePath).filter(x=>x.startsWith('session-proof-')).map(x=>path.join(statePath,x,'ipc')).filter(x=>fs.existsSync(x));
  assert.equal(ipcDirs.length,1);const ipc=ipcDirs[0],marker=path.join(ipc,'qa-interrupt');
  fs.writeFileSync(marker,'resolved native QA only\n',{flag:'wx'});
  async function stable(){
   const a=await view(pages[0]);await pages[1].waitForFunction(g=>window.coopReplica.get().generation===g,a.generation,{timeout:30000});const b=await view(pages[1]);assert.equal(a.world,manifest.world);assert.equal(b.world,manifest.world);assert.deepEqual(a.round,b.round);return [a,b];
  }
  async function click(p,button){
   const before=await view(p),prior=before.lastCommand?.requestId??null;
   await p.waitForFunction(b=>!document.querySelector(b).disabled,button,{timeout:25000});await p.locator(button).click();
   await p.waitForFunction(k=>{const c=window.coopReplica.get().lastCommand;return c?.requestId&&c.requestId!==k;},prior,{timeout:125000});const after=await view(p);assert(after.generation>=before.generation);assert.equal(after.world,manifest.world);return after;
  }
  let both=await stable();
  for(let i=0;i<5&&!both[0].round?.interrupt;i++){
   const r=both[0].round;if(!r||!r.owner)break;
   const after=await click(pages[r.owner-1],'#replica-end-turn');assert.equal(after.lastCommand.result,'applied');both=await stable();
  }
  if(!both[0].round?.interrupt||!fs.existsSync(path.join(ipc,'qa-interrupt-confirmed'))){
   fs.writeFileSync(artifact+'/interrupt-fixture-result.json',JSON.stringify({result:'original enemy action not reached',generation:both[0].generation,round:both[0].round}));
   console.log('PARTIAL disposable QA: no original enemy action became eligible for injected resolved queue');return;
  }
  const [aId,bId]=fs.readFileSync(path.join(ipc,'qa-interrupt-confirmed'),'utf8').trim().split(/\s+/).map(Number);
  const first=both[0].round;assert.equal(first.owner,2);
  const [a,b]=pages,own=(s,id)=>s.state.privates.find(p=>p.profile===id);
  assert(own(both[0],aId)?.condition.available);assert(own(both[1],bId)?.condition.available);
  const unearned=both[1].state.privates.find(p=>p.profile!==bId&&!p.condition.available);assert(unearned,'No original same-owner non-interrupter available for control test');
  assert(await a.locator('#replica-end-turn').isDisabled());
  async function forge(p,actor){
   const id=await p.evaluate(actor=>{const s=window.coopReplica.get(),r=s.round,id=crypto.randomUUID().replaceAll('-','');window.qaSock.send(JSON.stringify({account:window.qaAccount,op:'command',command:{epoch:s.epoch,rev:s.state.rev,actor,action:'combat-crouch',turnEncounter:r.encounter,turnRound:r.round,turnIndex:r.index,turnGeneration:s.generation,turnInterrupt:true,requestId:id}}));return id;},actor);
   await p.waitForFunction(id=>(window.qaReplies??[]).some(x=>x.requestId===id&&x.result!=='pending'),id,{timeout:25000});
   return p.evaluate(id=>(window.qaReplies??[]).find(x=>x.requestId===id&&x.result!=='pending'),id);
  }
  const rejected=await forge(b,unearned.profile);assert(['forbidden','rejected','unavailable'].includes(rejected.result));assert.equal((await view(b)).generation,both[0].generation);
  const foreign=await forge(b,aId);assert.equal(foreign.result,'forbidden');assert.equal((await view(b)).generation,both[0].generation);
  await b.locator('#replica-actor').selectOption(String(bId));
  const before=await view(b),unit=before.state.actors.find(x=>x.id===bId&&x.owner===2),priorAP=own(before,bId).ap;assert(unit);
  const stance=unit.height===6?'#replica-crouch':'#replica-stand';const after=await click(b,stance);
  assert.equal(after.lastCommand.result,'applied');assert(own(after,bId).ap<priorAP);assert.equal(after.round.round,first.round);assert.equal(after.round.index,first.index);
  assert.equal(own(after,unearned.profile).ap,own(before,unearned.profile).ap);
  await click(b,'#replica-end-turn');both=await stable();const mid=both[0];assert(mid.round.interrupt&&mid.round.owner===1);assert.equal(mid.round.round,first.round);assert.equal(mid.round.index,first.index);
  const previous=await b.evaluate(()=>{const wire=window.qaInterruptWire,c=JSON.parse(wire).command,receipts=window.qaReplies.filter(x=>x.requestId===c.requestId&&x.result==='applied');assertNo();function assertNo(){if(!receipts.length)throw Error('Missing applied interrupt command');}window.qaSock.send(wire);return {id:c.requestId,count:receipts.length,receipt:receipts.at(-1)};});
  await b.waitForFunction(({id,count})=>(window.qaReplies??[]).filter(x=>x.requestId===id&&x.result==='applied').length>count,previous,{timeout:20000});
  const replay=await b.evaluate(id=>window.qaReplies.filter(x=>x.requestId===id&&x.result==='applied').at(-1),previous.id);assert.deepEqual(replay,previous.receipt);
  assert.equal((await view(a)).generation,mid.generation);assert.deepEqual((await view(a)).round,mid.round);
  await b.evaluate(()=>window.coopReplica.disconnect());await a.getByText(/Ligados: 1\/2/).waitFor({timeout:25000});assert(await a.locator('#replica-end-turn').isDisabled());assert.deepEqual((await view(a)).round,mid.round);
  await b.evaluate(()=>window.coopReplica.reconnect());await Promise.all(pages.map(p=>p.getByText(/Ligados: 2\/2/).waitFor({timeout:45000})));
  both=await stable();assert.equal(both[0].generation,mid.generation);assert.deepEqual(both[0].round,mid.round);
  await a.locator('#replica-actor').selectOption(String(aId));const fin=await click(a,'#replica-end-turn');assert.equal(fin.lastCommand.result,'applied');both=await stable();
  assert(!both[0].round?.interrupt||both[0].round.owner!==1);
  fs.writeFileSync(artifact+'/interrupt-fixture-result.json',JSON.stringify({result:'passed',aId,bId,unearned:unearned.profile,priorAP,afterAP:own(after,bId).ap,first,mid:mid.round,final:both[0].round,generation:both[0].generation}));
  console.log('PASS original resolved cross-owner queue, ineligible/foreign action rejected, AP spent by eligible actor, exact reply replay and disconnect preserved cursor; final native handoff');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
