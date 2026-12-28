const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,artifact,data,mode="normal"]=process.argv.slice(2);
 let baseGeneration=mode==="recover"?2:0;const team=mode==="team";const actors=team?[40,41]:[51,52];
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const [a,b]=await Promise.all([browser.newContext(),browser.newContext()]);
  for(const ctx of [a,b])await ctx.addInitScript(()=>{
   const invoke=WebSocket.prototype.addEventListener,send=WebSocket.prototype.send;
   WebSocket.prototype.addEventListener=function(type,callback,...opts){if(type!=='message'||typeof callback!=='function')return invoke.call(this,type,callback,...opts);window.qaSocket=this;return invoke.call(this,type,function(e){const d=JSON.parse(e.data);window.qaState=d;if(d.roster)window.qaRoster=d.roster;if(d.projection?.kind==='snapshot')window.qaProjection=d.projection;if(d.projection?.kind==='delta'&&window.qaProjection){const old=window.qaProjection;const next={...old,...d};window.qaProjection=next;}return callback.call(this,e);},...opts);};
   WebSocket.prototype.send=function(data){if(window.qaTamperCommand&&typeof data==='string'){const msg=JSON.parse(data);if(msg.op==='command'){Object.assign(msg.command,window.qaTamperCommand);window.qaTamperCommand=null;return send.call(this,JSON.stringify(msg));}}return send.call(this,data);};
  });
  for(const [ctx,username] of [[a,'owner'],[b,'Alice']])assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
  const x=await a.newPage(),y=await b.newPage();
  for(const p of [x,y])p.on('pageerror',e=>console.log('pageerror',e.message));
  async function lobby(p){await p.goto(base+'/coop?parallel=1');await p.locator('article').filter({has:p.getByRole('heading',{name:'Tactical projection QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();await p.waitForFunction(n=>window.qaState?.parallelContext&&window.qaState?.paused&&window.qaState?.online===2&&window.qaState?.roster?.length===n,team?2:1,{timeout:120000});}
  if(team){
   // Start the known original four-merc map fixture in normal mode. Move
   // Bravo's original group(s) from B13 to C13 using the real strategic UI.
   const ordinary=async p=>{await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Tactical projection QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();await p.waitForFunction(()=>window.qaState?.paused&&window.qaState?.online===2&&window.qaRoster?.length===2,{},{timeout:90000});};
   await Promise.all([ordinary(x),ordinary(y)]);
   const yr=await y.evaluate(()=>window.qaRoster);assert.deepEqual(yr.map(m=>m.profile).sort((a,b)=>a-b),[41,52]);
   const groups=new Map(yr.map(m=>[m.group,m]));
   for(const m of groups.values()){
    const options=await y.getByLabel('Grupo próprio a pé').locator('option').evaluateAll(xs=>xs.map(o=>({value:o.value,text:o.textContent})));const choice=options.find(o=>o.text.includes('Grupo '+m.group+' ·'));
    assert(choice);await y.getByLabel('Grupo próprio a pé').selectOption(choice.value);await y.getByLabel('Sector destino').fill('C13');await y.getByRole('button',{name:'Planear deslocação'}).click();await y.getByText(/Deslocação confirmada. Próximo sector: C13/).waitFor({timeout:30000});
   }
   await x.getByLabel('Velocidade estratégica').selectOption('4');await y.getByLabel('Velocidade estratégica').selectOption('2');
   await y.waitForFunction(()=>window.qaRoster?.every(m=>m.x===13&&m.y===3&&!m.between),{},{timeout:180000});
   await x.getByLabel('Velocidade estratégica').selectOption('0');await y.getByLabel('Velocidade estratégica').selectOption('0');
   await Promise.all([x,y].map(p=>p.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:30000})));await new Promise(r=>setTimeout(r,500));
   baseGeneration=(await x.evaluate(()=>window.qaState)).generation;console.log('normal original group arrivals complete',baseGeneration);
   await Promise.all([x.evaluate(()=>window.qaSocket?.close()),y.evaluate(()=>window.qaSocket?.close())]);await new Promise(r=>setTimeout(r,18000));
  }
  await Promise.all([lobby(x),lobby(y)]);console.log("both authenticated strategic sessions ready",mode);
  assert.equal((await x.evaluate(()=>window.qaState)).generation,baseGeneration);assert.equal((await y.evaluate(()=>window.qaState)).generation,baseGeneration);
  const st=p=>p.evaluate(()=>window.qaState);
  const expectedA=team?[[40,13,2],[51,13,2]]:[[51,13,2]],expectedB=team?[[41,13,3],[52,13,3]]:[[52,13,3]];
  assert.deepEqual((await st(x)).roster.map(m=>[m.profile,m.x,m.y]),expectedA);assert.deepEqual((await st(y)).roster.map(m=>[m.profile,m.x,m.y]),expectedB);
  await Promise.all([x.getByRole('button',{name:'Entrar no sector',exact:true}).click(),y.getByRole('button',{name:'Entrar no sector',exact:true}).click()]);
  await Promise.all([x,y].map(p=>p.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:180000})));
  for(const [p,sector] of [[x,[13,2,0]],[y,[13,3,0]]])await p.waitForFunction(({s,g})=>JSON.stringify(window.qaState?.sectorView)===JSON.stringify(s)&&window.qaState?.generation===g,{s:sector,g:baseGeneration+1},{timeout:30000});
  console.log("both original sector entries admitted");
  // Use same normal replica page and authenticated session, not a QA-only UI.
  await Promise.all([x.evaluate(()=>window.qaSocket?.close()),y.evaluate(()=>window.qaSocket?.close())]);await new Promise(r=>setTimeout(r,700));
  await Promise.all([x.goto(base+'/coop/replica/'+cid+'?parallel=1'),y.goto(base+'/coop/replica/'+cid+'?parallel=1')]);
  async function loadReplica(p){
   await p.locator('#replica-folder').waitFor({timeout:30000});await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});
   await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});
   await p.locator('#replica-start').click();await p.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});
   const init=await p.evaluate(()=>window.coopReplica.get());assert(init.lastDraw,init.error||JSON.stringify(init));
   assert.equal(await p.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(f=>f.endsWith('.sav')).length),0);
  }
  await Promise.all([loadReplica(x),loadReplica(y)]);
  for(const [p,actor,sector] of [[x,actors[0],[13,2,0]],[y,actors[1],[13,3,0]]]){
   try{await p.waitForFunction(({actor,sector})=>window.qaState?.commandEnabled&&window.qaState.online===2&&JSON.stringify(window.qaState.sectorView)===JSON.stringify(sector)&&window.coopReplica?.get().state?.actors?.some(q=>q.id===actor),{actor,sector},{timeout:120000});}
   catch(e){console.log('replica diagnostic',actor,await p.evaluate(()=>({state:window.qaState&&{online:window.qaState.online,phase:window.qaState.phase,enabled:window.qaState.commandEnabled,sector:window.qaState.sectorView},projection:window.qaProjection&&{kind:window.qaProjection.kind,sector:window.qaProjection.sector},render:window.coopReplica?.get().state?.sector,body:document.body.innerText.slice(0,250)})));await p.screenshot({path:artifact+'/replica-diagnostic-'+actor+'.png'});throw e;}
  }
  console.log("both normal replica views ready");
  if(team){await x.locator("#replica-actor").selectOption(String(actors[0]));await y.locator("#replica-actor").selectOption(String(actors[1]));}
  const initial=await Promise.all([x.evaluate(id=>window.coopReplica.get().state.actors.find(a=>a.id===id).grid,actors[0]),y.evaluate(id=>window.coopReplica.get().state.actors.find(a=>a.id===id).grid,actors[1])]);
  assert(initial.every(g=>Math.floor(g/160)===Math.floor((g+1)/160)));
  if(mode==="recover")assert.deepEqual(initial,JSON.parse(fs.readFileSync(artifact+"/browser-crash.json","utf8")).expected);
  // Tampered actor ownership must be refused by the actual authenticated socket.
  await x.locator('#replica-grid').fill(String(initial[0]+1));await x.evaluate(actor=>window.qaTamperCommand={actor},actors[1]);await x.locator('#replica-walk').click();
  await x.waitForFunction(()=>window.coopReplica?.get().lastCommand?.result==='forbidden',{},{timeout:20000});
  assert.equal(await x.evaluate(actor=>window.coopReplica.get().state.actors.find(a=>a.id===actor).grid,actors[0]),initial[0]);
  // Use exact original UI controls, concurrent on independent browser clients.
  await x.locator('#replica-grid').fill(String(initial[0]+1));await y.locator('#replica-grid').fill(String(initial[1]+1));
  await Promise.all([x.locator('#replica-walk').click(),y.locator('#replica-walk').click()]);
  for(const p of [x,y])await p.waitForFunction(()=>window.qaState?.command?.result==='applied',{},{timeout:100000});
  for(const [p,actor,dest] of [[x,actors[0],initial[0]+1],[y,actors[1],initial[1]+1]])await p.waitForFunction(([id,g])=>window.coopReplica?.get().state?.actors.find(a=>a.id===id)?.grid===g,[actor,dest],{timeout:30000});
  const frames=await Promise.all([x.evaluate(()=>window.coopReplica.get().state),y.evaluate(()=>window.coopReplica.get().state)]);
  assert(!frames[0].actors.some(a=>a.owner===2)&&!frames[1].actors.some(a=>a.owner===1));
  assert.deepEqual((await st(x)).sectorView,[13,2,0]);assert.deepEqual((await st(y)).sectorView,[13,3,0]);
  await x.screenshot({path:artifact+'/parallel-B13.png'});await y.screenshot({path:artifact+'/parallel-C13.png'});
  console.log("both original native movement positions visible");
  if(mode==="crash"){
   fs.writeFileSync(artifact+'/browser-crash.json',JSON.stringify({generation:1,expected:initial.map(g=>g+1),world:(await st(x)).world}));
   console.log('PASS staged both moves before intentional isolated server crash');return;
  }
  await Promise.all([x.evaluate(()=>window.qaSocket?.close()),y.evaluate(()=>window.qaSocket?.close())]);await new Promise(r=>setTimeout(r,700));
  await Promise.all([lobby(x),lobby(y)]);
  await x.getByRole('button',{name:'Voltar ao mapa estratégico',exact:true}).click();
  await x.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:240000});
  await x.waitForFunction(g=>window.qaState?.generation===g,baseGeneration+2,{timeout:30000});
  fs.writeFileSync(artifact+'/browser-result.json',JSON.stringify({world:(await st(x)).world,generation:baseGeneration+2,baseGeneration,initial,actors,independentSectors:true,normalReplicaControls:true,mainPublication:true}));
  console.log('PASS two authenticated browser contexts, original sector views, simultaneous native walks and main checkpoint publication');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
