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
  if(process.env.SOURCREAM_COOP_PARALLEL_VOTE_HANDOFF==='1'){
   assert(mode==='normal'||team);
   const ordinary=async p=>{await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Tactical projection QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();await p.waitForFunction(n=>window.qaState?.parallelEligible&&window.qaState?.scene===1&&window.qaState?.paused&&window.qaState?.online===2&&window.qaRoster?.length===n,team?2:1,{timeout:90000});};
   await Promise.all([ordinary(x),ordinary(y)]);baseGeneration=(await x.evaluate(()=>window.qaState)).generation;
   const frozen=await x.evaluate(()=>({world:window.qaState.world,epoch:window.qaState.epoch}));
   const vote=p=>p.getByRole('button',{name:'Entrar em sectores independentes',exact:true});
   await vote(x).click();await y.waitForFunction(()=>window.qaState?.parallelVotes===1);
   assert.equal((await y.evaluate(()=>window.qaState)).epoch,frozen.epoch);
   await x.getByRole('button',{name:'Cancelar aprovação',exact:true}).click();await y.waitForFunction(()=>window.qaState?.parallelVotes===0);
   await Promise.all([vote(x).click(),vote(y).click()]);
   await Promise.all([x,y].map(p=>p.waitForFunction(({g,e,w,n})=>window.qaState?.parallelContext&&window.qaState.paused&&window.qaState.online===2&&window.qaState.generation===g&&window.qaState.epoch===e&&window.qaState.world===w&&window.qaState.roster?.length===n,{g:baseGeneration,e:frozen.epoch+1,w:frozen.world,n:team?2:1},{timeout:120000})));
   console.log('PASS unanimous original map handoff, unilateral vote cancelled without advancing world');
  }else await Promise.all([lobby(x),lobby(y)]);
  console.log("both authenticated strategic sessions ready",mode);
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
  const parallelEpoch=(await st(x)).epoch,frozenWorld=(await st(x)).world;
  fs.writeFileSync(artifact+'/moved-grids.json',JSON.stringify({parallelEpoch,world:frozenWorld,actors,initial,expected:initial.map(g=>g+1)}));
  console.log("both original native movement positions visible");
  if(mode==="crash"){
   fs.writeFileSync(artifact+'/browser-crash.json',JSON.stringify({generation:1,expected:initial.map(g=>g+1),world:(await st(x)).world}));
   console.log('PASS staged both moves before intentional isolated server crash');return;
  }
  await Promise.all([x.evaluate(()=>window.qaSocket?.close()),y.evaluate(()=>window.qaSocket?.close())]);await new Promise(r=>setTimeout(r,700));
  await Promise.all([lobby(x),lobby(y)]);
  await x.getByRole('button',{name:'Voltar ao mapa estratégico',exact:true}).click();
  let finalGeneration=baseGeneration+2,finalEpoch=parallelEpoch,normalHandoff=false;
  if(process.env.SOURCREAM_COOP_PARALLEL_NORMAL_HANDOFF==='1'){
   try{await Promise.all([x,y].map(p=>p.waitForFunction(({g,e,w})=>!window.qaState?.parallelContext&&window.qaState?.paused&&window.qaState.online===2&&window.qaState.scene===1&&window.qaState.generation===g&&window.qaState.epoch===e&&window.qaState.world===w,{g:finalGeneration,e:finalEpoch+1,w:frozenWorld},{timeout:300000})));}catch(e){console.log('normal handoff diagnostic',JSON.stringify(await Promise.all([x,y].map(p=>p.evaluate(()=>{const s=window.qaState;return s?{epoch:s.epoch,generation:s.generation,world:s.world,scene:s.scene,paused:s.paused,online:s.online,parallelContext:s.parallelContext}:null;})))));throw e;}
   finalEpoch++;console.log('normal authority reopened exact original map checkpoint');
   for(const [p,actor,index] of [[x,actors[0],0],[y,actors[1],1]]){
    await p.getByLabel('Mercenário no sector').selectOption(String(actor));await p.getByRole('button',{name:'Entrar no sector',exact:true}).click();await p.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:60000});
    finalGeneration++;
    await p.waitForFunction(({a,g,d,y})=>window.qaState?.generation===g&&window.qaState.scene===2&&window.qaState.sectorView?.[1]===y&&window.qaProjection?.sector?.[1]===y&&window.qaProjection.actors?.some(v=>v.id===a&&v.grid===d),{a:actor,g:finalGeneration,d:initial[index]+1,y:index+2},{timeout:30000});
    await p.getByRole('button',{name:'Voltar ao mapa estratégico',exact:true}).click();await p.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:60000});finalGeneration++;
    await Promise.all([x,y].map(q=>q.waitForFunction(g=>window.qaState?.scene===1&&window.qaState.generation===g,finalGeneration,{timeout:30000})));
   }
   assert.equal((await st(x)).world,frozenWorld);normalHandoff=true;console.log('PASS ordinary authority restored both original moved grids through normal sector entry');
  }else await x.waitForFunction(({g,e})=>window.qaState?.generation===g&&window.qaState.epoch===e&&window.qaState.parallelReturnedToMap,{g:finalGeneration,e:parallelEpoch},{timeout:240000});
  fs.writeFileSync(artifact+'/browser-result.json',JSON.stringify({world:(await st(x)).world,generation:finalGeneration,epoch:finalEpoch,parallelGeneration:baseGeneration+2,baseGeneration,initial,actors,independentSectors:true,normalReplicaControls:true,mainPublication:true,normalHandoff}));
  console.log('PASS two authenticated browser contexts, original sector views, simultaneous native walks and main checkpoint publication');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
