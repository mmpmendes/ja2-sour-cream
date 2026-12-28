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
   const remoteCase=process.env.SOURCREAM_COOP_M3_VISIBLE_LOOT_PROOF==='1';let remoteObserved=false;
   const state=p=>p.evaluate(()=>window.coopReplica.get());
   await a.getByText(/Ligados: 2\/2/).waitFor();await b.getByText(/Ligados: 2\/2/).waitFor();
   const aa=await state(a),bb=await state(b);
   const privateOf=(v,id)=>v.state.privates.find(p=>p.profile===id);
   const itemCount=(v,id,item)=>privateOf(v,id).inventory.filter(x=>x.item===item).reduce((n,x)=>n+x.count,0);
   const actor=(v,id)=>v.state.actors.find(x=>x.id===id);
   if(process.env.SOURCREAM_COOP_M2_LOOT_RESTART==='1'){
     const saved=JSON.parse(require('node:fs').readFileSync(artifacts+'/loot-final.json','utf8'));
     assert.deepEqual(aa.state.privates,saved.a);assert.deepEqual(bb.state.privates,saved.b);
     assert.equal(actor(aa,51).grid,saved.aGrid);assert.equal(actor(bb,52).grid,saved.bGrid);
     assert.equal(itemCount(aa,51,227),0);assert.equal(itemCount(bb,52,227),1);
     console.log('PASS original letter ownership and ground/positions persisted across restart');return;
   }
   if(process.env.SOURCREAM_COOP_M2_LOOT_CRASH==='after'){
     const saved=JSON.parse(require('node:fs').readFileSync(artifacts+'/loot-precommit.json','utf8'));
     assert.equal(actor(aa,51).grid,saved.aGrid);assert.equal(actor(bb,52).grid,saved.bGrid);
     assert.deepEqual(aa.state.privates,saved.a);assert.deepEqual(bb.state.privates,saved.b);
     assert.equal(itemCount(aa,51,227),0);assert.equal(itemCount(bb,52,227),0);
     assert(bb.state.ground.some(x=>x.item===227&&x.grid===saved.bGrid));
     const request=JSON.parse(require('node:fs').readFileSync(artifacts+'/loot-pending.json','utf8'));
     await b.evaluate(r=>window.coopReplica.queueCommand('pickup',r),request);
     await b.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:20000});
     assert.equal((await state(b)).lastCommand.result,'abandoned');
     assert.equal((await state(b)).generation,3);
     assert.equal(itemCount(await state(b),52,227),0);assert((await state(b)).state.ground.some(x=>x.item===227));
     console.log('PASS abandoned pickup restored original ground letter and exact precommit state');return;
   }
   const letter=privateOf(aa,51).inventory.find(x=>x.item===227);
   assert(letter&&letter.count===1&&letter.slot>=7);assert.equal(itemCount(bb,52,227),0);
   const aGrid=actor(aa,51).grid,bGrid=actor(bb,52).grid;
   const result=async(p)=>{await p.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:20000});return (await state(p)).lastCommand;};
   const submit=async(p,action,override={})=>{await p.evaluate(([a,o])=>window.coopReplica.queueCommand(a,o),[action,override]);return result(p);};
   async function sync(p,gen,revision){
     await p.waitForFunction(([g,r])=>{const s=window.coopReplica.get();return s.generation===g&&s.state?.rev>r&&s.lastDraw?.rev===s.state.rev;},[gen,revision],{timeout:20000});
   }
   assert.equal((await submit(b,'drop',{actor:51,pocket:letter.slot})).result,'forbidden');
   await a.locator('#replica-drop-pocket').selectOption(String(letter.slot));await a.locator('#replica-drop').click();
   const drop=await result(a);assert.equal(drop.result,'applied');assert.equal(drop.generation,1);
   await sync(a,1,aa.state.rev);await sync(b,1,bb.state.rev);
   const dropA=await state(a),dropB=await state(b);
   assert.equal(itemCount(dropA,51,227),0);
   const ground=dropA.state.ground.find(x=>x.item===227&&x.grid===aGrid);
   assert(ground&&ground.count===1);
   if(remoteCase){
    assert(dropA.state.remoteGround&&dropB.state.remoteGround);
    const remote=dropB.state.ground.find(x=>x.id===ground.id);
    if(remote){assert.equal(remote.grid,aGrid);assert.notEqual(actor(dropB,52).grid,aGrid);remoteObserved=true;}
    assert(!(await b.locator('#replica-ground option').evaluateAll(options=>options.map(o=>o.value))).includes(String(ground.id)));
   }else assert(!dropB.state.ground.some(x=>x.id===ground.id));
   assert.equal((await submit(b,'pickup',{pocket:7,groundId:ground.id})).result,'rejected');
   async function move(p,candidates,gen){
     for(const dest of candidates){
       await p.locator('#replica-grid').fill(String(dest));await p.locator('#replica-walk').click();const reply=await result(p);
       if(reply.result==='rejected')continue;
       assert.equal(reply.result,'applied');assert.equal(reply.generation,gen);return dest;
     }
     throw Error('No adjacent valid original destination');
   }
   const aDest=await move(a,[aGrid+160,aGrid-1,aGrid+1],2);
   await sync(a,2,dropA.state.rev);await sync(b,2,dropB.state.rev);
   const movedA=await state(a),movedB=await state(b);
   assert.equal(actor(movedA,51).grid,aDest);
   if(remoteCase){
    for(const [v,id,page] of [[movedA,51,a],[movedB,52,b]]){
     const remote=v.state.ground.find(x=>x.id===ground.id);
     if(remote){assert.equal(remote.grid,aGrid);assert.notEqual(actor(v,id).grid,aGrid);remoteObserved=true;
      assert(!(await page.locator('#replica-ground option').evaluateAll(options=>options.map(o=>o.value))).includes(String(ground.id)));
     }
    }
    assert(remoteObserved,'no originally visible remote object in this fixture');
    console.log('PASS original remote ground presentation, pickup excluded while not on tile');
   }else assert(!movedA.state.ground.some(x=>x.id===ground.id));
   await move(b,[aGrid],3);
   await sync(a,3,movedA.state.rev);await sync(b,3,movedB.state.rev);
   const prePick=await state(b);
   assert.equal(actor(prePick,52).grid,aGrid);assert(prePick.state.ground.some(x=>x.id===ground.id&&x.item===227));
   const bPocket=Array.from({length:12},(_,i)=>i+7).find(i=>!privateOf(prePick,52).inventory.some(x=>x.slot===i));
   await b.locator('#replica-ground').selectOption(String(ground.id));
   await b.locator('#replica-pickup-pocket').selectOption(String(bPocket));
   if(process.env.SOURCREAM_COOP_M2_LOOT_CRASH==='before'){
     const fs=require('node:fs');
     fs.writeFileSync(artifacts+'/loot-precommit.json',JSON.stringify({a:(await state(a)).state.privates,b:prePick.state.privates,aGrid:aDest,bGrid:aGrid}));
     fs.writeFileSync(artifacts+'/loot-ready','ready');
     for(let i=0;i<600&&!fs.existsSync(artifacts+'/loot-go');i++)await new Promise(r=>setTimeout(r,100));
     assert(fs.existsSync(artifacts+'/loot-go'));
     await b.locator('#replica-pickup').click();
     const saved=await b.evaluate(()=>window.coopReplica.get().request);assert(saved);
     fs.writeFileSync(artifacts+'/loot-pending.json',JSON.stringify(saved));
     await b.getByText('Ligação interrompida.').waitFor({timeout:30000});
     console.log('PASS original pickup intent interrupted before native action');return;
   }
   await b.evaluate(()=>window.coopReplica.dropReply());
   await b.locator('#replica-pickup').click();
   await b.getByText('Ligação interrompida.').waitFor({timeout:30000});
   await b.locator('#replica-reconnect').click();
   await b.getByText(/Ligados: 2\/2/).waitFor();await b.locator('#replica-retry').click();
   const picked=await result(b);assert.equal(picked.result,'applied');assert.equal(picked.generation,4);
   await b.waitForFunction(()=>window.coopReplica.get().state?.privates.some(p=>p.profile===52&&p.inventory.some(i=>i.item===227)));
   await a.waitForFunction(()=>window.coopReplica.get().generation===4);
   const finalA=await state(a),finalB=await state(b);
   assert.equal(itemCount(finalA,51,227),0);assert.equal(itemCount(finalB,52,227),1);
   assert(!finalB.state.ground.some(x=>x.id===ground.id));
   assert.equal((await submit(b,'pickup',{pocket:7,groundId:ground.id})).result,'rejected');
   assert.equal((await state(b)).generation,4);
   assert.equal(actor(finalA,51).grid,aDest);assert.equal(actor(finalB,52).grid,aGrid);
   require('node:fs').writeFileSync(artifacts+'/loot-final.json',JSON.stringify({a:finalA.state.privates,b:finalB.state.privates,aGrid:aDest,bGrid:aGrid}));
   assert.deepEqual(diagnostics,[]);
   console.log('PASS original letter dropped, different owner walks to tile and collects once; inaccessible/duplicate pickup rejected; lost reply recovered');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
