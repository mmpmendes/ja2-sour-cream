const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,mode,coord]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
   const [owner,alice]=await Promise.all([browser.newContext(),browser.newContext()]);
   await owner.addInitScript(()=>{
     const original=WebSocket.prototype.addEventListener,send=WebSocket.prototype.send;
     WebSocket.prototype.addEventListener=function(type,callback,...opts){
       if(type!=='message'||typeof callback!=='function')return original.call(this,type,callback,...opts);
       return original.call(this,type,function(e){window.qaState=JSON.parse(e.data);if(window.qaState.transfer)window.qaTransfer=window.qaState.transfer;return callback.call(this,e);},...opts);
     };
     WebSocket.prototype.send=function(data){
       if(window.qaObserverTransfer&&typeof data==='string'){
         const msg=JSON.parse(data);
         if(msg.op==='heartbeat'){
           window.qaObserverTransfer=false;const s=window.qaState;
           return send.call(this,JSON.stringify({account:msg.account,op:'wallet-transfer',transfer:{epoch:s.epoch,generation:s.generation,requestId:crypto.randomUUID().replaceAll('-',''),destinationSlot:2,amount:1}}));
         }
       }
       return send.call(this,data);
     };
   });
   for(const [ctx,username] of [[owner,'owner'],[alice,'Alice']]){
     const result=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});
     assert.equal(result.status(),200);
   }
   let p=await owner.newPage(),q=await alice.newPage();
   async function enter(page){
     await page.goto(base+'/coop');
     const campaign=page.locator('article').filter({has:page.getByRole('heading',{name:'Tactical projection QA'})});
     await campaign.getByRole('button',{name:'Entrar na sessão'}).click();
     try{await page.locator('#session-panel').getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});}
     catch(e){console.error('QA observer phase:',await page.locator('#session-panel').textContent());throw e;}
   }
   const balance=(page,personal,treasury)=>page.getByText('Saldo pessoal: $'+personal+' · Tesouraria: $'+treasury,{exact:true}).waitFor({timeout:30000});
   async function read(page){
     return page.evaluate(async(id)=>{
       const account=(await (await fetch('/api/auth/session')).json()).id;
       const headers={'X-SourCream-Account':account,'X-SourCream-Sync':'1'};
       const w=await fetch('/api/coop/campaigns/'+id+'/economy',{headers});
       if(!w.ok)throw Error('Wallet unavailable');return w.json();
     },cid);
   }
   async function recruits(page){
     return page.evaluate(async(id)=>{
       const account=(await (await fetch('/api/auth/session')).json()).id;
       const r=await fetch('/api/coop/campaigns/'+id+'/recruits',{headers:{'X-SourCream-Account':account,'X-SourCream-Sync':'1'}});
       if(!r.ok)throw Error('recruits');return (await r.json()).recruits;
     },cid);
   }
   async function arrivedGroup(page,profile){
     const li=page.locator('#own-roster li[data-profile="'+profile+'"]');await li.getByText(/Disponível/).waitFor({timeout:30000});
     const m=/Grupo (\d+)/.exec(await li.textContent());assert(m&&Number(m[1])>0);return Number(m[1]);
   }
   if(mode==='arrival-restart'){
     const prev=JSON.parse(fs.readFileSync(coord+'/result.json','utf8'));
     await Promise.all([enter(p),enter(q)]);
     await balance(p,10960,9750);await balance(q,14625,9750);
     assert.equal(await arrivedGroup(p,1),prev.group);
     assert.notEqual(await arrivedGroup(q,52),prev.group);
     assert.equal((await recruits(p)).find(x=>x.profile===1).end,prev.end);
     console.log('PASS original independent groups and arrival contract persisted');return;
   }
   if(mode==='departure-restart'){
     const {refund}=JSON.parse(fs.readFileSync(coord+'/ready.json','utf8'));
     await enter(q);await q.getByText('Jogadores ligados: 1/1',{exact:true}).waitFor();
     await balance(q,14625,20710+refund);
     await enter(p);await balance(p,0,20710+refund);
     assert.equal((await read(p)).active,false);
     assert.equal(await p.locator('#own-roster li[data-profile="1"]').count(),0);
     assert(await p.getByRole('button',{name:'Observador (sem controlo do relógio)'}).isDisabled());
     console.log('PASS departed AIM history, observer and swept refund survive restart');return;
   }
   if(mode==='survivor-restart'){
     await Promise.all([enter(p),enter(q)]);
     await p.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();
     await balance(p,10110,9750);await balance(q,14625,9750);
     assert.equal((await read(p)).active,true);
     await p.locator('#own-roster li[data-profile="51"]').getByText(/Morto/).waitFor();
     await p.locator('#own-roster li[data-profile="1"]').waitFor();
     assert(await p.getByRole('button',{name:'Pedir avanço do relógio'}).isEnabled());
     console.log('PASS dead IMP but living AIM owner remains active across native restart');return;
   }
   if(mode==='restart'){
     await enter(q);await q.getByText('Jogadores ligados: 1/1',{exact:true}).waitFor();
     await balance(q,14625,23625);
     assert.equal((await read(q)).active,true);
     assert(await q.getByRole('button',{name:'Pedir avanço do relógio'}).isEnabled());
     await enter(p);await balance(p,0,23625);
     assert.equal((await read(p)).active,false);
     assert(await p.getByRole('button',{name:'Observador (sem controlo do relógio)'}).isDisabled());
     console.log('PASS observer is durable and absent spectator does not block active player on restart');return;
   }
   await Promise.all([enter(p),enter(q)]);
   await p.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();
   await q.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();
   await balance(p,(mode==='survivor'||mode.startsWith('departure-')||mode==='arrival-aim')?10960:14625,9750);await balance(q,14625,9750);
   await p.locator('#own-roster li[data-profile="51"]').getByText(/Morto/).waitFor();
   await q.locator('#own-roster li[data-profile="52"]').getByText(/Disponível/).waitFor();
   if(mode==='arrival-aim'){
     const hire=p.locator('#own-roster li[data-profile="1"]');await hire.getByText(/Em chegada/).waitFor();
     assert.equal((await recruits(p)).find(x=>x.profile===1).end,5100);
     fs.writeFileSync(coord+'/ready','ready');
     for(let i=0;i<600&&!fs.existsSync(coord+'/go');i++)await new Promise(r=>setTimeout(r,100));
     assert(fs.existsSync(coord+'/go'));
     await p.getByRole('button',{name:'Pedir avanço do relógio'}).click();
     await q.getByRole('button',{name:'Pedir avanço do relógio'}).click();
     try{await p.waitForFunction(()=>window.qaState?.generation>=1,{},{timeout:30000});}
     catch(e){console.error('Arrival state',await p.evaluate(()=>window.qaState));throw e;}
     if(await p.getByRole('button',{name:'Pedir pausa'}).count())await p.getByRole('button',{name:'Pedir pausa'}).click();
     await p.getByText('Pausa confirmada',{exact:true}).waitFor();
     const group=await arrivedGroup(p,1),otherGroup=await arrivedGroup(q,52);
     assert.notEqual(group,otherGroup);
     await balance(p,10960,9750);await balance(q,14625,9750);
     const contract=(await recruits(p)).find(x=>x.profile===1);assert(contract.end>0);
     fs.writeFileSync(coord+'/result.json',JSON.stringify({group,otherGroup,end:contract.end}));
     console.log('PASS original AIM arrival separate group and updated contract',group,otherGroup,contract.end);return;
   }
   if(mode==='departure-full'||mode==='departure-partial'){
     const hire=p.locator('#own-roster li[data-profile="1"]');await hire.waitFor();
     const m=/Saúde (\d+)\/(\d+)/.exec(await hire.textContent());assert(m);
     const max=Number(m[2]),life=mode==='departure-full'?max:Math.floor(max/2);
     const refund=mode==='departure-full'?1900:Math.floor((Math.floor(2*1900*life/max)+1)/2);
     fs.writeFileSync(coord+'/ready.json',JSON.stringify({refund,life,max}));
     for(let i=0;i<600&&!fs.existsSync(coord+'/go');i++)await new Promise(r=>setTimeout(r,100));
     assert(fs.existsSync(coord+'/go'));
     await p.getByRole('button',{name:'Pedir avanço do relógio'}).click();
     await q.getByRole('button',{name:'Pedir avanço do relógio'}).click();
     try{await balance(p,0,20710+refund);}catch(e){console.error('Departure state',await p.evaluate(()=>window.qaState));throw e;}
     await balance(q,14625,20710+refund);
     await q.getByText('Jogadores ligados: 1/1',{exact:true}).waitFor();
     assert.equal((await read(p)).active,false);
     await p.locator('#own-roster li[data-profile="1"]').waitFor({state:'detached'});
     console.log('PASS original departure refunds former owner and sweeps after final living AIM leaves',refund);return;
   }
   if(mode==='after-crash')assert.equal(await p.evaluate(()=>window.qaState.recovered),true);
   await p.getByRole('button',{name:'Pedir avanço do relógio'}).click();
   await q.getByRole('button',{name:'Pedir avanço do relógio'}).click();
   await p.waitForFunction(()=>window.qaState?.permit===true,{},{timeout:20000});
   if(mode==='before-crash'){
     fs.writeFileSync(coord+'/ready.json',JSON.stringify(await p.evaluate(()=>({generation:window.qaState.generation,epoch:window.qaState.epoch}))));
     await p.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
     console.log('PASS browser disconnected after native checkpoint before observer commit');return;
   }
   await p.getByRole('button',{name:'Pedir pausa'}).click();
   if(mode==='survivor'){
     await p.waitForFunction(()=>window.qaState?.generation>=1&&window.qaState?.phase==='paused');
     await balance(p,10960,9750);await balance(q,14625,9750);
     assert.equal((await read(p)).active,true);
     await p.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();
     await p.locator('#own-roster li[data-profile="1"]').waitFor();
     await p.getByLabel('Mercenário próprio').selectOption({value:'1'});
     await p.getByRole('button',{name:'Renovar contrato'}).click();
     await p.getByText('Contrato confirmado.',{exact:true}).waitFor();
     await balance(p,10110,9750);assert.equal((await read(p)).active,true);
     console.log('PASS IMP death with living AIM does not remove wallet, presence or contract command rights');return;
   }
   try{await balance(p,0,24375);}catch(e){console.error('Observer result state:',await p.evaluate(()=>window.qaState));throw e;}
   await balance(q,14625,24375);
   await q.getByText('Jogadores ligados: 1/1',{exact:true}).waitFor();
   const a=await read(p),b=await read(q);
   assert.equal(a.active,false);assert.equal(b.active,true);assert.equal(a.generation,b.generation);
   assert(await p.getByRole('button',{name:'Observador (sem controlo do relógio)'}).isDisabled());
   assert(await p.getByRole('button',{name:'Transferir',exact:true}).isDisabled());
   assert(await p.getByRole('button',{name:'Propor e aprovar treino de milícia'}).isDisabled());
   await p.evaluate(()=>{window.qaObserverTransfer=true;});
   await p.waitForFunction(()=>window.qaTransfer?.result==='forbidden');
   assert.deepEqual(await read(p),a);
   await p.close();
   await q.getByText('Jogadores ligados: 1/1',{exact:true}).waitFor();
   await q.getByLabel('Treinador e sector').selectOption({value:'52:13:2'});
   await q.getByRole('button',{name:'Propor e aprovar treino de milícia'}).click();
   await q.getByText('Despesa comum aprovada e paga.',{exact:true}).waitFor({timeout:30000});
   await balance(q,14625,23625);
   await q.getByText('B13 · $750 · 1/1 aprovações · Paga',{exact:true}).waitFor();
   console.log('PASS native dead IMP becomes observer on checkpoint; atomic wallet sweep, no observer command, single active common expense');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
