const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,mode,artifact]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
   const [owner,alice]=await Promise.all([browser.newContext(),browser.newContext()]);
   for(const ctx of [owner,alice])await ctx.addInitScript(()=>{
     const original=WebSocket.prototype.addEventListener,send=WebSocket.prototype.send;
     WebSocket.prototype.addEventListener=function(type,callback,...opts){
       if(type!=='message'||typeof callback!=='function')return original.call(this,type,callback,...opts);
       return original.call(this,type,function(e){
         const d=JSON.parse(e.data);window.qaState=d;if(d.roster)window.qaRoster=d.roster;if(d.alliedLocations)window.qaAllies=d.alliedLocations;
         if(window.qaDropMoveReply&&d.move?.result==='applied'){window.qaDropMoveReply=false;this.close();return;}
         return callback.call(this,e);
       },...opts);
     };
     WebSocket.prototype.send=function(data){
       if(window.qaOtherGroup&&typeof data==='string'){
         const msg=JSON.parse(data);
         if(msg.op==='group-move'){window.qaOtherGroup=false;msg.move.actor=52;msg.move.group=31;return send.call(this,JSON.stringify(msg));}
       }
       return send.call(this,data);
     };
   });
   for(const [ctx,username] of [[owner,'owner'],[alice,'Alice']]){
     const result=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});
     assert.equal(result.status(),200);
   }
   const a=await owner.newPage(),b=await alice.newPage();
   async function enter(page){
     await page.goto(base+'/coop');
     const campaign=page.locator('article').filter({has:page.getByRole('heading',{name:'Tactical projection QA'})});
     await campaign.getByRole('button',{name:'Entrar na sessão'}).click();
     try{await page.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});}
     catch(e){console.error('QA move session',await page.locator('#session-panel').textContent());throw e;}
     await page.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();
     await page.getByText('Saldo pessoal: $14625 · Tesouraria: $9750',{exact:true}).waitFor();
   }
   if(mode==='after-crash'){
     const saved=JSON.parse(fs.readFileSync(artifact+'/pending.json','utf8'));
     await a.goto(base+'/coop');
     await a.evaluate(async([id,request])=>{
       const account=(await (await fetch('/api/auth/session')).json()).id;
       sessionStorage.setItem('sc13-group-move:'+account+':'+id,JSON.stringify(request));
     },[cid,saved]);
   }
   await Promise.all([enter(a),enter(b)]);
   const li=(p,id)=>p.locator('#own-roster li[data-profile="'+id+'"]');
   const move=(p)=>p.getByRole('button',{name:'Planear deslocação'});
   async function assertMoving(p,id){
     await li(p,id).getByText(/Em deslocação/).waitFor({timeout:30000});
     await li(p,id).getByText(new RegExp('Destino '+(id===51?'B14':'C13'))).waitFor();
     assert.equal(await p.getByLabel('Grupo próprio a pé').locator('option').count(),0);
   }
   async function assertArrived(){
     await a.getByLabel('Grupo próprio a pé').locator('option').getByText('Grupo 30 · B14',{exact:true}).waitFor({state:'attached'});
     await b.getByLabel('Grupo próprio a pé').locator('option').getByText('Grupo 31 · C13',{exact:true}).waitFor({state:'attached'});
     await li(a,51).getByText(/Disponível/).waitFor();await li(b,52).getByText(/Disponível/).waitFor();
     await a.locator('#allied-locations').getByText(/Grupo 31 · C13/).waitFor();
     await b.locator('#allied-locations').getByText(/Grupo 30 · B14/).waitFor();
     for(const p of [a,b]){
       const allies=await p.evaluate(()=>window.qaAllies);
       assert.equal(allies.length,1);
       assert(!Object.keys(allies[0]).some(k=>['profile','life','agility','inventory','ap','name'].includes(k)));
     }
   }
   if(mode==='travel-restart'){
     await assertArrived();console.log('PASS original sector arrivals durable on restart');return;
   }
   if(mode==='restart'){
     await assertMoving(a,51);await assertMoving(b,52);
     console.log('PASS original independent movement groups restored in transit');return;
   }
   await li(a,51).getByText(/Disponível/).waitFor();
   await li(b,52).getByText(/Disponível/).waitFor();
   assert.deepEqual(await a.getByLabel('Grupo próprio a pé').locator('option').evaluateAll(xs=>xs.map(x=>x.textContent)),['Grupo 30 · B13']);
   assert.deepEqual(await b.getByLabel('Grupo próprio a pé').locator('option').evaluateAll(xs=>xs.map(x=>x.textContent)),['Grupo 31 · B13']);
   if(mode==='after-crash'){
     await a.getByRole('button',{name:'Repetir deslocação por confirmar'}).click();
     await a.getByText('Deslocação anterior não aplicada.',{exact:true}).waitFor();
     assert.equal(await a.evaluate(()=>window.qaState.generation),0);
     await li(a,51).getByText(/Disponível/).waitFor();await li(b,52).getByText(/Disponível/).waitFor();
     console.log('PASS abandoned movement request explicitly retried, no route');return;
   }
   if(mode==='before-crash'){
     await a.getByLabel('Sector destino').fill('B14');
     fs.writeFileSync(artifact+'/ready','ready');
     for(let i=0;i<600&&!fs.existsSync(artifact+'/go');i++)await new Promise(r=>setTimeout(r,100));
     assert(fs.existsSync(artifact+'/go'));
     await move(a).click();
     const saved=await a.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-group-move:')).map(k=>JSON.parse(sessionStorage.getItem(k))));
     assert.equal(saved.length,1);fs.writeFileSync(artifact+'/pending.json',JSON.stringify(saved[0]));
     await a.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
     console.log('PASS precommit move intent interrupted');return;
   }
   const clock=p=>p.getByLabel('Velocidade estratégica');
   const state=()=>a.evaluate(()=>window.qaState);
   if(mode==='travel'){
     // Measure changes on a stationary map, before an arrival can
     // legitimately interrupt the original compression.
     const initial=(await state()).world;
     await clock(a).selectOption('4');
     await a.waitForFunction(()=>window.qaState?.selectedSpeed===4&&window.qaState?.effectiveSpeed===0&&window.qaState?.actualSpeed===0);
     await new Promise(r=>setTimeout(r,1400));assert.equal((await state()).world,initial);
     await clock(b).selectOption('2');
     try{await a.waitForFunction(()=>window.qaState?.effectiveSpeed===2&&window.qaState?.actualSpeed===2,{},{timeout:20000});}catch(e){fs.writeFileSync(artifact+'/clock-failure.json',JSON.stringify(await state()));throw e;}
     const low=await state();
     await clock(b).selectOption('3');
     try{await a.waitForFunction(()=>window.qaState?.effectiveSpeed===3&&window.qaState?.actualSpeed===3,{},{timeout:20000});}catch(e){fs.writeFileSync(artifact+'/clock-failure.json',JSON.stringify(await state()));throw e;}
     const medium=await state();
     await a.waitForFunction(t=>window.qaState?.world>t,initial,{timeout:10000});
     await clock(a).selectOption('0');await clock(b).selectOption('0');
     await a.getByText('Pausa confirmada',{exact:true}).waitFor();await b.getByText('Pausa confirmada',{exact:true}).waitFor();
     const final=await state();
     fs.writeFileSync(artifact+'/clock.json',JSON.stringify({initial,low:{effective:low.effectiveSpeed,actual:low.actualSpeed},medium:{effective:medium.effectiveSpeed,actual:medium.actualSpeed},generation:final.generation,world:final.world}));
     console.log('PASS original clock uses lowest choice 5 then 30, pause wins over 60, actual world advanced');
   }
   await a.getByLabel('Sector destino').fill('B13');assert(await move(a).isDisabled());
   await a.getByLabel('Sector destino').fill('P99');assert(await move(a).isDisabled());
   await a.getByLabel('Sector destino').fill('B14');
   await a.evaluate(()=>{window.qaOtherGroup=true;});
   await move(a).click();
   await a.getByText('Grupo não autorizado.',{exact:true}).waitFor();
   await li(a,51).getByText(/Disponível/).waitFor();await li(b,52).getByText(/Disponível/).waitFor();
   await a.evaluate(()=>{window.qaDropMoveReply=true;});
   await move(a).click();
   await a.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
   await enter(a);
   await a.getByRole('button',{name:'Repetir deslocação por confirmar'}).click();
   await a.getByText(/Deslocação confirmada. Próximo sector: B14/).waitFor();
   await assertMoving(a,51);await li(b,52).getByText(/Disponível/).waitFor();
   await b.getByLabel('Sector destino').fill('C13');await move(b).click();
   await b.getByText(/Deslocação confirmada. Próximo sector: C13/).waitFor();
   await assertMoving(a,51);await assertMoving(b,52);
   console.log('PASS foreign group rejected, real independent original routes, reply loss/reload/explicit retry');
   if(mode==='travel'){
     await clock(a).selectOption('4');await clock(b).selectOption('2');
     const until=Date.now()+90000;
     let resumed=false;
     while(Date.now()<until){
       const ra=await a.evaluate(()=>window.qaRoster?.find(x=>x.profile===51)),rb=await b.evaluate(()=>window.qaRoster?.find(x=>x.profile===52));
       if(ra?.x===14&&ra?.y===2&&!ra.between&&rb?.x===13&&rb?.y===3&&!rb.between)break;
       const s=await state();
       if(s.phase==='failed')throw Error('Authoritative travel worker stopped');
       if(s.phase==='native-hold'&&!resumed){
         resumed=true;await clock(a).selectOption('0');await clock(b).selectOption('0');
         await a.getByText('Pausa confirmada',{exact:true}).waitFor();
         await clock(a).selectOption('2');await clock(b).selectOption('2');
       }
       fs.writeFileSync(artifact+'/travel-last.json',JSON.stringify({ra,rb,state:s}));
       await new Promise(r=>setTimeout(r,300));
     }
     await clock(a).selectOption('0');await clock(b).selectOption('0');
     await a.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:30000});
     await b.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:30000});
     await assertArrived();
     console.log('PASS original movement event naturally advanced both independent squads to B14 and C13');
   }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
