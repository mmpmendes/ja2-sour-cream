const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const [base,password,cid,data,artifacts]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const pages=[],diagnostics=[];
 try{
   for(const username of ['owner','Alice']){
     const ctx=await browser.newContext({viewport:{width:1080,height:840}});
     const login=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});
     assert.equal(login.status(),200);
     const p=await ctx.newPage();pages.push(p);
     p.on('pageerror',e=>diagnostics.push(username+': '+e.message));
     p.on('console',m=>{if(m.type()==='error')console.error(username,m.text().slice(0,200));});
     await p.goto(base+'/coop/replica/'+cid);
     await p.locator('#replica-folder').waitFor({timeout:30000});
     await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});
     await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});
     await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});
     await p.locator('#replica-start').click();
     await p.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});
     const init=await p.evaluate(()=>window.coopReplica.get());assert(init.lastDraw,init.error||JSON.stringify(init));
     assert.equal(await p.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);
   }
   const [a,b]=pages;
   const state=p=>p.evaluate(()=>window.coopReplica.get());
   await a.getByText(/Ligados: 2\/2/).waitFor();await b.getByText(/Ligados: 2\/2/).waitFor();
   const aa=await state(a),bb=await state(b);
   assert.equal(aa.profile,51);assert.equal(bb.profile,52);
   assert.equal(aa.state.v,2);assert.equal(bb.state.v,2);
   assert.deepEqual(aa.state.privates.map(x=>x.profile),[40,51]);assert.deepEqual(bb.state.privates.map(x=>x.profile),[41,52]);
   assert.deepEqual(aa.state.actors.filter(x=>x.owner===1).map(x=>x.id),[40,51]);
   assert.deepEqual(bb.state.actors.filter(x=>x.owner===2).map(x=>x.id),[41,52]);
   assert.equal(await a.locator('#replica-actor option').count(),2);assert.equal(await b.locator('#replica-actor option').count(),2);
   await a.locator('#replica-actor').selectOption('40');await b.locator('#replica-actor').selectOption('41');
   await a.waitForFunction(()=>window.coopReplica.get().selectedProfile===40&&window.coopReplica.get().frames>1);
   await b.waitForFunction(()=>window.coopReplica.get().selectedProfile===41&&window.coopReplica.get().frames>1);
   const beforeA=await state(a),beforeB=await state(b);
   const result=async(p)=>{await p.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:20000});return (await state(p)).lastCommand;};
   const submit=async(p,action,override={})=>{await p.evaluate(([a,o])=>window.coopReplica.queueCommand(a,o),[action,override]);return result(p);};
   if(process.env.SOURCREAM_COOP_M2_MULTI_RESTART==='1'){
     const saved=JSON.parse(require('node:fs').readFileSync(artifacts+'/multi-final.json','utf8'));
     assert.deepEqual(beforeA.state.privates,saved.a);assert.deepEqual(beforeB.state.privates,saved.b);
     for(const [p,id,height] of [[beforeA,40,saved.h40],[beforeB,41,saved.h41]])assert.equal(p.state.actors.find(x=>x.id===id).height,height);
     console.log('PASS selected original recruited actors and private state survive native restart');return;
   }
   await a.locator('#pan-right').click();
   await a.waitForFunction(n=>window.coopReplica.get().frames>n,beforeA.frames);
   assert.deepEqual((await state(b)).camera,beforeB.camera);
   assert.equal((await submit(a,'crouch',{actor:41})).result,'forbidden');
   const a40=beforeA.state.actors.find(x=>x.id===40),a51=beforeA.state.actors.find(x=>x.id===51);
   const b41=beforeB.state.actors.find(x=>x.id===41),b52=beforeB.state.actors.find(x=>x.id===52);
   const actionA=a40.height===3?'stand':'crouch',actionB=b41.height===3?'stand':'crouch';
   const appliedA=await submit(a,actionA);assert.equal(appliedA.result,'applied');assert.equal(appliedA.generation,1);
   await a.waitForFunction(h=>window.coopReplica.get().state?.actors.find(x=>x.id===40)?.height!==h,a40.height);
   const first=await state(a);assert.deepEqual(first.state.actors.find(x=>x.id===51),a51);
   assert.deepEqual((await state(b)).state.privates,beforeB.state.privates);
   const appliedB=await submit(b,actionB);assert.equal(appliedB.result,'applied');assert.equal(appliedB.generation,2);
   await b.waitForFunction(h=>window.coopReplica.get().state?.actors.find(x=>x.id===41)?.height!==h,b41.height);
   const finalA=await state(a),finalB=await state(b);
   assert.deepEqual(finalB.state.actors.find(x=>x.id===52),b52);
   assert.deepEqual(finalA.state.privates,first.state.privates);
   assert.equal(finalA.state.v,2);assert.equal(finalB.state.v,2);
   assert.deepEqual(finalA.state.privates.map(x=>x.profile),[40,51]);assert.deepEqual(finalB.state.privates.map(x=>x.profile),[41,52]);
   for(const p of [a,b])assert.equal(await p.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);
   require('node:fs').writeFileSync(artifacts+'/multi-final.json',JSON.stringify({a:finalA.state.privates,b:finalB.state.privates,h40:finalA.state.actors.find(x=>x.id===40).height,h41:finalB.state.actors.find(x=>x.id===41).height}));
   assert.deepEqual(diagnostics,[]);
   console.log('PASS actual recruited actors selected and original posture commands, private own profiles only, local WASM cameras, no client saves');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
