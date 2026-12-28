const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,mode,artifact,data]=process.argv.slice(2);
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
  if(mode!=='restart'){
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
  fs.writeFileSync(artifact+'/aid-ready','ready');
  await a.waitForFunction(g=>window.qaState?.generation>g&&window.qaState?.round?.owner>0&&window.qaState.phase==='paused',initial.generation,{timeout:130000});
  for(let i=0;i<100&&!fs.existsSync(artifact+'/aid-fixture');i++)await new Promise(r=>setTimeout(r,100));assert(fs.existsSync(artifact+'/aid-fixture'));
  }
  await Promise.all([a.close(),b.close()]);
  async function replica(ctx){
    const p=await ctx.newPage();p.on('pageerror',e=>console.error('page',e.message));
    await p.goto(base+'/coop/replica/'+cid);
    await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});
    await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});
    await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});
    await p.locator('#replica-start').click();
    await p.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null&&window.coopReplica?.get().round?.owner>0,{},{timeout:120000});
    return p;
  }
  const [ra,rb]=await Promise.all([replica(owner),replica(alice)]);
  const state=p=>p.evaluate(()=>window.coopReplica.get());
  await Promise.all([ra.getByText(/Ligados: 2\/2/).waitFor(),rb.getByText(/Ligados: 2\/2/).waitFor()]);
  const firstView=await state(ra),actor=firstView.round.owner===1?ra:rb,other=actor===ra?rb:ra;
  const own=s=>s.state.actors.find(x=>x.id===s.profile),priv=s=>s.state.privates.find(x=>x.profile===s.profile);
  const key=s=>({turnEncounter:s.round.encounter,turnRound:s.round.round,turnIndex:s.round.index,turnGeneration:s.generation,turnInterrupt:s.round.interrupt});
  const result=async(p)=>{await p.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:130000});return (await state(p)).lastCommand;};
  if(mode==='restart'){
    const expected=JSON.parse(fs.readFileSync(artifact+'/combat-final.json','utf8'));
    for(const [p,s] of [[ra,expected.a],[rb,expected.b]]){const now=await state(p);assert.equal(now.generation,expected.generation);assert.equal(now.world,expected.world);assert.deepEqual(now.round,expected.round);assert.equal(own(now).grid,s.grid);assert.equal(priv(now).ap,s.ap);assert.equal(own(now).height,s.height);}
    console.log('PASS original combat action grid, posture, AP, round and world after restart');return;
  }
  const [helperId,patientId,patientLife,patientBleeding]=fs.readFileSync(artifact+'/aid-fixture','utf8').trim().split(' ').map(Number);
  const helper=helperId===51?ra:rb,patient=helper===ra?rb:ra;
  let before=await state(helper);assert(before.aidEnabled&&before.hostile);assert.equal(before.round.owner,before.view);assert.equal(before.world,eta);
  let injured=await state(patient);assert.equal(injured.profile,patientId);assert.equal(priv(injured).life,patientLife);assert.equal(patientBleeding,10);
  assert(before.state.actors.some(t=>t.id===patientId&&t.owner!==before.view),'nearby ally must be visible to actual helper');
  const kit=priv(before).inventory.find(x=>x.item===201&&x.count===1);assert(kit,'original kit absent');
  async function equip(slot,expected){const prev=await state(helper);await helper.locator('#replica-equip').selectOption(String(slot));await helper.locator('#replica-equip-use').click();const swap=await result(helper);if(swap.result==='rejected')return false;assert.equal(swap.result,'applied');assert.equal(swap.outcome,'complete');await helper.waitForFunction(([g,item])=>{const s=window.coopReplica.get();return s.generation===g&&s.state?.actors.find(a=>a.id===s.profile)?.held===item;},[swap.generation,expected],{timeout:30000});assert.equal(priv(await state(helper)).ap,priv(prev).ap);return true;}
  if(kit.slot!==5){
   if(!await equip(kit.slot,201)){
    const current=await state(helper);const empty=[7,8,9,10].find(slot=>!priv(current).inventory.some(i=>i.slot===slot));assert(empty,'no original empty large pocket');assert(await equip(empty,0));assert(await equip(kit.slot,201));
   }
  }
  before=await state(helper);assert.equal(own(before).held,201);const initialRound=before.round.round;
  const peer=await state(patient);await patient.evaluate(o=>window.coopReplica.queueCommand('combat-aid',o),{...key(peer),grid:own(before).grid,contactId:helperId});assert.equal((await result(patient)).result,'forbidden');
  await helper.locator('#replica-aid').selectOption(String(patientId));await helper.locator('#replica-aid-use').click();const response=await result(helper);console.log('Original aid start',response);assert.equal(response.result,'applied');assert.equal(response.outcome,'complete');
  await helper.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.state;},response.generation,{timeout:30000});
  // Original aid is a continuing service. Let the original collective round
  // boundary apply its actual resource use and wound service, not a local hack.
  for(let turn=0;turn<6;turn++){
   const current=await state(ra);if(current.round.round>initialRound)break;
   const player=current.round.owner===1?ra:rb;const prev=await state(player);assert(prev.round.owner===prev.view);
   await player.locator('#replica-end-turn').click();const end=await result(player);assert.equal(end.result,'applied');
   await ra.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation>g&&s.round?.owner>0;},prev.generation,{timeout:130000});
  }
  const generation=(await state(ra)).generation;await Promise.all([ra,rb].map(p=>p.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.state&&s.round;},generation,{timeout:30000})));
  const sa=await state(ra),sb=await state(rb);assert(sa.round.round>initialRound);assert.equal(sa.world,eta);assert.equal(sa.generation,sb.generation);
  const retain=s=>({grid:own(s).grid,ap:priv(s).ap,height:own(s).height});
  fs.writeFileSync(artifact+'/combat-final.json',JSON.stringify({generation:sa.generation,world:sa.world,round:sa.round,a:retain(sa),b:retain(sb)}));
  console.log('PASS direct allied original service, no recipient confirmation, original round advanced at fixed world');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
