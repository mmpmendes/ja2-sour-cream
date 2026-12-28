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
  let player=actor,opponent=other;
  let before=await state(player);assert(before.combatActionsEnabled&&before.hostile);assert.equal(before.world,eta);
  // Requests cannot select an ally or hidden/unprojected contact at any grid.
  const ownGrid=own(before).grid;
  await player.evaluate(o=>window.coopReplica.queueCommand('combat-contact',o),{...key(before),grid:ownGrid,contactId:51});assert.equal((await result(player)).result,'invalid');
  await player.evaluate(o=>window.coopReplica.queueCommand('combat-contact',o),{...key(before),grid:ownGrid,contactId:1200});assert.equal((await result(player)).result,'forbidden');
  let applied=null;
  for(let turn=0;turn<6&&!applied;turn++){
    const present=await state(ra);player=present.round.owner===1?ra:rb;opponent=player===ra?rb:ra;
    await player.waitForFunction(()=>window.coopReplica.get().state&&window.coopReplica.get().round?.owner===window.coopReplica.get().view,{},{timeout:30000});
    before=await state(player);
    const contacts=before.state.actors.filter(t=>t.owner===0&&t.team!==0&&t.team!==3&&t.level===0);
    console.log('current original player and visible contacts',before.profile,own(before).held,priv(before).ap,contacts.map(t=>[t.id,t.grid,t.team]));
    if((own(before).held===203||own(before).held===0)&&priv(before).inventory.some(i=>i.slot===6&&i.item===4)){
      await player.locator('#replica-equip').selectOption('6');await player.locator('#replica-equip-use').click();const swap=await result(player);console.log('original same-merc equipment',swap);assert.equal(swap.result,'applied');assert.equal(swap.outcome,'complete');await player.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.state?.actors.find(a=>a.id===s.profile)?.held===4;},swap.generation);const equipped=await state(player);assert.equal(priv(equipped).ap,priv(before).ap);before=equipped;
    }
    for(const t of contacts){
      const peer=await state(opponent);await opponent.evaluate(o=>window.coopReplica.queueCommand('combat-contact',o),{...key(peer),grid:t.grid,contactId:t.id});assert.equal((await result(opponent)).result,'forbidden');
      await player.locator('#replica-contact').selectOption(String(t.id));await player.locator('#replica-contact-use').click();
      const reply=await result(player);console.log('original contact response',JSON.stringify(reply));
      if(reply.result==='rejected')continue;assert.equal(reply.result,'applied');
      await player.waitForFunction(([g,r])=>{const s=window.coopReplica.get();return s.generation===g&&s.state.rev>r;},[reply.generation,before.state.rev],{timeout:30000});
      const after=await state(player);assert.equal(after.world,eta);
      if(reply.outcome==='complete'){assert(priv(after).ap<priv(before).ap);applied=reply;break;}
      if(after.round?.owner!==after.view)break;
      before=after;
    }
    if(applied)break;
    const prev=await state(player);if(prev.round.owner!==prev.view)continue;
    await player.locator('#replica-end-turn').click();const end=await result(player);assert.equal(end.result,'applied');
    await ra.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation>g&&s.round?.owner>0;},prev.generation,{timeout:130000});
  }
  assert(applied,'no actual completed original contact action');
  await Promise.all([ra,rb].map(p=>p.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.state&&s.round;},applied.generation,{timeout:30000})));
  const sa=await state(ra),sb=await state(rb);const retain=s=>({grid:own(s).grid,ap:priv(s).ap,height:own(s).height});
  fs.writeFileSync(artifact+'/combat-final.json',JSON.stringify({generation:sa.generation,world:sa.world,round:sa.round,a:retain(sa),b:retain(sb)}));
  console.log('PASS original game contact action, original AP and allied/hidden contact rejection');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
