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
   for(const [s,id] of [[aa,51],[bb,52]]){
      assert.equal(s.state.v,2);assert.deepEqual(s.state.sector,[13,2,0]);assert.deepEqual(s.localSector,[13,2,0]);
      assert.deepEqual(s.state.privates.map(x=>x.profile),[id]);assert(s.lastDraw);
      assert.equal(s.lastDraw.clock,s.engineReady[3]);assert.equal(s.lastDraw.cycle,s.engineReady[2]);
   }
   await a.locator('#pan-right').click();
   await a.waitForFunction(n=>window.coopReplica.get().frames>n,aa.frames);
   assert.deepEqual((await state(b)).camera,bb.camera);
   assert.deepEqual((await state(a)).localSector,[13,2,0]);
   for(const p of [a,b])assert.equal(await p.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);
   await a.screenshot({path:artifacts+'/sector-alpha.png'});await b.screenshot({path:artifacts+'/sector-bravo.png'});
   assert.deepEqual(diagnostics,[]);
   console.log('PASS B13 actual map loaded locally by two independent WASM clients, authorized own actors and no local campaign advancement');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
