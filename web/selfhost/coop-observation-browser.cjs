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
  const firstA=await state(ra),firstB=await state(rb);assert.equal(firstA.world,eta);assert.equal(firstB.world,eta);
  const bOnly=firstB.state.actors.filter(t=>t.owner===0&&!firstA.state.actors.some(x=>x.id===t.id));
  const aOnly=firstA.state.actors.filter(t=>t.owner===0&&!firstB.state.actors.some(x=>x.id===t.id));
  const requireContact=process.env.SOURCREAM_COOP_M3_OBSERVATION_REQUIRE_CONTACT==='1';
  if(requireContact)assert(bOnly.length||aOnly.length,'original encounter did not expose a distinct visible contact; repeat a genuine QA contact fixture');
  const observer=bOnly.length||!aOnly.length?ra:rb,ally=observer===ra?rb:ra,initial=observer===ra?firstA:firstB,otherInitial=observer===ra?firstB:firstA;
  const slot=otherInitial.view,ownSlot=initial.view;
  // Read-only route requires the authenticated account header and another
  // slot from this campaign; not a new game session and not a command.
  const api=await observer.evaluate(async ({cid,slot,ownSlot})=>{const account=(await(await fetch('/api/auth/session')).json()).id;const base=`/api/coop/campaigns/${cid}/observe/`;
    const headers={'X-SourCream-Account':account,'X-SourCream-Sync':'1'};
    const legitimate=await fetch(base+slot,{headers,cache:'no-store'});const frame=await legitimate.json();const unchanged=await fetch(base+`${slot}?afterEpoch=${frame.epoch}&afterGeneration=${frame.generation}&afterRevision=${frame.rev}`,{headers,cache:'no-store'});return {status:legitimate.status,cache:legitimate.headers.get('Cache-Control'),frame,unchanged:unchanged.status,own:(await fetch(base+ownSlot,{headers})).status,wrong:(await fetch(base+slot,{headers:{...headers,'X-SourCream-Account':'other'}})).status,post:(await fetch(base+slot,{method:'POST',headers})).status};},{cid,slot,ownSlot});
  assert.equal(api.status,200);assert.equal(api.unchanged,204);assert.equal(api.cache,'no-store');assert.equal(api.own,404);assert.equal(api.wrong,403);assert([403,405].includes(api.post));
  assert.deepEqual(Object.keys(api.frame).sort(),['actors','epoch','generation','kind','rev','sector','v','view'].sort());assert.equal(api.frame.view,slot);assert.equal(api.frame.generation,otherInitial.generation);assert.deepEqual(api.frame.actors,otherInitial.state.actors);
  await observer.locator('#replica-observe').selectOption(String(slot));
  await observer.waitForFunction(slot=>{const s=window.coopReplica.get();return s.observeSlot===slot&&s.observedFrame&&s.lastDraw?.observed===slot;},slot,{timeout:30000});
  let followed=await state(observer);assert.deepEqual(followed.observedFrame.actors,otherInitial.state.actors);assert.equal(followed.lastDraw.ground,0);assert.equal(await observer.locator('#replica-inventory').textContent(),'');assert(await observer.locator('#replica-commands').isHidden());
  assert.deepEqual(followed.camera,initial.camera);assert.deepEqual((await state(ally)).camera,otherInitial.camera);
  const exclusive=followed.observedFrame.actors.filter(t=>t.owner===0&&!initial.state.actors.some(x=>x.id===t.id));if(requireContact)assert(exclusive.length);
  console.log('Original contacts absent from own projection, visible only in read-only ally perspective',exclusive.map(t=>t.id));
  await observer.evaluate(()=>window.coopReplica.queueCommand('combat-walk',{grid:0}));assert.equal((await state(observer)).request,null);
  const pan=followed.observeCamera.x<1480?'#pan-right':'#pan-left';await observer.locator(pan).click();await observer.waitForFunction(old=>window.coopReplica.get().observeCamera.x!==old,followed.observeCamera.x);
  assert.deepEqual((await state(ally)).camera,otherInitial.camera);assert.deepEqual((await state(observer)).camera,initial.camera);
  await observer.locator('#replica-observe').selectOption('0');
  await observer.waitForFunction(()=>{const s=window.coopReplica.get();return s.observeSlot===0&&s.lastDraw?.observed===0;},{},{timeout:30000});
  const sa=await state(ra),sb=await state(rb);assert.deepEqual(sa.camera,firstA.camera);assert.deepEqual(sb.camera,firstB.camera);assert.deepEqual(sa.state,firstA.state);assert.deepEqual(sb.state,firstB.state);assert.equal(sa.generation,firstA.generation);assert.equal(sa.world,eta);assert.equal((await state(observer)).observedFrame,null);
  const retain=s=>({grid:own(s).grid,ap:priv(s).ap,height:own(s).height});
  fs.writeFileSync(artifact+'/combat-final.json',JSON.stringify({generation:sa.generation,world:sa.world,round:sa.round,a:retain(sa),b:retain(sb)}));
  console.log('PASS ally read-only observation, exact authorized public actors, no AP/life/inventory/ground, independent pan and return to own original view');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
