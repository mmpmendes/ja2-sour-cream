const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
(async()=>{
 const [base,password,data,artifact,rawManifest,statePath]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 assert.equal(manifest.generation,141);assert.equal(path.basename(statePath),'state');assert(path.basename(path.dirname(statePath)).startsWith('sc13-projection-qa-'));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=await Promise.all(['owner','Alice'].map(async username=>{
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   await ctx.addInitScript(()=>{
    const send=WebSocket.prototype.send;WebSocket.prototype.send=function(data){window.qaDoorSocket=this;try{const m=JSON.parse(data);if(m.account)window.qaDoorAccount=m.account;if(m.command?.action?.includes('-door-')){window.qaDoorWire=data;window.qaDoorSocket=this;}}catch{}return send.call(this,data);};
    const listen=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,cb,...opts){if(type!=='message'||typeof cb!=='function')return listen.call(this,type,cb,...opts);return listen.call(this,type,function(e){try{const d=JSON.parse(e.data);if(d.command)(window.qaDoorReplies??=[]).push(d.command);}catch{}return cb.call(this,e);},...opts);};
   });const p=await ctx.newPage();await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await p.locator('#replica-folder').waitFor({timeout:30000});await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await p.locator('#replica-start').click();await p.waitForFunction(()=>{const s=window.coopReplica?.get();return s?.error||s?.engineReady&&s.epoch>0;},{},{timeout:150000});await p.getByText(/Ligados: 2\/2/).waitFor({timeout:60000});return p;
  }));
  const [a,b]=pages,view=p=>p.evaluate(()=>window.coopReplica.get());
  await Promise.all(pages.map(p=>p.waitForFunction(m=>{const s=window.coopReplica.get();return s.generation===m.generation&&s.world===m.world&&s.hostile&&!s.round&&s.lastDraw&&Array.isArray(s.state?.doors)&&!s.error;},manifest,{timeout:45000})));
  const dirs=fs.readdirSync(statePath).filter(x=>x.startsWith('session-proof-'+manifest.cid+'-'));assert.equal(dirs.length,1);const ipc=path.join(statePath,dirs[0],'ipc');
  fs.writeFileSync(path.join(ipc,'qa-door-adjacent'),'discarded original door fixture only\n',{flag:'wx'});
  const deadline=Date.now()+25000;
  while(Date.now()<deadline&&!fs.existsSync(path.join(ipc,'qa-door-adjacent-confirmed'))&&!fs.existsSync(path.join(ipc,'qa-door-adjacent-unavailable')))await new Promise(r=>setTimeout(r,150));
  if(fs.existsSync(path.join(ipc,'qa-door-adjacent-unavailable'))){console.log('PARTIAL no exclusive visible original door in this disposable baseline');return;}
  assert(fs.existsSync(path.join(ipc,'qa-door-adjacent-confirmed')));
  const [grid,open,profile]=fs.readFileSync(path.join(ipc,'qa-door-adjacent-confirmed'),'utf8').trim().split(/\s+/).map(Number);
  await Promise.all(pages.map(p=>p.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.lastDraw?.rev===s.state?.rev&&!s.error;},manifest.generation+1,{timeout:45000})));
  const own=await view(a),peer=await view(b);assert.deepEqual(own.state.doors.find(d=>d.id===grid),{id:grid,open:!!open});assert(!peer.state.doors.some(d=>d.id===grid));assert.equal(own.world,manifest.world);assert.equal(peer.world,manifest.world);
  assert.equal(await a.evaluate(grid=>Module._sc13ReplicaV2DoorState(grid),grid),open);
  assert(own.state.actors.some(x=>x.id===profile&&x.owner===1));
  await a.locator('#replica-actor').selectOption(String(profile));
  await a.locator('#replica-door').selectOption(String(grid));
  let g=manifest.generation+1, current=!!open;
  for(let i=0;i<2;i++){
   let result;
   for(let retry=0;retry<5;retry++){
    await a.waitForFunction(()=>!document.querySelector('#replica-door-use').disabled,{},{timeout:20000});
    const old=(await view(a)).lastCommand?.requestId??null;
    await a.locator('#replica-door-use').click();
    await a.waitForFunction(id=>{const r=window.coopReplica.get().lastCommand;return r?.requestId&&r.requestId!==id&&r.result!=='pending';},old,{timeout:125000});
    result=await view(a);console.log('Original door attempt',i,retry,result.lastCommand.result,result.lastCommand.outcome,result.generation);
    if(!['busy','stale-view'].includes(result.lastCommand.result))break;
    assert.equal(result.generation,g);await a.waitForTimeout(500);
   }
   assert.equal(result.lastCommand.result,'applied');assert.equal(result.lastCommand.outcome,'complete');g++;current=!current;
   await Promise.all(pages.map(p=>p.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.lastDraw?.rev===s.state?.rev&&!s.error;},g,{timeout:45000})));
   const ownNow=await view(a),peerNow=await view(b);
   assert.equal(ownNow.world,manifest.world);assert.equal(peerNow.world,manifest.world);
   assert.deepEqual(ownNow.state.doors.find(d=>d.id===grid),{id:grid,open:current});
   assert(!peerNow.state.doors.some(d=>d.id===grid));
   assert.equal(await a.evaluate(grid=>Module._sc13ReplicaV2DoorState(grid),grid),Number(current));
   const replay=await a.evaluate(()=>{const q=JSON.parse(window.qaDoorWire).command;const rs=window.qaDoorReplies.filter(x=>x.requestId===q.requestId&&x.result==='applied');window.qaDoorSocket.send(window.qaDoorWire);return {id:q.requestId,count:rs.length,receipt:rs.at(-1)};});
   await a.waitForFunction(({id,count})=>(window.qaDoorReplies??[]).filter(x=>x.requestId===id&&x.result==='applied').length>count,replay,{timeout:20000});
   assert.deepEqual(await a.evaluate(id=>window.qaDoorReplies.filter(x=>x.requestId===id&&x.result==='applied').at(-1),replay.id),replay.receipt);
  }
  // Negative requests use the peer's own fresh revision, not the
  // authenticated owner's request. Neither its own actor at an undisclosed
  // door nor the foreign character is authorised to interact.
  for(const foreign of [false,true]){
   const id=await b.evaluate(({grid,profile,current,foreign})=>{const s=window.coopReplica.get(),id=crypto.randomUUID().replaceAll('-','');window.qaDoorSocket.send(JSON.stringify({account:window.qaDoorAccount,op:'command',command:{requestId:id,epoch:s.epoch,rev:s.state.rev,actor:foreign?profile:s.state.privates[0].profile,action:'battle-door-'+(current?'close':'open'),grid,turnGeneration:s.generation}}));return id;},{grid,profile,current,foreign});
   await b.waitForFunction(id=>(window.qaDoorReplies??[]).some(x=>x.requestId===id&&x.result==='forbidden'),id,{timeout:20000});
   assert.equal((await view(b)).generation,g);
  }
  fs.writeFileSync(artifact+'/door-action-qa-result.json',JSON.stringify({result:'passed',grid,profile,open:current,generation:g,world:own.world}));
  console.log('PASS originally untracked adjacent door projected; ordinary original open and close, exact replay and private view');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
