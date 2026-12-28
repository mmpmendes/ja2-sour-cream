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
  if(mode==='restart'){
    const expected=JSON.parse(fs.readFileSync(artifact+'/round-final.json','utf8'));
    await a.waitForFunction(()=>window.qaState?.round?.owner>0,{},{timeout:90000});
    const v=await st(a);assert.deepEqual(v.round,expected.round);assert.equal(v.world,expected.world);assert.equal(v.generation,expected.generation);
    console.log('PASS original initiative cursor, round, participant order, world and checkpoint persisted after restart');return;
  }
  await a.getByLabel('Velocidade estratégica').selectOption('4');await b.getByLabel('Velocidade estratégica').selectOption('2');
  await a.waitForFunction(()=>window.qaState?.encounter?.stage==='prebattle'&&window.qaState?.encounter?.entryMask===3&&!window.qaState.permit,{},{timeout:130000});
  await b.waitForFunction(()=>window.qaState?.encounter?.entryMask===3&&!window.qaState.permit,{},{timeout:30000});
  await a.locator('#battle-enter').click();await b.waitForFunction(()=>window.qaState?.battleReadyMask===1);
  await b.locator('#battle-enter').click();await b.getByText('Entrada no combate confirmada.',{exact:true}).waitFor({timeout:75000});
  await a.waitForFunction(()=>window.qaState?.encounter?.stage==='tactical'&&window.qaState?.generation===1,{},{timeout:30000});
  assert.equal((await st(a)).world,eta);
  // Only for this synthetic QA, start the legitimate original combat mode
  // if the normal original tactical insertion hasn't already done so.
  if(!(await st(a)).round){
    fs.writeFileSync(artifact+'/initiative-ready','ready');
  }else fs.writeFileSync(artifact+'/initiative-natural','ready');
  await a.waitForFunction(()=>window.qaState?.phase==='failed'||window.qaState?.round?.owner>0&&window.qaState.phase==='paused'&&!window.qaState.round.interrupt,{},{timeout:130000});assert.notEqual((await st(a)).phase,'failed');
  await b.waitForFunction(()=>window.qaState?.round?.owner>0&&window.qaState.phase==='paused'&&!window.qaState.round.interrupt,{},{timeout:30000});
  const initial=await st(a);assert.equal(initial.world,eta);assert.equal(initial.round.round,1);
  assert(initial.round.order.some(t=>t.kind===1&&t.id===1));assert(initial.round.order.some(t=>t.kind===1&&t.id===2));assert(initial.round.order.some(t=>t.kind===2&&t.id===0));
  assert(initial.round.order.every(t=>Object.keys(t).sort().join(',')==='id,kind'));
  const r=initial.round,other=r.owner===1?b:a;
  const bad='1234567890abcdef1234567890abcdef';
  await other.evaluate(async({bad,r,eta})=>{
    const account=(await(await fetch('/api/auth/session')).json()).id;
    window.qaSocket.send(JSON.stringify({account,op:'command',command:{epoch:window.qaState.epoch,rev:eta,actor:r.owner===1?52:51,action:'end-turn',turnEncounter:r.encounter,turnRound:r.round,turnIndex:r.index,turnGeneration:window.qaState.generation,turnInterrupt:r.interrupt,requestId:bad}}));
  },{bad,r,eta});
  await other.waitForFunction(bad=>window.qaReplies.some(x=>x.requestId===bad&&x.result==='forbidden'),bad,{timeout:15000});
  const owners=[];
  for(let i=0;i<2;i++){
    const prev=await st(a);assert(prev.round&&!prev.round.interrupt);
    const owner=prev.round.owner===1?a:b, nonowner=prev.round.owner===1?b:a;
    assert(prev.round.owner===1||prev.round.owner===2);owners.push(prev.round.owner);
    assert(await nonowner.locator('#end-turn').isDisabled());assert(!(await owner.locator('#end-turn').isDisabled()));
    await owner.locator('#end-turn').click();
    await owner.getByText('Turno confirmado.',{exact:true}).waitFor({timeout:135000});
    await a.waitForFunction(g=>window.qaState?.generation>g&&window.qaState?.round?.owner>0&&window.qaState.phase==='paused',prev.generation,{timeout:30000});
    const next=await st(a);assert.equal(next.world,eta);
    assert(next.round.round>prev.round.round||next.round.index>prev.round.index);
    console.log('Original next turn',JSON.stringify({from:prev.round,to:next.round,world:next.world,generation:next.generation}));
  }
  assert.equal(new Set(owners).size,2);
  const final=await st(a);assert(final.round&&final.round.round>=2);
  fs.writeFileSync(artifact+'/round-final.json',JSON.stringify({round:final.round,world:final.world,generation:final.generation}));
  console.log('PASS original individual player turns and original enemy faction transition; deterministic next round and unchanged strategic clock');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
