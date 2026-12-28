const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const [base,password,cid,data,artifacts]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const pages=[],diagnostics=[];
 const inventories=new Map();
 try{
   for(const username of ['owner','Alice']){
     const ctx=await browser.newContext({viewport:{width:1080,height:840}});
     const login=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});
     assert.equal(login.status(),200);
     const p=await ctx.newPage();pages.push(p);
     p.on('websocket',ws=>ws.on('framereceived',({payload})=>{try{const d=JSON.parse(payload);if(d.inventoryPending)inventories.set(username,[]);if(Array.isArray(d.inventory))inventories.set(username,d.inventory);}catch{}}));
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
   const privateOf=(v,id)=>v.state.privates.find(p=>p.profile===id);
   const itemCount=(v,id,item)=>privateOf(v,id).inventory.filter(x=>x.item===item).reduce((n,x)=>n+x.count,0);
   const actor=(v,id)=>v.state.actors.find(x=>x.id===id);

   const fs=require('node:fs');
   async function wallet(p){const r=await p.context().request.get(base+'/api/coop/campaigns/'+cid+'/economy',{headers:{'X-SourCream-Account':await p.evaluate(async()=> (await (await fetch('/api/auth/session')).json()).id)}});assert.equal(r.status(),200);return r.json();}
   const count=(v,id)=>itemCount(v,id,219);
   if(process.env.SOURCREAM_COOP_M2_MONEY_RESTART==='1'){
     const saved=JSON.parse(fs.readFileSync(artifacts+'/cash-final.json','utf8'));
     assert.deepEqual(aa.state.privates,saved.a);assert.deepEqual(bb.state.privates,saved.b);
     assert.equal(count(bb,52),0);assert(!bb.state.ground.some(x=>x.item===219&&x.grid===actor(bb,52).grid));
     assert.equal((await wallet(a)).personal,14625);assert.equal((await wallet(b)).personal,26625);assert.equal((await wallet(b)).treasury,9750);
     console.log('PASS original cash and only collector wallet persisted after restart');return;
   }
   if(process.env.SOURCREAM_COOP_M2_MONEY_CRASH==='after'){
     const saved=JSON.parse(fs.readFileSync(artifacts+'/cash-precommit.json','utf8'));
     assert.deepEqual(aa.state.privates,saved.a);assert.deepEqual(bb.state.privates,saved.b);
     assert.equal(count(bb,52),1);assert.equal((await wallet(a)).personal,14625);assert.equal((await wallet(b)).personal,14625);
     const pending=JSON.parse(fs.readFileSync(artifacts+'/cash-pending.json','utf8'));
     await b.evaluate(r=>window.coopReplica.queueCommand('deposit',r),pending);
     await b.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:20000});
     assert.equal((await state(b)).lastCommand.result,'abandoned');assert.equal((await state(b)).generation,1);
     assert.equal(count(await state(b),52),1);assert.equal((await wallet(b)).personal,14625);
     console.log('PASS abandoned cash deposit restored physical cash and original personal balance');return;
   }
   const result=async(p)=>{await p.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:20000});return (await state(p)).lastCommand;};
   const submit=async(p,action,override={})=>{await p.evaluate(([a,o])=>window.coopReplica.queueCommand(a,o),[action,override]);return result(p);};
   async function sync(p,gen,revision){
     await p.waitForFunction(([g,r])=>{const s=window.coopReplica.get();return s.generation===g&&s.state?.rev>r&&s.lastDraw?.rev===s.state.rev;},[gen,revision],{timeout:20000});
   }
   const cash=bb.state.ground.find(x=>x.item===219&&x.grid===actor(bb,52).grid);assert(cash,'physical cash not visible');
   assert(!aa.state.ground.some(x=>x.id===cash.id),'cash leaked to other player');
   const free=Array.from({length:12},(_,i)=>i+7).filter(i=>!privateOf(bb,52).inventory.some(x=>x.slot===i));
   const big=free.find(i=>i<=10),small=free.find(i=>i>=11);assert(big&&small,free);
   assert.equal((await wallet(a)).personal,14625);assert.equal((await wallet(b)).personal,14625);
   assert.equal((await submit(a,'pickup',{pocket:big,groundId:cash.id})).result,'rejected');
   assert.equal((await submit(b,'pickup',{pocket:small,groundId:cash.id})).result,'rejected');
   assert.equal((await submit(b,'deposit',{pocket:big})).result,'rejected');
   await b.locator('#replica-ground').selectOption(String(cash.id));await b.locator('#replica-pickup-pocket').selectOption(String(big));
   await b.locator('#replica-pickup').click();const picked=await result(b);assert.equal(picked.result,'applied');assert.equal(picked.generation,1);
   await sync(a,1,aa.state.rev);await sync(b,1,bb.state.rev);
   const oneA=await state(a),oneB=await state(b);
   assert.equal(count(oneB,52),1);assert.equal(count(oneA,51),0);assert(!oneB.state.ground.some(x=>x.id===cash.id));
   assert.equal((await wallet(a)).personal,14625);assert.equal((await wallet(b)).personal,14625);
   assert.equal((await submit(a,'deposit',{actor:52,pocket:big})).result,'forbidden');
   assert.equal((await submit(b,'pickup',{pocket:small,groundId:cash.id})).result,'rejected');
   await b.locator('#replica-drop-pocket').selectOption(String(big));
   // Private inventory, not the public render frame, carries actual cash amount.
   for(let i=0;i<100&&!inventories.get('Alice')?.some(x=>x.profile===52&&x.slot===big&&x.money===12000);i++)await new Promise(r=>setTimeout(r,100));
   assert(inventories.get('Alice')?.some(x=>x.profile===52&&x.slot===big&&x.money===12000));
   assert(!inventories.get('owner')?.some(x=>x.profile===52||x.money===12000));
   if(process.env.SOURCREAM_COOP_M2_MONEY_CRASH==='before'){
     fs.writeFileSync(artifacts+'/cash-precommit.json',JSON.stringify({a:oneA.state.privates,b:oneB.state.privates}));
     fs.writeFileSync(artifacts+'/cash-ready','ready');
     for(let i=0;i<600&&!fs.existsSync(artifacts+'/cash-go');i++)await new Promise(r=>setTimeout(r,100));
     assert(fs.existsSync(artifacts+'/cash-go'));
     await b.locator('#replica-deposit').click();
     const saved=await b.evaluate(()=>window.coopReplica.get().request);assert(saved);
     fs.writeFileSync(artifacts+'/cash-pending.json',JSON.stringify(saved));
     await b.getByText('Ligação interrompida.').waitFor({timeout:30000});
     console.log('PASS durable deposit intent interrupted before native action');return;
   }
   await b.evaluate(()=>window.coopReplica.dropReply());
   await b.locator('#replica-deposit').click();
   await b.getByText('Ligação interrompida.').waitFor({timeout:30000});
   await b.locator('#replica-reconnect').click();await b.getByText(/Ligados: 2\/2/).waitFor();await b.locator('#replica-retry').click();
   const dep=await result(b);assert.equal(dep.result,'applied');assert.equal(dep.generation,2);
   await sync(a,2,oneA.state.rev);
   await b.waitForFunction(()=>window.coopReplica.get().generation===2&&window.coopReplica.get().state?.privates.some(p=>p.profile===52&&!p.inventory.some(i=>i.item===219)));
   const finalA=await state(a),finalB=await state(b);
   assert.deepEqual(finalA.state.privates,aa.state.privates);assert.deepEqual(finalB.state.privates,bb.state.privates);
   assert.equal((await wallet(a)).personal,14625);const w=await wallet(b);assert.equal(w.personal,26625);assert.equal(w.treasury,9750);
   assert.equal((await submit(b,'deposit',{pocket:big})).result,'rejected');
   fs.writeFileSync(artifacts+'/cash-final.json',JSON.stringify({a:finalA.state.privates,b:finalB.state.privates}));
   assert.deepEqual(diagnostics,[]);
   console.log('PASS whole physical $12000 pile collected using original pocket capacity; deposit once only to collector; lost reply recovered');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
