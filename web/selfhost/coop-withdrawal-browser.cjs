const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,mode,artifact,data]=process.argv.slice(2);
 const finalCase=process.env.SOURCREAM_COOP_M3_WITHDRAWAL_CASE==='final';
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
  const [owner,alice]=await Promise.all([browser.newContext(),browser.newContext()]);
  for(const ctx of [owner,alice])await ctx.addInitScript(()=>{
    const original=WebSocket.prototype.addEventListener;
    WebSocket.prototype.addEventListener=function(type,callback,...opts){
      if(type!=='message'||typeof callback!=='function')return original.call(this,type,callback,...opts);
      window.qaSocket=this;window.qaReplies=[];return original.call(this,type,function(e){window.qaState=JSON.parse(e.data);if(window.qaState.roster)window.qaRoster=window.qaState.roster;if(window.qaState.command)window.qaReplies.push(window.qaState.command);return callback.call(this,e);},...opts);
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
    await p.waitForFunction(()=>window.coopReplica?.get().engineReady&&window.coopReplica?.get().epoch>0&&(window.coopReplica?.get().round?.owner>0||window.qaState?.phase==='paused'),{},{timeout:120000});
    return p;
  }
  const [ra,rb]=await Promise.all([replica(owner),replica(alice)]);
  const state=p=>p.evaluate(()=>window.coopReplica.get());
  await Promise.all([ra.getByText(/Ligados: 2\/2/).waitFor(),rb.getByText(/Ligados: 2\/2/).waitFor()]);
  const firstView=await state(ra),actor=firstView.round?.owner===1?ra:rb,other=actor===ra?rb:ra;
  const own=s=>s.state.actors.find(x=>x.id===s.profile),priv=s=>s.state.privates.find(x=>x.profile===s.profile);
  const key=s=>({turnEncounter:s.round.encounter,turnRound:s.round.round,turnIndex:s.round.index,turnGeneration:s.generation,turnInterrupt:s.round.interrupt});
  const result=async(p)=>{await p.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:130000});return (await state(p)).lastCommand;};
  const strategic=async p=>await p.evaluate(()=>({...window.qaState,roster:window.qaRoster}));
  const verify=async(expected)=>{
    const leaving=expected.slot===1?ra:rb,hold=leaving===ra?rb:ra;
    await leaving.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.state===null&&s.hostile;},expected.generation,{timeout:35000});
    await hold.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.state&&s.hostile&&(!s.round||s.round.owner===s.view);},expected.generation,{timeout:35000});
    const l=await state(leaving),h=await state(hold),ls=await strategic(leaving),hs=await strategic(hold);
    assert.equal(l.world,expected.world);assert.equal(h.world,expected.world);assert.equal(l.generation,h.generation);assert.equal(l.state,null);assert(own(h));
    const m=ls.roster.find(x=>x.profile===l.profile);assert(m);assert.equal(m.state,'active');assert.equal(m.slot,expected.slot);assert.equal(m.group,expected.group);
    assert(m.between?(m.nextX===expected.destX&&m.nextY===expected.destY&&m.eta>expected.world/60):(m.x===expected.destX&&m.y===expected.destY),JSON.stringify(m));
    const hm=hs.roster.find(x=>x.profile===h.profile);assert.equal(hm.x,expected.x);assert.equal(hm.y,expected.y);assert(!hm.between);
    assert.deepEqual(l.round,h.round);if(!finalCase)assert(h.round?.owner===h.view);console.log('original withdrawal route',JSON.stringify({leaving:m,holding:hm,round:h.round,world:h.world}));
    return {round:h.round,grid:own(h).grid,ap:priv(h).ap};
  };
  const finalVerify=async(expected)=>{
    for(const p of [ra,rb]){
      await p.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.state===null&&!s.round&&!s.hostile&&window.qaRoster?.some(m=>m.profile===s.profile&&m.between&&m.nextX===13&&m.nextY===2);},expected.generation,{timeout:35000});
      const st=await state(p),r=await strategic(p);assert.equal(st.world,expected.world);assert.equal(st.round,null);assert.equal(st.hostile,false);
      const member=r.roster.find(x=>x.profile===st.profile);assert(member&&member.state==='active'&&member.between&&member.nextX===13&&member.nextY===2&&member.eta>expected.world/60,JSON.stringify(member));
      console.log('original final retreat route',JSON.stringify(member));
    }
  };
  if(mode==='restart'){
    const expected=JSON.parse(fs.readFileSync(artifact+'/combat-final.json','utf8'));
    if(finalCase){await finalVerify(expected);console.log('PASS original last-team withdrawal restored on map after restart');return;}
    const actual=await verify(expected);
    assert.deepEqual(actual,expected.remaining);console.log('PASS original owned withdrawal route and remaining tactical turn persist after restart');return;
  }
  await Promise.all([ra,rb].map(p=>p.waitForFunction(()=>window.coopReplica.get().state&&window.coopReplica.get().lastDraw!==null,{},{timeout:30000})));
  const before=await state(actor),wrong=await state(other);assert(before.withdrawalEnabled);assert(before.hostile);assert.equal(before.world,eta);
  const original=await strategic(actor),member=original.roster.find(x=>x.profile===before.profile);assert(member&&!member.between);
  assert(await other.locator('#replica-retreat').isDisabled());
  await other.evaluate(o=>window.coopReplica.queueCommand('combat-retreat',o),{direction:3,...key(wrong)});assert.equal((await result(other)).result,'forbidden');
  let reply=null,direction=-1;
  for(const d of [3,0,1,2]){
    await actor.locator('#replica-retreat-direction').selectOption(String(d));await actor.locator('#replica-retreat').click();
    reply=await result(actor);console.log('withdrawal candidate',d,JSON.stringify(reply));
    if(reply.result==='applied'){direction=d;break;}
    assert(['rejected','unavailable'].includes(reply.result),JSON.stringify(reply));
  }
  assert(direction>=0,'original placement is not at an eligible edge');assert.equal(reply.outcome,'withdrawn');assert.equal(reply.generation,before.generation+1);
  const [dx,dy]=[[0,-1],[1,0],[0,1],[-1,0]][direction];
  const expected={slot:before.view,group:member.group,x:member.x,y:member.y,destX:member.x+dx,destY:member.y+dy,generation:reply.generation,world:eta};
  const remaining=await verify(expected);
  if(finalCase){
    const hold=before.view===1?rb:ra;fs.writeFileSync(artifact+'/final-withdrawal-ready','ready');
    await hold.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation>g&&s.state&&s.hostile&&(!s.round||s.round.owner===s.view);},expected.generation,{timeout:40000});
    const pre=await state(hold);await hold.locator('#replica-retreat-direction').selectOption('3');await hold.locator('#replica-retreat').click();
    const last=await result(hold);console.log('final withdrawal',JSON.stringify(last));assert.equal(last.result,'applied');assert.equal(last.outcome,'withdrawn-final');assert.equal(last.generation,pre.generation+1);
    const f={generation:last.generation,world:expected.world,round:null};await finalVerify(f);fs.writeFileSync(artifact+'/combat-final.json',JSON.stringify(f));
    console.log('PASS last original group returned to map without strategic clock warp');return;
  }
  fs.writeFileSync(artifact+'/combat-final.json',JSON.stringify({...expected,round:remaining.round,remaining}));
  console.log('PASS original owned withdrawal, other player remains in combat and time frozen');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
