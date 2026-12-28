const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const path='/api/coop/campaigns/'+manifest.cid;const rpcSave=process.env.SOURCREAM_COOP_INTEGRATED_RPC_SAVE_CASE==='1';
  const peers=[];for(const [index,username] of ['owner','Alice'].entries()){
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});
   const auth=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});assert.equal(auth.status(),200);
   const id=(await auth.json()).id,page=await ctx.newPage();peers.push({ctx,id,page,slot:index+1,latest:null});
  }
  const [a,b]=peers;
  const players=[a,b],headers=p=>({Origin:base,'X-SourCream-Sync':'1','X-SourCream-Account':p.id});
  const get=async(p,part)=>{const r=await p.ctx.request.get(base+path+part,{headers:headers(p)});assert.equal(r.status(),200);return r.json();};
  const post=async(p,payload)=>{const r=await p.ctx.request.post(base+path+'/manual-saves',{headers:headers(p),data:payload});assert.equal(r.status(),200);return r.json();};
  const poll=async(fn,ms=30000)=>{const end=Date.now()+ms;while(Date.now()<end){const v=await fn();if(v)return v;await sleep(250);}throw Error('Timed out waiting for manual save state');};
  const lobby=async p=>{
   p.latest=null;await p.page.goto(base+'/coop');
   p.page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(Number.isInteger(d.generation))p.latest=d;}catch{}}));
   await p.page.locator('article').filter({has:p.page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();
  };
  const waitReady=async(generation)=>poll(()=>players.every(p=>p.latest?.generation===generation&&p.latest.manualReady&&p.latest.manualVotersPresent&&p.latest.online===p.latest.required),60000);
  await Promise.all(players.map(lobby));await waitReady(manifest.generation);
  const initialWallet=await Promise.all(players.map(p=>get(p,'/economy')));
  const startEpoch=a.latest.epoch;
  assert.equal((await a.ctx.request.get(base+path+'/manual-saves',{headers:{...headers(a),'X-SourCream-Account':b.id}})).status(),403);
  await a.page.locator('#manual-name').fill('Omerta antes da transferência');
  await a.page.locator('#manual-save').click();
  await a.page.locator('#manual-result').getByText('Campanha guardada.',{exact:true}).waitFor();
  const first=(await get(a,'/manual-saves')).saves.find(s=>s.name==='Omerta antes da transferência');assert(first&&first.generation===manifest.generation);
  assert((await get(b,'/manual-saves')).saves.some(x=>x.id===first.id));
  console.log('Saved actual original checkpoint from UI',first.generation);
  // A real, consented personal transfer followed by a native game move.
  await a.page.getByLabel('Destino da transferência').selectOption('2');
  await a.page.getByLabel('Montante da transferência').fill('100');
  await a.page.getByRole('button',{name:'Transferir',exact:true}).click();
  await a.page.locator('#wallet-result').getByText('Transferência confirmada.',{exact:true}).waitFor({timeout:30000});
  let generation=manifest.generation+1;await waitReady(generation);
  const changedWallet=await Promise.all(players.map(p=>get(p,'/economy')));
  assert.equal(changedWallet[0].personal,initialWallet[0].personal-100);assert.equal(changedWallet[1].personal,initialWallet[1].personal+100);
  const enterTactical=async p=>{
   await p.page.locator('article').filter({has:p.page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();
   await p.page.locator('#replica-folder').waitFor({timeout:30000});await p.page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});
   await p.page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await p.page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});
   await p.page.locator('#replica-start').click();await p.page.waitForFunction(rpcSave=>{const s=window.coopReplica?.get();return s&&(s.lastDraw!==null||s.error!==null||(rpcSave&&s.engineReady&&s.view!==null&&!s.state));},rpcSave,{timeout:150000});
   await p.page.getByText(/Ligados: 2\/2/).waitFor();
  };
  const view=p=>p.page.evaluate(()=>window.coopReplica.get());
  await Promise.all(players.map(enterTactical));
  if(rpcSave){await b.page.locator('#replica-actor').selectOption('59');await b.page.waitForFunction(()=>{const s=window.coopReplica.get();return s.selectedProfile===59&&s.lastDraw&&s.state&&s.lastDraw.rev===s.state.rev&&s.state.privates.some(p=>p.profile===59);});}
  await Promise.all(players.map(p=>p.page.waitForFunction(g=>window.coopReplica.get().generation===g,generation,{timeout:30000})));
  const before=await Promise.all(players.map(view));assert(before.every(s=>s.generation===generation&&!s.error&&!s.hostile&&(rpcSave?!s.state||s.lastDraw:s.lastDraw)&&s.world===manifest.world));
  const original=before.map(s=>s.state?.actors.find(x=>x.owner===s.view&&x.id===s.selectedProfile)??null);
  if(rpcSave){assert(!before[0].state&&original[1]?.id===59&&before[1].state.privates.some(p=>p.profile===59));}
  else for(const [i,s] of before.entries())assert(original[i]&&s.state.privates.length===1);
  const acting=rpcSave?b:a,own=original[rpcSave?1:0];let moved=null;
  for(const [dx,dy] of [[0,1],[1,0],[0,-1],[-1,0],[1,1],[-1,-1],[1,-1],[-1,1],[0,2],[2,0],[0,-2],[-2,0]]){
   const state=await view(acting),actor=state.state.actors.find(x=>x.owner===state.view&&x.id===own.id);const grid=actor.grid+dy*160+dx;
   if(grid<0||grid>25599||state.state.actors.some(x=>x.grid===grid))continue;
   const prior=state.lastCommand?.requestId??null;
   await acting.page.locator('#replica-grid').fill(String(grid));await acting.page.locator('#replica-walk').click();
   await acting.page.waitForFunction(id=>{const c=window.coopReplica.get().lastCommand;return c&&c.requestId!==id;},prior,{timeout:120000});
   const after=await view(acting),current=after.state.actors.find(x=>x.owner===after.view&&x.id===own.id);generation=after.generation;
   console.log('Original manual test move',own.id,grid,after.lastCommand.result,current?.grid);
   if(after.lastCommand.result==='applied'&&current.grid!==own.grid){moved=current;break;}
  }
  assert(moved&&generation>manifest.generation+1,'Actual original move did not happen');
  await Promise.all(players.map(p=>p.page.waitForFunction(g=>window.coopReplica.get().generation===g,generation,{timeout:30000})));
  console.log('Original native checkpoint changed after personal transfer and map move',generation);
  await Promise.all(players.map(lobby));await waitReady(generation);
  const changedEpoch=a.latest.epoch,changedGeneration=generation;
  // A refusal leaves the native checkpoint and the new balances intact.
  await a.page.locator('#manual-select').selectOption(first.id);await a.page.locator('#manual-propose').click();
  await b.page.locator('#manual-no').waitFor({state:'visible'});await b.page.locator('#manual-no').click();
  await poll(async()=> (await get(a,'/manual-saves')).ballots.some(x=>x.status==='rejected'));
  assert.equal((await get(a,'/economy')).personal,changedWallet[0].personal);
  assert.equal(a.latest.generation,changedGeneration);
  await a.page.locator('#manual-select').selectOption(first.id);await a.page.locator('#manual-propose').click();
  await a.page.locator('#manual-yes').waitFor({state:'visible'});await a.page.locator('#manual-yes').click();
  await poll(async()=>{const p=(await get(b,'/manual-saves')).ballots.find(x=>x.status==='pending');return p?.voters.some(x=>x.slot===1&&x.vote===true)?p:null;});
  assert.equal((await get(a,'/economy')).personal,changedWallet[0].personal);assert.equal(a.latest.generation,changedGeneration);
  await b.page.locator('#manual-yes').click();
  const restored=await poll(async()=>{const d=await get(a,'/manual-saves'),r=d.ballots.find(x=>x.status==='applied');return r?{d,r}:null;},40000);
  assert.equal(restored.r.resultGeneration,changedGeneration+1);
  assert(restored.d.saves.some(s=>s.kind==='archive'&&s.generation===changedGeneration));
  assert(restored.d.saves.some(s=>s.id===first.id&&s.kind==='manual'));
  generation=changedGeneration+1;
  await sleep(2000);await Promise.all(players.map(lobby));await waitReady(generation);
  assert(a.latest.epoch>changedEpoch&&a.latest.world===manifest.world&&b.latest.world===manifest.world);
  const finalWallet=await Promise.all(players.map(p=>get(p,'/economy')));
  for(let i=0;i<2;i++){assert.equal(finalWallet[i].personal,initialWallet[i].personal);assert.equal(finalWallet[i].treasury,initialWallet[i].treasury);}
  const stale=await post(a,{action:'save',name:'Stale',requestId:randomUUID().replaceAll('-',''),epoch:changedEpoch,generation:changedGeneration});assert.equal(stale.result,'stale');
  await Promise.all(players.map(enterTactical));const final=await Promise.all(players.map(view));
  assert(final.every(s=>s.generation===generation&&s.world===manifest.world&&!s.error&&(rpcSave?!s.state||s.lastDraw:s.lastDraw)));
  for(const [i,s] of final.entries()){if(!original[i]){assert(!s.state);continue;}const actor=s.state.actors.find(x=>x.owner===s.view&&x.id===original[i].id);assert.equal(actor.grid,original[i].grid);assert.deepEqual(s.state.privates.map(v=>v.profile),before[i].state.privates.map(v=>v.profile));}
  if(rpcSave)assert(final[1].state.privates.some(p=>p.profile===59));
  assert.equal(final[0].epoch,final[1].epoch);
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation,epoch:final[0].epoch,world:manifest.world,restoredHash:manifest.hash,first,ballot:restored.r,archive:restored.d.saves.find(s=>s.kind==='archive'),initialWallet,changedWallet,finalWallet,original:original.map(x=>x?{id:x.id,grid:x.grid}:null),moved:{id:moved.id,grid:moved.grid},states:final}));
  console.log('PASS unanimous original save rollback after native movement and transfer; rejected and single vote did not load',JSON.stringify({generation,epoch:final[0].epoch,world:manifest.world}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
