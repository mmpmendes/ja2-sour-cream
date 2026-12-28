const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,mode,artifact]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
  const [owner,alice]=await Promise.all([browser.newContext(),browser.newContext()]);
  for(const ctx of [owner,alice])await ctx.addInitScript(()=>{
    const original=WebSocket.prototype.addEventListener;
    WebSocket.prototype.addEventListener=function(type,callback,...opts){
      if(type!=='message'||typeof callback!=='function')return original.call(this,type,callback,...opts);
      window.qaSocket=this;window.qaReplies=[];return original.call(this,type,function(e){window.qaState=JSON.parse(e.data);if(window.qaState.command)window.qaReplies.push(window.qaState.command);return callback.call(this,e);},...opts);
    };
  });
  for(const [ctx,username] of [[owner,'owner'],[alice,'Alice']]){
    assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
  }
  const a=await owner.newPage(),b=await alice.newPage();
  async function enter(page){
    await page.goto(base+'/coop');
    await page.locator('article').filter({has:page.getByRole('heading',{name:'Tactical projection QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();
    await page.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});
    await page.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();
    await page.locator('#wallet-balances').getByText(/Saldo pessoal:/).waitFor();
  }
  const st=p=>p.evaluate(()=>window.qaState);
  const balance=async p=>{const s=await p.locator('#wallet-balances').textContent();const m=/Saldo pessoal: \$(\d+) · Tesouraria: \$(\d+)/.exec(s);assert(m,s);return [Number(m[1]),Number(m[2])];};
  await Promise.all([enter(a),enter(b)]);



  const [first,second,eta]=process.env.SOURCREAM_COOP_M2_ENCOUNTER_EXPECT.split(' ').map(Number);
  const ownA=async()=>await a.locator('#own-roster').textContent(),ownB=async()=>await b.locator('#own-roster').textContent();
  assert.deepEqual(await balance(a),[14625,9750]);assert.deepEqual(await balance(b),[14625,9750]);

  const fs=require('node:fs');

  const stateDone=async(p,g)=>{await p.getByText('Turno confirmado.',{exact:true}).waitFor({timeout:135000});await p.waitForFunction(g=>window.qaState?.generation>g&&window.qaState?.round?.owner>0&&window.qaState.phase==='paused',g,{timeout:30000});};
  async function end(p){const v=await st(p);assert(v.round?.owner>0);await p.locator('#end-turn').click();await stateDone(p,v.generation);return st(p);}
  async function wrong(p,actor,gen,expected){
    const id=require('node:crypto').randomUUID().replaceAll('-','');
    await p.evaluate(async({actor,gen,id})=>{const s=window.qaState,r=s.round;const account=(await(await fetch('/api/auth/session')).json()).id;
      window.qaSocket.send(JSON.stringify({account,op:'command',command:{epoch:s.epoch,rev:s.world,actor,action:'end-turn',turnEncounter:r.encounter,turnRound:r.round,turnIndex:r.index,turnGeneration:gen,turnInterrupt:r.interrupt,requestId:id}}));
    },{actor,gen,id});
    await p.waitForFunction(({id,expected})=>window.qaReplies.some(x=>x.requestId===id&&x.result===expected),{id,expected},{timeout:20000});
  }
  if(mode==='restart'){
    const expected=JSON.parse(fs.readFileSync(artifact+'/interruption-mid.json','utf8'));
    await a.waitForFunction(()=>window.qaState?.round?.interrupt&&window.qaState.round.owner===1,{},{timeout:90000});
    const v=await st(a);assert.deepEqual(v.round,expected.round);assert.equal(v.world,expected.world);assert.equal(v.generation,expected.generation);
    await wrong(a,51,v.generation-1,'stale-view');await wrong(b,52,v.generation,'forbidden');
    assert(await b.locator('#end-turn').isDisabled());assert(!(await a.locator('#end-turn').isDisabled()));
    await end(a);
    await a.waitForFunction(r=>window.qaState?.round?.round>r&&!window.qaState.round.interrupt,expected.round.round,{timeout:135000});
    const final=await st(a);assert.equal(final.world,eta);assert(final.generation>expected.generation);
    fs.writeFileSync(artifact+'/interruption-final.json',JSON.stringify({round:final.round,world:final.world,generation:final.generation}));
    console.log('PASS original interrupt queue and individual owner restored from mid-interrupt checkpoint; last owner returns original interrupted AI, next normal round',JSON.stringify(final.round));
    return;
  }
  await a.getByLabel('Velocidade estratégica').selectOption('4');await b.getByLabel('Velocidade estratégica').selectOption('2');
  await a.waitForFunction(()=>window.qaState?.encounter?.stage==='prebattle'&&window.qaState?.encounter?.entryMask===3&&!window.qaState.permit,{},{timeout:130000});
  await b.waitForFunction(()=>window.qaState?.encounter?.entryMask===3&&!window.qaState.permit,{},{timeout:30000});
  await a.locator('#battle-enter').click();await b.waitForFunction(()=>window.qaState?.battleReadyMask===1);
  await b.locator('#battle-enter').click();await b.getByText('Entrada no combate confirmada.',{exact:true}).waitFor({timeout:75000});
  await a.waitForFunction(()=>window.qaState?.encounter?.stage==='tactical'&&window.qaState?.generation===1,{},{timeout:30000});
  if(!(await st(a)).round)fs.writeFileSync(artifact+'/initiative-ready','ready');else fs.writeFileSync(artifact+'/initiative-natural','ready');
  await a.waitForFunction(()=>window.qaState?.phase==='failed'||window.qaState?.round?.owner>0&&window.qaState.phase==='paused'&&!window.qaState.round.interrupt,{},{timeout:130000});assert.notEqual((await st(a)).phase,'failed');
  await b.waitForFunction(()=>window.qaState?.round?.owner>0&&window.qaState.phase==='paused'&&!window.qaState.round.interrupt,{},{timeout:30000});
  const initial=await st(a);
  assert.equal(initial.world,eta);
  assert.deepEqual(initial.round.order.slice(0,2).map(t=>[t.kind,t.id]),[[1,2],[1,1]]);
  assert.equal(initial.round.order[2].kind,2);
  assert.equal(initial.round.owner,2);
  await end(b);
  await a.waitForFunction(()=>window.qaState?.round?.owner===1&&!window.qaState.round.interrupt,{},{timeout:30000});
  const before=await st(a);
  fs.writeFileSync(artifact+'/interrupt-ready','ready');
  for(let i=0;i<600&&!fs.existsSync(artifact+'/interrupt-go');i++)await new Promise(r=>setTimeout(r,100));
  assert(fs.existsSync(artifact+'/interrupt-go'));
  await end(a);
  await b.waitForFunction(()=>window.qaState?.round?.interrupt&&window.qaState.round.owner===2,{},{timeout:30000});
  const firstInterrupt=await st(b);
  assert.equal(firstInterrupt.world,eta);assert.equal(firstInterrupt.round.round,before.round.round);assert.equal(firstInterrupt.round.index,2);
  assert.equal(firstInterrupt.round.owner,2);assert(firstInterrupt.round.interrupt);assert.deepEqual(firstInterrupt.round.order,before.round.order);
  const old=firstInterrupt.generation;
  assert(await a.locator('#end-turn').isDisabled());assert(!(await b.locator('#end-turn').isDisabled()));
  await wrong(a,51,old,'forbidden');
  await end(b);
  await a.waitForFunction(()=>window.qaState?.round?.interrupt&&window.qaState.round.owner===1,{},{timeout:30000});
  const mid=await st(a);assert.equal(mid.round.index,firstInterrupt.round.index);assert.equal(mid.round.round,firstInterrupt.round.round);assert.equal(mid.world,eta);
  assert.equal(mid.generation,old+1);
  assert(await b.locator('#end-turn').isDisabled());
  fs.writeFileSync(artifact+'/interruption-mid.json',JSON.stringify({round:mid.round,world:mid.world,generation:mid.generation}));
  // Losing one active participant holds the original interrupt.
  await b.close();await a.getByText('Jogadores ligados: 1/2',{exact:true}).waitFor({timeout:20000});
  assert(await a.locator('#end-turn').isDisabled());
  assert.deepEqual((await st(a)).round,mid.round);
  console.log('PASS original two-owner resolved interrupt queue, only B may pass then A, unchanged normal cursor and frozen mid-interrupt after disconnect');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
