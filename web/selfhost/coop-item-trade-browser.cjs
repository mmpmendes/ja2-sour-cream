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
         const d=JSON.parse(e.data);window.qaState=d;if(d.inventory)window.qaInventory=d.inventory;if(d.roster)window.qaRoster=d.roster;
         if(window.qaDropTradeReply&&d.trade?.result==='applied'){window.qaDropTradeReply=false;this.close();return;}
         return callback.call(this,e);
       },...opts);
     };
     WebSocket.prototype.send=function(data){
       if(window.qaTamperTrade&&typeof data==='string'){
         const msg=JSON.parse(data);
         if(msg.op==='item-trade'){Object.assign(msg.trade,window.qaTamperTrade);window.qaTamperTrade=null;return send.call(this,JSON.stringify(msg));}
       }
       return send.call(this,data);
     };
   });
   for(const [ctx,username] of [[owner,'owner'],[alice,'Alice']]){
     assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   }
   const a=await owner.newPage(),b=await alice.newPage();
   async function enter(page){
     await page.goto(base+'/coop');
     await page.locator('article').filter({has:page.getByRole('heading',{name:'Tactical projection QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();
     await page.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});
     await page.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();
     await page.getByText('Saldo pessoal: $14625 · Tesouraria: $9750',{exact:true}).waitFor();
     await page.waitForFunction(()=>window.qaInventory?.length===19&&!window.qaState?.inventoryPending,{},{timeout:20000});
   }
   const inv=p=>p.evaluate(()=>window.qaInventory);
   const generation=p=>p.evaluate(()=>window.qaState.generation);
   const offerBtn=p=>p.getByRole('button',{name:'Propor objeto',exact:true});
   const acceptBtn=p=>p.getByRole('button',{name:'Aceitar objeto',exact:true});
   const cancelBtn=p=>p.getByRole('button',{name:'Cancelar ou recusar objeto',exact:true});
   const choice=p=>p.getByLabel('Propostas de objetos');
   if(mode==='after-crash'){
     const saved=JSON.parse(fs.readFileSync(artifact+'/pending.json','utf8'));
     await b.goto(base+'/coop');
     await b.evaluate(async([id,request])=>{
       const account=(await (await fetch('/api/auth/session')).json()).id;
       sessionStorage.setItem('sc13-item-trade:'+account+':'+id,JSON.stringify(request));
     },[cid,saved]);
   }
   await Promise.all([enter(a),enter(b)]);
   const ai=await inv(a),bi=await inv(b);
   assert(ai.every(x=>x.profile===51&&x.owner===1));assert(bi.every(x=>x.profile===52&&x.owner===2));
   if(mode==='after-crash'){
     const proof=JSON.parse(fs.readFileSync(artifact+'/item-trade-before.json','utf8'));
     assert.deepEqual(ai,proof.ai);assert.deepEqual(bi,proof.bi);
     await b.getByRole('button',{name:'Repetir troca por confirmar'}).click();
     await b.getByText('Troca anterior não aplicada.',{exact:true}).waitFor();
     assert.equal(await generation(b),3);
     assert.equal(await choice(a).locator('option').count(),0);
     assert.equal(await choice(b).locator('option').count(),0);
     console.log('PASS abandoned item intent explicitly retried; original letter and other pockets intact');return;
   }
   if(mode==='restart'){
     const proof=JSON.parse(fs.readFileSync(artifact+'/item-trade-before.json','utf8'));
     assert.deepEqual(ai,proof.expectedA);assert.deepEqual(bi,proof.expectedB);
     assert.equal(await choice(a).locator('option').count(),0);
     assert.equal(await choice(b).locator('option').count(),0);
     console.log('PASS original transferred object and remaining pockets persisted on restart');return;
   }
   const source=ai.find(x=>x.item===227&&x.slot>=7);
   assert(source,'Expected real original opening letter in an A pocket; actual '+JSON.stringify(ai));
   const dst=bi.find(x=>x.slot>=7&&x.slot<=10&&x.item===0);
   assert(dst,'Need original empty big pocket');
   assert.equal([...ai,...bi].filter(x=>x.item===227).length,1);
   const expectedA=ai.map(x=>x.slot===source.slot?{...x,item:0,count:0,condition:0,fingerprint:'0000000000000000'}:x);
   const expectedB=bi.map(x=>x.slot===dst.slot?{...source,profile:52,owner:2,slot:dst.slot}:x);
   fs.writeFileSync(artifact+'/item-trade-before.json',JSON.stringify({source,dst,ai,bi,expectedA,expectedB}));
   await a.getByLabel('Objeto próprio a oferecer').selectOption('51:'+source.slot);
   await b.getByLabel('Bolso próprio vazio').selectOption('52:'+dst.slot);
   await a.evaluate(()=>window.qaTamperTrade={fingerprint:'1234567890abcdef'});
   await offerBtn(a).click();
   await a.getByText('Inventário alterado; confirma novamente.',{exact:true}).waitFor();
   assert.equal(await generation(a),0);
   await a.evaluate(()=>window.qaTamperTrade={actor:52});
   await offerBtn(a).click();
   await a.getByText('Consentimento ou propriedade inválida.',{exact:true}).waitFor();
   assert.equal(await generation(a),0);
   await offerBtn(a).click();await a.getByText('Proposta de objeto enviada.',{exact:true}).waitFor();
   await choice(b).locator('option').getByText(/Recebida.*Objeto #227/).waitFor({state:'attached'});
   assert.equal(await generation(a),1);
   assert.equal(await generation(b),1);
   assert.deepEqual(await inv(a),ai);assert.deepEqual(await inv(b),bi);
   assert(await acceptBtn(a).isDisabled(),'Sender cannot consent on behalf of receiver');
   const forgedOffer=await choice(a).inputValue();
   const ownEmpty=ai.find(x=>x.slot>=7&&x.item===0);
   await a.evaluate(fields=>window.qaTamperTrade=fields,{action:'accept',inventoryRev:await a.evaluate(()=>window.qaState.inventoryRevision),actor:51,pocket:ownEmpty.slot,offerId:forgedOffer});
   await cancelBtn(a).click();
   await a.getByText('Consentimento ou propriedade inválida.',{exact:true}).waitFor();
   assert.equal(await generation(a),1);
   assert.deepEqual(await inv(a),ai);assert.deepEqual(await inv(b),bi);

   // Use actual receiver UI cancellation; no mutation or debit on refusal.
   await cancelBtn(b).click();await b.getByText('Proposta de objeto cancelada.',{exact:true}).waitFor();
   await a.waitForFunction(()=>window.qaState?.generation===2&&window.qaState.tradeOffers.length===0);
   assert.deepEqual(await inv(a),ai);assert.deepEqual(await inv(b),bi);
   await offerBtn(a).click();await a.getByText('Proposta de objeto enviada.',{exact:true}).waitFor();
   await choice(b).locator('option').getByText(/Recebida.*Objeto #227/).waitFor({state:'attached'});
   await b.getByLabel('Bolso próprio vazio').selectOption('52:'+dst.slot);
   const occupied=bi.find(x=>x.slot>=7&&x.item>0);
   await b.evaluate(pocket=>window.qaTamperTrade={pocket},occupied.slot);
   await acceptBtn(b).click();await b.getByText('Troca indisponível pelas regras originais.',{exact:true}).waitFor();
   assert.equal(await generation(b),3);assert.deepEqual(await inv(a),ai);assert.deepEqual(await inv(b),bi);
   if(mode==='boundaries'){
     await b.getByLabel('Sector destino').fill('C13');await b.getByRole('button',{name:'Planear deslocação'}).click();
     await b.getByText(/Deslocação confirmada. Próximo sector: C13/).waitFor();
     await b.waitForFunction(()=>window.qaRoster[0].between);
     await b.getByLabel('Bolso próprio vazio').selectOption('52:'+dst.slot);
     await acceptBtn(b).click();await b.getByText('Troca indisponível pelas regras originais.',{exact:true}).waitFor();
     assert.deepEqual(await inv(a),ai);assert.deepEqual(await inv(b),bi);
     await a.getByLabel('Velocidade estratégica').selectOption('4');await b.getByLabel('Velocidade estratégica').selectOption('2');
     await b.waitForFunction(()=>window.qaRoster?.[0]?.x===13&&window.qaRoster?.[0]?.y===3&&!window.qaRoster[0].between,{},{timeout:90000});
     await a.getByLabel('Velocidade estratégica').selectOption('0');await b.getByLabel('Velocidade estratégica').selectOption('0');
     await a.getByText('Pausa confirmada',{exact:true}).waitFor();await b.getByText('Pausa confirmada',{exact:true}).waitFor();
     await b.getByLabel('Bolso próprio vazio').selectOption('52:'+dst.slot);
     await acceptBtn(b).click();await b.getByText('Troca indisponível pelas regras originais.',{exact:true}).waitFor();
     assert.deepEqual(await inv(a),ai);assert.deepEqual(await inv(b),bi);
     await cancelBtn(b).click();await b.getByText('Proposta de objeto cancelada.',{exact:true}).waitFor();
     console.log('PASS stale object, occupied pocket, travelling and different sectors reject without moving the original letter');return;
   }
   await b.evaluate(()=>window.qaTamperTrade={actor:51});
   await acceptBtn(b).click();await b.getByText('Consentimento ou propriedade inválida.',{exact:true}).waitFor();
   assert.equal(await generation(b),3);
   if(mode==='before-crash'){
     fs.writeFileSync(artifact+'/ready','ready');
     for(let i=0;i<600&&!fs.existsSync(artifact+'/go');i++)await new Promise(r=>setTimeout(r,100));
     assert(fs.existsSync(artifact+'/go'));
     await acceptBtn(b).click();
     const saved=await b.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-item-trade:')).map(k=>JSON.parse(sessionStorage.getItem(k))));
     assert.equal(saved.length,1);fs.writeFileSync(artifact+'/pending.json',JSON.stringify(saved[0]));
     await b.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
     console.log('PASS durable item acceptance interrupted before original action');return;
   }
   await b.evaluate(()=>window.qaDropTradeReply=true);
   await acceptBtn(b).click();
   await b.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
   await enter(b);
   await b.getByRole('button',{name:'Repetir troca por confirmar'}).click();
   await b.getByText('Troca de objeto confirmada.',{exact:true}).waitFor();
   await a.waitForFunction(x=>JSON.stringify(window.qaInventory)===JSON.stringify(x),expectedA);
   await b.waitForFunction(x=>JSON.stringify(window.qaInventory)===JSON.stringify(x),expectedB);
   assert.equal(await generation(b),4);
   assert.equal([...(await inv(a)),...(await inv(b))].filter(x=>x.item===227).length,1);
   console.log('PASS actual original letter moved once by consent; refusal, wrong owner, lost reply and cached retry; all other items unchanged');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
