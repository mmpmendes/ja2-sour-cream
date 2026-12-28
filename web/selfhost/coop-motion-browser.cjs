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
   if(process.env.SOURCREAM_COOP_M2_MOTION_RESTART==='1'){
     const saved=JSON.parse(require('node:fs').readFileSync(artifacts+'/motion-final.json','utf8'));
     assert.equal(beforeA.state.actors.find(x=>x.id===40).grid,saved.a);
     assert.equal(beforeB.state.actors.find(x=>x.id===41).grid,saved.b);
     assert.deepEqual(beforeA.state.privates,saved.ai);assert.deepEqual(beforeB.state.privates,saved.bi);
     console.log('PASS original actor destinations persisted on restart');return;
   }
   const a40=beforeA.state.actors.find(x=>x.id===40),a51=beforeA.state.actors.find(x=>x.id===51);
   const b41=beforeB.state.actors.find(x=>x.id===41),b52=beforeB.state.actors.find(x=>x.id===52);
   assert.equal((await submit(a,'walk',{actor:41,grid:a40.grid-1})).result,'forbidden');
   assert.equal((await submit(a,'walk',{grid:-1})).result,'invalid');
   assert.equal((await submit(a,'walk',{grid:a51.grid})).result,'rejected');
   async function clickGrid(p,grid){
     const point=await p.evaluate(g=>{
       const packed=Module._sc13ReplicaV2GridScreen(g);if(packed<0)return null;
       const x=packed>>>16,y=packed&65535,canvas=document.querySelector('#canvas'),r=canvas.getBoundingClientRect();
       if(Module._sc13ReplicaV2Grid(x,y)!==g)return null;
       return {x:r.left+x*r.width/canvas.width,y:r.top+y*r.height/canvas.height};
     },grid);
     if(!point)return false;
     await p.mouse.click(point.x,point.y);return true;
   }
   if(process.env.SOURCREAM_COOP_M2_MOTION_CLICK==='1'){
     // Use actual canvas coordinates and the original renderer transform.
     assert(await clickGrid(a,a51.grid), 'own IMP must be visible to local viewport');
     await a.waitForFunction(()=>window.coopReplica.get().selectedProfile===51);
     assert(await clickGrid(a,a40.grid), 'own recruited actor must be visible');
     await a.waitForFunction(()=>window.coopReplica.get().selectedProfile===40);
     assert.equal((await state(a)).generation,0);assert.equal((await state(b)).selectedProfile,41);
   }
   async function move(p,id,candidates,gen){
     for(const dest of candidates){
       if(process.env.SOURCREAM_COOP_M2_MOTION_CLICK==='1'){
         await p.waitForFunction(()=>{const x=window.coopReplica.get();return x.state?.rev===x.lastDraw?.rev;});
         if(!await clickGrid(p,dest))continue;
       }else{
         await p.locator('#replica-grid').fill(String(dest));
         await p.locator('#replica-walk').click();
       }
       const reply=await result(p);
       if(reply.result==='rejected')continue;
       assert.equal(reply.result,'applied');assert.equal(reply.generation,gen);
       await p.waitForFunction(([id,dest])=>window.coopReplica.get().state?.actors.find(x=>x.id===id)?.grid===dest,[id,dest],{timeout:20000});
       return dest;
     }
     throw Error('No adjacent valid original destination');
   }
   const da=await move(a,40,[a40.grid-1,a40.grid-160,a40.grid+160],1);
   const first=await state(a);assert.equal(first.state.actors.find(x=>x.id===51).grid,a51.grid);
   assert.equal((await state(b)).state.actors.find(x=>x.id===41).grid,b41.grid);
   // A global checkpoint rotates both roster-bound projection revisions.
   // Wait for B's authenticated new frame rather than send against old revision.
   await b.waitForFunction(rev=>{const x=window.coopReplica.get();return x.generation===1&&x.state?.rev>rev;},beforeB.state.rev,{timeout:20000});
   const db=await move(b,41,[b41.grid+1,b41.grid-160,b41.grid+160],2);
   const finalA=await state(a),finalB=await state(b);
   assert.equal(finalB.state.actors.find(x=>x.id===52).grid,b52.grid);
   assert.equal(finalA.state.actors.find(x=>x.id===40).grid,da);
   for(const p of [a,b])assert.equal(await p.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);
   require('node:fs').writeFileSync(artifacts+'/motion-final.json',JSON.stringify({a:da,b:db,ai:finalA.state.privates,bi:finalB.state.privates}));
   assert.deepEqual(diagnostics,[]);
   console.log('PASS actual original noncombat paths to adjacent positions, distinct owned actors, wrong owner and invalid destination rejected');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
