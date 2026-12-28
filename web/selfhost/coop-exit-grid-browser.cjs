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
   const fs=require('node:fs');const mode=process.env.SOURCREAM_COOP_M2_EXIT_GRID_MODE??'down';const startZ=mode==='up'?1:0;const endZ=1-startZ;
   const checkView=async(p,id,z)=>{await p.waitForFunction(([id,z])=>{const s=window.coopReplica.get();return s.state?.sector?.[2]===z&&s.localSector?.[2]===z&&s.state.actors.some(x=>x.id===id&&x.owner===s.view)&&s.lastDraw&&s.lastDraw.rev===s.state.rev;},[id,z],{timeout:40000});const s=await state(p);assert.deepEqual(s.state.sector,[13,4,z]);assert.deepEqual(s.localSector,[13,4,z]);assert.deepEqual(s.state.privates.map(v=>v.profile),[id]);return s;};
   const aa=await checkView(a,51,startZ),bb=await checkView(b,52,startZ);assert(aa.undergroundEnabled&&bb.undergroundEnabled);assert.equal(aa.world,bb.world);assert.equal(aa.generation,bb.generation);
   if(mode==='restart'){
     const saved=JSON.parse(fs.readFileSync(artifacts+'/exit-up-final.json','utf8'));assert.equal(aa.generation,saved.generation);assert.equal(aa.world,saved.world);console.log('PASS original surface return checkpoint after restart');return;
   }
   if(mode==='up'&&process.env.SOURCREAM_COOP_M2_EXIT_GRID_CASE!=='up-only'){
     const saved=JSON.parse(fs.readFileSync(artifacts+'/exit-down-final.json','utf8'));assert.equal(aa.generation,saved.generation);assert.equal(aa.world,saved.world);console.log('PASS original underground checkpoint and independent WASM views after restart');
   }
   const actorStep=async(p,other,profile,label,baseGen,first)=>{
     fs.writeFileSync(artifacts+`/exit-${mode}-${label}-ready`,'ready');
     const marker=artifacts+`/exit-${mode}-${label}-fixture`;const deadline=Date.now()+45000;
     while(!fs.existsSync(marker)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,100));assert(fs.existsSync(marker),'original QA marker missing');
     const [act,grid,pos,x,y,z]=fs.readFileSync(marker,'utf8').trim().split(' ').map(Number);assert.equal(act,profile);assert.deepEqual([x,y,z],[13,4,endZ]);
     await p.waitForFunction(([g,id,grid])=>{const s=window.coopReplica.get();return s.generation===g&&s.exitOffers.some(e=>e.actor===id&&e.grid===grid)&&s.state?.actors.some(x=>x.id===id);},[baseGen+1,profile,grid],{timeout:30000});
     const pre=await state(p);assert(pre.exitOffers.every(e=>Object.keys(e).sort().join(',')==='actor,grid'));assert.equal(pre.world,aa.world);
     if(first){await other.evaluate(({actor,grid,generation})=>window.coopReplica.queueCommand('exit-grid',{actor,grid,turnGeneration:generation}),{actor:profile,grid,generation:pre.generation});await other.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:20000});assert.equal((await state(other)).lastCommand.result,'forbidden');}
     await p.locator('#replica-exit-grid-options').selectOption(String(grid));await p.locator('#replica-exit-grid').click();
     await p.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:100000});const reply=(await state(p)).lastCommand;console.log('exit-grid',mode,profile,JSON.stringify(reply));assert.equal(reply.result,'applied');assert.equal(reply.generation,baseGen+2);
     if(first){await p.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.state===null;},reply.generation,{timeout:35000});const remain=await checkView(other,profile===51?52:51,startZ);assert.equal(remain.world,aa.world);assert.equal(remain.generation,reply.generation);console.log('PASS first group transferred; other original tactical map remains');}
     return reply.generation;
   };
   let generation=await actorStep(a,b,51,'A',aa.generation,true);generation=await actorStep(b,a,52,'B',generation,false);
   const ar=await checkView(a,51,endZ),br=await checkView(b,52,endZ);assert.equal(ar.generation,generation);assert.equal(br.generation,generation);assert.equal(ar.world,aa.world);assert.equal(br.world,aa.world);
   const cam=br.camera;await a.locator('#pan-right').click();await a.waitForFunction(n=>window.coopReplica.get().frames>n,ar.frames);assert.deepEqual((await state(b)).camera,cam);
   fs.writeFileSync(artifacts+`/exit-${mode}-final.json`,JSON.stringify({generation,world:ar.world,z:endZ}));assert.deepEqual(diagnostics,[]);console.log('PASS both independent WASM clients render original destination, no campaign time advance');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
