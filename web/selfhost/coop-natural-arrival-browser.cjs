const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,artifact,mode]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
   const pages=[];
   for(const username of ['owner','Alice']){
     const ctx=await browser.newContext();
     await ctx.addInitScript(()=>{
       const original=WebSocket.prototype.addEventListener;
       WebSocket.prototype.addEventListener=function(type,callback,...opts){
         if(type!=='message'||typeof callback!=='function')return original.call(this,type,callback,...opts);
         return original.call(this,type,function(e){const d=JSON.parse(e.data);window.qaState=d;if(d.roster)window.qaRoster=d.roster;if(d.inventory)window.qaOwnedInventory=d.inventory;if(d.projection?.kind==="clear")window.qaPrivate=null;else if(d.projection?.private)window.qaPrivate=d.projection.private;return callback.call(this,e);},...opts);
       };
     });
     const login=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});
     assert.equal(login.status(),200);
     const page=await ctx.newPage();pages.push(page);
     await page.goto(base+'/coop');
     const campaign=page.locator('article').filter({has:page.getByRole('heading',{name:'Tactical projection QA'})});
     await campaign.getByRole('button',{name:'Entrar na sessão'}).click();
   }
   const [a,b]=pages;
   for(const p of pages){
     await p.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});
     await p.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();
     await p.getByText('Saldo pessoal: $15750 · Tesouraria: $10500',{exact:true}).waitFor();
   }
   const state=p=>p.evaluate(()=>({state:window.qaState,roster:window.qaRoster}));
   if(mode==='restart'){
     const x=await Promise.all(pages.map(state));
     assert(x.every(v=>v.state.epoch===2&&v.state.generation>=1&&v.state.permit===false&&v.roster?.some(m=>m.kind==='imp'&&m.life===55&&m.group>0&&m.assignment<20)));
     assert.notEqual(x[0].roster[0].group,x[1].roster[0].group);
     for(const p of pages)await p.waitForFunction(()=>window.qaPrivate?.inventory?.length>0,{},{timeout:20000});
     const inventories=await Promise.all(pages.map(p=>p.evaluate(()=>window.qaPrivate)));
     assert.deepEqual(inventories.map(x=>x.profile),[51,52]);
     assert.equal(inventories.flatMap(x=>x.inventory).filter(i=>i.item===227).reduce((n,i)=>n+i.count,0),1);
     console.log('PASS natural original arrival and single letter persisted after native host restart');return;
   }
   fs.writeFileSync(artifact+'/natural-initial.json',JSON.stringify(await Promise.all(pages.map(state))));
   for(const p of pages)await p.getByRole('button',{name:'Pedir avanço do relógio'}).click();
   // Only regular UI controls; no artificial world-time jumps, save seed or
   // inspection of any hidden information to drive gameplay.
   const start=Date.now();let previous=0;
   while(Date.now()-start<180000){
     const x=await Promise.all(pages.map(state));fs.writeFileSync(artifact+'/natural-last.json',JSON.stringify(x));
     if(x.some(v=>v.state?.phase==='failed'))throw Error('Authoritative worker stopped during original arrival');
     if(x.every(v=>v.state?.generation>=1&&v.roster?.some(m=>m.kind==='imp'&&m.state==='active'&&m.group>0&&m.assignment>=0&&m.assignment<20))){
       assert.notEqual(x[0].roster[0].group,x[1].roster[0].group);
       for(const p of pages)if(await p.getByRole('button',{name:'Pedir pausa'}).count())await p.getByRole('button',{name:'Pedir pausa'}).click();
       for(const p of pages)try{await p.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:60000});}catch(e){fs.writeFileSync(artifact+'/pause-failure.json',JSON.stringify(await Promise.all(pages.map(state))));throw e;}
       const final=await Promise.all(pages.map(state));
       assert(final.every(v=>v.state.generation>=1&&v.state.permit===false&&v.state.ready===false&&v.roster[0].life===55));
       for(const p of pages)await p.waitForFunction(()=>window.qaPrivate?.inventory?.length>0,{},{timeout:20000});
       const inventories=await Promise.all(pages.map(p=>p.evaluate(()=>window.qaPrivate)));
       assert.deepEqual(inventories.map(x=>x.profile),[51,52]);
       const letters=inventories.map(x=>x.inventory.filter(i=>i.item===227).reduce((n,i)=>n+i.count,0));
       assert.equal(letters.reduce((a,b)=>a+b,0),1);
       if(process.env.SOURCREAM_COOP_M2_INVENTORY_PROOF==='1'){
         for(const [index,p] of pages.entries()){
           const profile=51+index;
           await p.waitForFunction(id=>window.qaOwnedInventory?.length===19&&window.qaOwnedInventory.every(x=>x.profile===id),profile,{timeout:20000});
           const own=await p.evaluate(()=>window.qaOwnedInventory);
           assert.equal(own.filter(x=>x.item===227).reduce((n,x)=>n+x.count,0),letters[index]);
         }
       }
       fs.writeFileSync(artifact+'/natural-final.json',JSON.stringify({final,letters}));
       console.log('PASS both original IMPs arrived naturally, safe checkpoint/no uncontrolled enemy damage, exclusive squads and one original letter',x.map(v=>v.roster[0].group),letters);return;
     }
     if(Date.now()-previous>15000){console.log('Natural arrival',x.map(v=>({phase:v.state?.phase,world:v.state?.world,roster:v.roster?.map(m=>[m.profile,m.assignment,m.group])})));previous=Date.now();}
     await new Promise(r=>setTimeout(r,500));
   }
   throw Error('Natural arrival needs further original engine/clock integration; see natural-last.json');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
