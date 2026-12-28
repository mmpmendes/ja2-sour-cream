const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,mode,coord]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
   const [owner,alice]=await Promise.all([browser.newContext(),browser.newContext()]);
   for(const ctx of [owner,alice])await ctx.addInitScript(()=>{
     const nativeSend=WebSocket.prototype.send;
     WebSocket.prototype.send=function(data){
       if(window.qaAlterCredit&&typeof data==="string"){const msg=JSON.parse(data);if(msg.op==="merc-credit"){Object.assign(msg.credit,window.qaAlterCredit);window.qaAlterCredit=null;return nativeSend.call(this,JSON.stringify(msg));}}
       return nativeSend.call(this,data);
     };
     const original=WebSocket.prototype.addEventListener;
     WebSocket.prototype.addEventListener=function(type,callback,...opts){
       if(type!=='message'||typeof callback!=='function')return original.call(this,type,callback,...opts);
       return original.call(this,type,function(e){
         window.qaState=JSON.parse(e.data);if(window.qaState.inventory)window.qaOwnedInventory=window.qaState.inventory;
         if(window.qaDropCreditReply&&JSON.parse(e.data)?.creditReply?.result==='applied'){
           window.qaDropCreditReply=false;this.close();return;
         }
         return callback.call(this,e);
       },...opts);
     };
   });
   for(const [ctx,username] of [[owner,'owner'],[alice,'Alice']]){
     const result=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});
     assert.equal(result.status(),200);
   }
   const p=await owner.newPage(),q=await alice.newPage();
   async function enter(page){
     await page.goto(base+'/coop');
     const campaign=page.locator('article').filter({has:page.getByRole('heading',{name:'Tactical projection QA'})});
     await campaign.getByRole('button',{name:'Entrar na sessão'}).click();
     try{await page.locator('#session-panel').getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});}
     catch(e){console.error('QA session phase:',await page.locator('#session-panel').textContent());throw e;}
     await page.getByText('Jogadores ligados: 2/2').waitFor({timeout:30000});
     await page.getByLabel('Mercenário MERC').waitFor();
   }
   await Promise.all([enter(p),enter(q)]);
   const wallet=p.locator('#session-panel'),other=q.locator('#session-panel');
   async function balance(panel,personal){
     await panel.getByText('Saldo pessoal: $'+personal+' · Tesouraria: $9750',{exact:true}).waitFor({timeout:30000});
   }
   async function read(page){
     return page.evaluate(async(id)=>{
       const account=(await (await fetch('/api/auth/session')).json()).id;
       const headers={'X-SourCream-Account':account,'X-SourCream-Sync':'1'};
       const w=await fetch('/api/coop/campaigns/'+id+'/economy',{headers});
       const pr=await fetch('/api/coop/campaigns/'+id+'/credit-account',{headers});
       if(!w.ok||!pr.ok)throw Error('Wallet or credit unavailable');
       return {wallet:await w.json(),credit:await pr.json()};
     },cid);
   }
   async function assertRoster(page,expected){
     if(process.env.SOURCREAM_COOP_M2_ROSTER_PROOF!=='1')return;
     const list=page.locator('#own-roster');
     for(const profile of expected)await list.locator('li[data-profile="'+profile+'"]').waitFor({timeout:30000});
     const ids=await list.locator('li').evaluateAll(xs=>xs.map(e=>Number(e.dataset.profile)).sort((a,b)=>a-b));
     assert.deepEqual(ids,expected);
   }
   async function assertInventory(page,expected){
     if(process.env.SOURCREAM_COOP_M2_INVENTORY_PROOF!=='1')return;
     await page.getByLabel('Mercenário do inventário').waitFor();
     await page.waitForFunction(ids=>{
       const rows=window.qaOwnedInventory;
       return Array.isArray(rows)&&JSON.stringify([...new Set(rows.map(x=>x.profile))].sort((a,b)=>a-b))===JSON.stringify(ids)&&rows.length===ids.length*19;
     },expected,{timeout:30000});
     const rows=await page.evaluate(()=>window.qaOwnedInventory);
     assert(rows.every(x=>expected.includes(x.profile)&&/^[0-9a-f]{16}$/.test(x.fingerprint)));
     for(const id of expected)assert.deepEqual(rows.filter(x=>x.profile===id).map(x=>x.slot),Array.from({length:19},(_,i)=>i));
   }
   async function assertFinal(){
     await balance(wallet,14425);await balance(other,14625);
     const a=await read(p),b=await read(q);
     assert.equal(a.wallet.generation,4);assert.equal(b.wallet.generation,4);
     assert.equal(a.credit.status,4);assert.equal(b.credit.status,4);
     assert.deepEqual(a.credit.debts,[{profile:40,days:0,rate:200,amount:0}]);
     assert.deepEqual(b.credit.debts,[{profile:41,days:1,rate:150,amount:150}]);
     await assertRoster(p,[40,51]);await assertRoster(q,[41,52]);
     await assertInventory(p,[40,51]);await assertInventory(q,[41,52]);
   }
   if(mode==='departure-restart'){
     await balance(wallet,14425);await balance(other,14625);
     await assertRoster(p,[51]);await assertRoster(q,[41,52]);
     const a=await read(p),b=await read(q);
     assert.deepEqual(a.credit.debts,[{profile:40,days:0,rate:200,amount:0}]);
     assert.deepEqual(b.credit.debts,[{profile:41,days:1,rate:150,amount:150}]);
     console.log('PASS retired MERC stays outside roster while original debt settlement survives restart');return;
   }
   if(mode==='departure'){
     await balance(wallet,14625);await balance(other,14625);
     await assertRoster(p,[40,51]);await assertRoster(q,[41,52]);
     fs.writeFileSync(coord+'/ready','ready');
     for(let i=0;i<600&&!fs.existsSync(coord+'/go');i++)await new Promise(r=>setTimeout(r,100));
     assert(fs.existsSync(coord+'/go'));
     await p.getByRole('button',{name:'Pedir avanço do relógio'}).click();
     await q.getByRole('button',{name:'Pedir avanço do relógio'}).click();
     await p.waitForFunction(()=>window.qaState?.generation>=1,{},{timeout:30000});
     await p.getByRole('button',{name:'Pedir pausa'}).click();
     await p.getByText('Pausa confirmada',{exact:true}).waitFor();
     await p.locator('#own-roster li[data-profile="40"]').waitFor({state:'detached'});
     await assertRoster(p,[51]);await assertRoster(q,[41,52]);
     const a=await read(p),b=await read(q);
     assert.equal(a.wallet.personal,14625);assert.equal(b.wallet.personal,14625);
     assert.deepEqual(a.credit.debts,[{profile:40,days:1,rate:200,amount:200}]);
     assert.deepEqual(b.credit.debts,[{profile:41,days:1,rate:150,amount:150}]);
     await q.getByLabel('Mercenário MERC').locator('option[value="40"]:disabled').waitFor({state:'attached'});
     await p.getByRole('button',{name:'Pagar dívida'}).click();
     await p.getByText('Operação MERC confirmada.',{exact:true}).waitFor();
     await balance(wallet,14425);await balance(other,14625);
     const paid=await read(p);assert.deepEqual(paid.credit.debts,[{profile:40,days:0,rate:200,amount:0}]);
     assert.deepEqual((await read(q)).credit.debts,b.credit.debts);
     console.log('PASS immediately removed control of departing MERC but retained former owner debt until original payment');return;
   }
   if(mode==='restart'){await assertFinal();console.log('PASS real native account and private outstanding debt restored');return;}
   await balance(wallet,14625);await balance(other,14625);
   await assertRoster(p,[51]);await assertRoster(q,[52]);
   await wallet.getByRole('button',{name:'Abrir conta MERC'}).click();
   await wallet.getByText('Operação MERC confirmada.',{exact:true}).waitFor();
   await other.getByText('Conta MERC aberta · estado 4',{exact:true}).waitFor();
   assert.equal((await read(p)).wallet.generation,1);
   await p.getByLabel('Mercenário MERC').selectOption({value:'40'});
   await wallet.getByText('Tarifa diária: $200 · sem pagamento inicial',{exact:true}).waitFor();
   await wallet.getByRole('button',{name:'Contratar a crédito'}).click();
   await wallet.getByLabel('Dívidas pessoais MERC').locator('option[value="40"]').waitFor({state:'attached'});
   await q.getByLabel('Mercenário MERC').locator('option[value="40"]:disabled').waitFor({state:'attached'});
   await q.getByLabel('Mercenário MERC').selectOption({value:'41'});
   await q.evaluate(()=>{window.qaAlterCredit={profile:40};});
   await other.getByRole('button',{name:'Contratar a crédito'}).click();
   await other.getByText('Operação MERC indisponível.',{exact:true}).waitFor();
   assert.equal((await read(q)).wallet.generation,2);
   await assertRoster(p,[40,51]);await assertRoster(q,[52]);
   await other.getByRole('button',{name:'Contratar a crédito'}).click();
   await other.getByLabel('Dívidas pessoais MERC').locator('option[value="41"]').waitFor({state:'attached'});
   await balance(wallet,14625);await balance(other,14625);
   const a=await read(p),b=await read(q);
   assert.equal(a.wallet.generation,3);assert.equal(b.wallet.generation,3);
   assert.deepEqual(a.credit.debts,[{profile:40,days:1,rate:200,amount:200}]);
   assert.deepEqual(b.credit.debts,[{profile:41,days:1,rate:150,amount:150}]);
   await p.evaluate(()=>{window.qaAlterCredit={profile:41,total:150};});
   await wallet.getByRole('button',{name:'Pagar dívida'}).click();
   await wallet.getByText('Operação MERC não autorizada.',{exact:true}).waitFor();
   assert.equal((await read(p)).wallet.generation,3);
   await p.evaluate(()=>{window.qaDropCreditReply=true;});
   await wallet.getByRole('button',{name:'Pagar dívida'}).click();
   await wallet.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
   await enter(p);
   await wallet.getByRole('button',{name:'Repetir operação MERC por confirmar'}).click();
   await wallet.getByText('Operação MERC confirmada.',{exact:true}).waitFor();
   await assertFinal();
   console.log('PASS two Chrome users open original MERC account, hire distinct mercenaries without upfront payment, reject duplicate and foreign debt, isolate debts, settle one debt and retry lost reply');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
