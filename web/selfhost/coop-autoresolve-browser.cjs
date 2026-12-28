const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,mode,artifact]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
  const contexts=await Promise.all([browser.newContext(),browser.newContext()]);
  for(const ctx of contexts)await ctx.addInitScript(()=>{
   const orig=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,cb,...rest){if(type!=='message'||typeof cb!=='function')return orig.call(this,type,cb,...rest);window.qaSocket=this;window.qaReplies=[];return orig.call(this,type,function(e){window.qaState=JSON.parse(e.data);if(window.qaState.command)window.qaReplies.push(window.qaState.command);return cb.call(this,e);},...rest);};
  });
  for(let i=0;i<2;i++)assert.equal((await contexts[i].request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username:i?'Alice':'owner',password}})).status(),200);
  const [a,b]=await Promise.all(contexts.map(c=>c.newPage()));const st=p=>p.evaluate(()=>window.qaState);
  await Promise.all([a,b].map(async p=>{await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Tactical projection QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();await p.waitForFunction(()=>window.qaState?.paused&&window.qaState.phase==='paused',{},{timeout:90000});}));
  if(mode==='restart'){
   const saved=JSON.parse(fs.readFileSync(artifact+'/auto-final.json','utf8'));
   await a.waitForFunction(()=>window.qaState?.autoResult,{},{timeout:90000});const s=await st(a);assert.deepEqual(s.autoResult,saved.autoResult);assert.equal(s.generation,saved.generation);assert.equal(s.world,saved.world);console.log('PASS original autoresolve outcome and strategic clock after restart');return;
  }
  await Promise.all([a,b].map(p=>p.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor()));
  const eta=Number(process.env.SOURCREAM_COOP_M2_ENCOUNTER_EXPECT.split(' ')[2]);
  await a.getByLabel('Velocidade estratégica').selectOption('4');await b.getByLabel('Velocidade estratégica').selectOption('2');
  await Promise.all([a,b].map(p=>p.waitForFunction(()=>window.qaState?.encounter?.stage==='prebattle'&&!window.qaState.permit,{},{timeout:140000})));
  const initial=await st(a);assert.equal(initial.world,eta);
  assert(initial.autoResolveEnabled);console.log('Original prebattle',JSON.stringify(initial.encounter));
  if(mode==='invasion'){
   assert.equal(initial.encounter.autoMask,0);assert(await a.locator('#battle-auto').isDisabled());
   const bad='567a8901234567890123456789012345';await a.evaluate(async ({bad,s})=>{const account=(await(await fetch('/api/auth/session')).json()).id;window.qaSocket.send(JSON.stringify({account,op:'command',command:{epoch:s.epoch,rev:s.world,actor:s.profile,battleGroup:s.encounter.active.group,action:'battle-auto',requestId:bad}}));},{bad,s:initial});
   await a.waitForFunction(bad=>window.qaReplies.some(r=>r.requestId===bad&&r.result==='forbidden'),bad);assert.equal((await st(a)).generation,initial.generation);console.log('PASS original invasion disallows autoresolve, no action');return;
  }
  assert.equal(initial.encounter.autoMask,3);assert.equal(initial.encounter.entryMask,3);
  await a.locator('#battle-auto').click();await b.waitForFunction(()=>window.qaState?.autoReadyMask===1&&window.qaState?.battleReadyMask===0);assert.equal((await st(a)).generation,initial.generation);
  await b.locator('#battle-enter').click();await a.waitForFunction(()=>window.qaState?.autoReadyMask===1&&window.qaState?.battleReadyMask===2);assert.equal((await st(a)).generation,initial.generation);
  assert.equal((await st(a)).encounter.stage,'prebattle');console.log('PASS mixed original entry/autoresolve votes do not execute either action');
  await b.locator('#battle-auto').click();
  await a.waitForFunction(()=>window.qaState?.autoResult||window.qaState?.phase==='failed',{},{timeout:140000});const final=await st(a);assert.notEqual(final.phase,'failed');assert(final.autoResult);assert.equal(final.autoResult.mask,3);assert.equal(final.autoResult.world,eta);assert.equal(final.world,eta);assert(final.generation>initial.generation);assert.equal(final.autoResult.generation,final.generation);
  await b.waitForFunction(g=>window.qaState?.autoResult?.generation===g,final.generation);assert.deepEqual((await st(b)).autoResult,final.autoResult);
  fs.writeFileSync(artifact+'/auto-final.json',JSON.stringify({autoResult:final.autoResult,generation:final.generation,world:final.world}));console.log('PASS unanimous original automatic resolution',JSON.stringify(final.autoResult));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
