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
  const [first,second,eta]=process.env.SOURCREAM_COOP_M2_ENCOUNTER_EXPECT.split(' ').map(Number);
  async function atPbi(group,y,mask){
   await Promise.all([a,b].map(p=>p.waitForFunction(({group,eta})=>window.qaState?.encounter?.stage==='prebattle'&&window.qaState.encounter.active.group===group&&window.qaState.world===eta&&window.qaState.paused&&!window.qaState.permit,{group,eta},{timeout:140000})));
   for(const p of [a,b]){const data=await st(p);console.log("Original current prebattle",JSON.stringify(data.encounter));assert.equal(data.world,eta);assert.equal(data.encounter.active.x,13);assert.equal(data.encounter.active.y,y);assert.equal(data.encounter.autoMask,mask);assert.equal(data.encounter.entryMask,mask);assert.equal(data.encounter.waiting.length,0);assert(!Object.hasOwn(data.encounter,'dueReady'));}
  }
  if(mode==='first'){
   await Promise.all([a,b].map(p=>p.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor()));
   await a.getByLabel('Velocidade estratégica').selectOption('4');await b.getByLabel('Velocidade estratégica').selectOption('2');
   await atPbi(first,2,1);assert(await b.locator('#battle-auto').isDisabled());assert(!(await a.locator('#battle-auto').isDisabled()));
   console.log('Original first encounter',JSON.stringify((await st(a)).encounter));
   await a.locator('#battle-auto').click();
   await atPbi(second,3,2);const result=await st(a);assert.equal(result.autoResult.outcome,'victory');assert.equal(result.autoResult.mask,1);assert.equal(result.autoResult.generation,1);assert.equal(result.generation,1);assert.equal(result.world,eta);
   assert(await a.locator('#battle-auto').isDisabled());assert(!(await b.locator('#battle-auto').isDisabled()));
   fs.writeFileSync(artifact+'/due-first.json',JSON.stringify({result:result.autoResult,world:result.world,generation:result.generation,encounter:result.encounter}));
   console.log('PASS first original outcome and second due PBI at exact same world, only second owner may approve');return;
  }
  if(mode==='second'){
   await atPbi(second,3,2);const saved=JSON.parse(fs.readFileSync(artifact+'/due-first.json','utf8')),s=await st(a);assert.equal(s.generation,saved.generation);assert.equal(s.world,saved.world);assert.deepEqual(s.autoResult,saved.result);assert.equal(s.encounter.save,0);assert.deepEqual({...s.encounter,save:saved.encounter.save},saved.encounter);
   console.log('PASS restored prior committed result and replayed the same original due encounter without moving clock');
   await b.locator('#battle-auto').click();await a.waitForFunction(()=>window.qaState?.autoResult?.generation===2||window.qaState?.phase==='failed',{},{timeout:140000});const final=await st(a);assert.notEqual(final.phase,'failed');assert.equal(final.autoResult.outcome,'victory');assert.equal(final.autoResult.mask,2);assert.equal(final.world,eta);assert.equal(final.generation,2);
   await b.waitForFunction(()=>window.qaState?.autoResult?.generation===2);assert.deepEqual((await st(b)).autoResult,final.autoResult);
   fs.writeFileSync(artifact+'/due-final.json',JSON.stringify({result:final.autoResult,world:final.world,generation:final.generation}));console.log('PASS second owner resolves original encounter at same world');return;
  }
  const saved=JSON.parse(fs.readFileSync(artifact+'/due-final.json','utf8'));const s=await st(a);assert.deepEqual(s.autoResult,saved.result);assert.equal(s.generation,2);assert.equal(s.world,eta);assert.equal(s.encounter.stage,'none');console.log('PASS two original outcomes and no remaining active encounter after second restart');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
