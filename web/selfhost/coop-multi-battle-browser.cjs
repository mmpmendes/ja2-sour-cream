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
  if(mode==='restart'){
    await a.waitForFunction(()=>window.qaState?.encounter?.stage==='tactical',{},{timeout:90000});
    const v=await st(a);assert.equal(v.world,eta);assert.equal(v.generation,1);
    assert.deepEqual(v.encounter.active,{group:first,x:14,y:2,z:0});assert.deepEqual(v.encounter.waiting,[]);
    const rowsA=await ownA(),rowsB=await ownB();assert(rowsA.includes('Grupo '+first));assert(rowsB.includes('Grupo '+second));
    console.log('PASS actual B14 joint battle, independent squads and exact checkpoint persisted after restart');
    await Promise.all([a.close(),b.close()]);await new Promise(r=>setTimeout(r,3500));
    const data=process.env.SOURCREAM_COOP_ENGINE_GAME_ROOT+'/data';
    const pa=await owner.newPage(),pb=await alice.newPage();
    async function render(p){
      await p.goto(base+'/coop/replica/'+cid);
      await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});
      await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});
      await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});
      await p.locator('#replica-start').click();
      await p.getByText(/Ligados: 2\/2/).waitFor({timeout:150000});
      await p.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null&&window.coopReplica?.get().state?.sector?.[0]===14,{},{timeout:150000});
    }
    await Promise.all([render(pa),render(pb)]);
    const ra=await pa.evaluate(()=>window.coopReplica.get()),rb=await pb.evaluate(()=>window.coopReplica.get());
    assert.deepEqual(ra.localSector,[14,2,0]);assert.deepEqual(rb.localSector,[14,2,0]);
    assert.deepEqual(ra.state.privates.map(x=>x.profile),[51]);assert.deepEqual(rb.state.privates.map(x=>x.profile),[52]);
    assert.equal(ra.generation,1);assert.equal(rb.generation,1);
    await pa.locator('#pan-right').click();
    await pa.waitForFunction(x=>window.coopReplica.get().lastDraw?.x!==x,ra.lastDraw.x);
    assert.equal((await pb.evaluate(()=>window.coopReplica.get())).lastDraw.x,rb.lastDraw.x);
    for(const p of [pa,pb])assert.equal(await p.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);
    console.log('PASS both real WASM battle views have own private actor and independent camera');
    return;
  }
  await a.getByLabel('Velocidade estratégica').selectOption('4');await b.getByLabel('Velocidade estratégica').selectOption('2');
  await a.waitForFunction(()=>window.qaState?.encounter?.stage==='prebattle'&&window.qaState?.encounter?.entryMask===3&&!window.qaState.permit,{},{timeout:130000});
  await b.waitForFunction(()=>window.qaState?.encounter?.entryMask===3&&!window.qaState.permit,{},{timeout:30000});
  assert.equal((await st(a)).world,eta);assert.equal((await st(b)).world,eta);
  assert.deepEqual((await st(a)).encounter.waiting,[]);
  assert(!(await a.locator('#battle-enter').isDisabled()));assert(!(await b.locator('#battle-enter').isDisabled()));
  const id='1234567890abcdef1234567890abcdef';
  await b.evaluate(async({id,eta,first})=>{
    const account=(await(await fetch('/api/auth/session')).json()).id;
    window.qaSocket.send(JSON.stringify({account,op:'command',command:{epoch:window.qaState.epoch,rev:eta,actor:51,action:'battle-enter',battleGroup:first,requestId:id}}));
  },{id,eta,first});
  await b.waitForFunction(id=>window.qaReplies.some(x=>x.requestId===id&&x.result==='forbidden'),id,{timeout:15000});
  await a.locator('#battle-enter').click();await a.getByText('Pronto. A aguardar os restantes participantes.',{exact:true}).waitFor({timeout:30000});
  await b.waitForFunction(()=>window.qaState?.battleReadyMask===1);
  assert(await a.locator('#battle-enter').isDisabled());assert(!(await b.locator('#battle-enter').isDisabled()));
  await new Promise(r=>setTimeout(r,2500));
  const held=await st(b);assert.equal(held.world,eta);assert.equal(held.generation,0);assert.equal(held.encounter.stage,'prebattle');assert.equal(held.battleReadyMask,1);
  await b.locator('#battle-enter').click();
  await b.getByText('Entrada no combate confirmada.',{exact:true}).waitFor({timeout:75000});
  await a.waitForFunction(()=>window.qaState?.encounter?.stage==='tactical'&&window.qaState?.generation===1,{},{timeout:30000});
  await b.waitForFunction(()=>window.qaState?.encounter?.stage==='tactical'&&window.qaState?.generation===1,{},{timeout:30000});
  const sa=await st(a),sb=await st(b);
  assert.equal(sa.world,eta);assert.equal(sb.world,eta);assert(sa.paused&&sb.paused);assert(!sa.permit&&!sb.permit);
  assert.deepEqual(sa.encounter.active,{group:first,x:14,y:2,z:0});assert.deepEqual(sa.encounter.waiting,[]);
  assert.deepEqual(sa.encounter,sb.encounter);
  const rowsA=await ownA(),rowsB=await ownB();assert(rowsA.includes('Grupo '+first));assert(rowsB.includes('Grupo '+second));
  assert.deepEqual(await balance(a),[14625,9750]);assert.deepEqual(await balance(b),[14625,9750]);
  console.log('PASS joint original prebattle, only actual owners consent, first vote leaves checkpoint and original battle held, second starts normal original automatic deployment');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
