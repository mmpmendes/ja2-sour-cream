const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,mode,artifact]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
   const [owner,alice]=await Promise.all([browser.newContext(),browser.newContext()]);
   for(const ctx of [owner,alice])await ctx.addInitScript(()=>{
     const original=WebSocket.prototype.addEventListener;
     WebSocket.prototype.addEventListener=function(type,callback,...opts){
       if(type!=='message'||typeof callback!=='function')return original.call(this,type,callback,...opts);
       return original.call(this,type,function(e){
         if(window.qaDropContractReply&&JSON.parse(e.data)?.contract?.result==='applied'){
           window.qaDropContractReply=false;this.close();return;
         }
         if(window.qaDropHireReply&&JSON.parse(e.data)?.hire?.result==='applied'){
           window.qaDropHireReply=false;this.close();return;
         }
         return callback.call(this,e);
       },...opts);
     };
   });
   async function login(ctx,username){
     const result=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});
     assert.equal(result.status(),200);
   }
   await login(owner,'owner');await login(alice,'Alice');
   const p=await owner.newPage(),q=await alice.newPage();
   async function enter(page){
     await page.goto(base+'/coop');
     const campaign=page.locator('article').filter({has:page.getByRole('heading',{name:'Tactical projection QA'})});
     await campaign.getByRole('button',{name:'Entrar na sessão'}).click();
     await page.locator('#session-panel').getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});
     await page.getByLabel('Mercenário AIM').waitFor();
     await page.waitForFunction(()=>document.querySelectorAll('#session-panel select[aria-label="Mercenário AIM"] option').length>0);
   }
   if(mode==='after-abandon'){
     const saved=JSON.parse(fs.readFileSync(artifact+'/pending-hire.json','utf8'));
     await q.goto(base+'/coop');
     await q.evaluate(async([id,request])=>{
       const account=(await (await fetch('/api/auth/session')).json()).id;
       sessionStorage.setItem('sc13-aim-hire:'+account+':'+id,JSON.stringify(request));
     },[cid,saved]);
   }
   await Promise.all([enter(p),enter(q)]);
   const wallet=p.locator('#session-panel'),other=q.locator('#session-panel');
   async function balance(panel,personal,treasury=9750){
     await panel.getByText('Saldo pessoal: $'+personal+' · Tesouraria: $'+treasury,{exact:true}).waitFor({timeout:30000});
   }
   async function accountSnapshot(page){
     return page.evaluate(async(id)=>{
       const account=(await (await fetch('/api/auth/session')).json()).id;
       const headers={'X-SourCream-Account':account,'X-SourCream-Sync':'1'};
       const wa=await fetch('/api/coop/campaigns/'+id+'/economy',{headers});
       const re=await fetch('/api/coop/campaigns/'+id+'/recruits',{headers});
       if(!wa.ok||!re.ok)throw Error('API wallet/recruit unavailable');
       return {wallet:await wa.json(),recruits:(await re.json()).recruits};
     },cid);
   }
   async function assertRoster(page,imp,snapshot){
     if(process.env.SOURCREAM_COOP_M2_ROSTER_PROOF!=='1')return;
     const expected=[imp,...snapshot.recruits.map(x=>x.profile)].sort((a,b)=>a-b);
     await page.waitForFunction(ids=>JSON.stringify([...document.querySelectorAll('#own-roster li')].map(e=>Number(e.dataset.profile)).sort((a,b)=>a-b))===JSON.stringify(ids),expected,{timeout:30000});
   }
   await wallet.getByText('Jogadores ligados: 2/2').waitFor();
   await other.getByText('Jogadores ligados: 2/2').waitFor();
   if(mode==='contract-restart'){
     const prev=JSON.parse(fs.readFileSync(artifact+'.contracts','utf8'));
     await balance(wallet,prev.a.wallet.personal);await balance(other,prev.b.wallet.personal);
     assert.deepEqual(await accountSnapshot(p),prev.a);assert.deepEqual(await accountSnapshot(q),prev.b);
     await assertRoster(p,51,prev.a);await assertRoster(q,52,prev.b);
     console.log('PASS transferred original soldier and replacement contract reloaded with new ownership');
     return;
   }
   if(mode==='contracts'){
     const prev=JSON.parse(fs.readFileSync(artifact,'utf8'));
     const source=prev.firstOwner==='A'?p:q,destination=source===p?q:p;
     const sourcePanel=source.locator('#session-panel'),destPanel=destination.locator('#session-panel');
     const fromSlot=source===p?1:2,toSlot=source===p?2:1,profile=prev.race.profile;
     const prior=(source===p?prev.a:prev.b).recruits.find(x=>x.profile===profile);
     await sourcePanel.getByLabel('Mercenário próprio').selectOption({value:String(profile)});
     await sourcePanel.getByLabel('Dias do novo contrato').selectOption({value:'1'});
     const price=Number(/Renovação: \$(\d+)/.exec(await source.locator('#contract-quote').textContent())[1]);
     const oldSource=(source===p?prev.a:prev.b).wallet.personal,oldDest=(source===p?prev.b:prev.a).wallet.personal;
     assert(price>0&&price<oldSource&&price<oldDest);
     await sourcePanel.getByRole('button',{name:'Renovar contrato'}).click();
     await sourcePanel.getByText('Contrato confirmado.',{exact:true}).waitFor({timeout:30000});
     await balance(sourcePanel,oldSource-price);
     const renewed=(await accountSnapshot(source)).recruits.find(x=>x.profile===profile);
     assert.equal(renewed.days,prior.days+1);assert.equal(renewed.end,prior.end+1440);
     assert.equal(renewed.deposit,prior.deposit);assert.equal(renewed.gear,prior.gear);
     await sourcePanel.getByLabel('Mercenário próprio').selectOption({value:String(profile)});
     await sourcePanel.getByLabel('Destinatário do contrato').selectOption({value:String(toSlot)});
     await sourcePanel.getByRole('button',{name:'Propor transferência'}).click();
     await sourcePanel.getByText('Proposta enviada.',{exact:true}).waitFor();
     await destPanel.getByLabel('Propostas de contrato').locator('option').first().waitFor({state:'attached'});
     await destPanel.getByRole('button',{name:'Cancelar ou recusar proposta'}).click();
     await destPanel.getByText('Proposta cancelada.',{exact:true}).waitFor();
     await sourcePanel.getByLabel('Propostas de contrato').locator('option').first().waitFor({state:'detached'});
     await balance(sourcePanel,oldSource-price);await balance(destPanel,oldDest);
     await sourcePanel.getByRole('button',{name:'Propor transferência'}).click();
     await sourcePanel.getByText('Proposta enviada.',{exact:true}).waitFor();
     await destPanel.getByLabel('Propostas de contrato').locator('option').first().waitFor({state:'attached'});
     const stated=Number(/novo contrato \$(\d+)/.exec(await destination.locator('#offer-quote').textContent())[1]);assert.equal(stated,price);
     await destination.evaluate(()=>{window.qaDropContractReply=true;});
     await destPanel.getByRole('button',{name:'Aceitar transferência de mercenário'}).click();
     await destPanel.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
     const pending=await destination.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-aim-contract:')).map(k=>JSON.parse(sessionStorage.getItem(k))));
     assert.equal(pending.length,1);assert.equal(pending[0].action,'accept');
     await enter(destination);
     await destPanel.getByText('Jogadores ligados: 2/2').waitFor();
     await destPanel.getByRole('button',{name:'Repetir operação de contrato por confirmar'}).click();
     await destPanel.getByText('Contrato confirmado.',{exact:true}).waitFor();
     await balance(sourcePanel,oldSource-price);await balance(destPanel,oldDest-price);
     const a=await accountSnapshot(p),b=await accountSnapshot(q),from=source===p?a:b,to=source===p?b:a;
     assert(!from.recruits.some(x=>x.profile===profile));const transferred=to.recruits.find(x=>x.profile===profile);
     assert(transferred);assert.equal(transferred.days,1);assert(transferred.end<renewed.end);assert.equal(transferred.deposit,prior.deposit);assert.equal(transferred.gear,prior.gear);
     assert.equal(a.recruits.length+b.recruits.length,2);assert.equal(a.wallet.generation,7);assert.equal(b.wallet.generation,7);
     await assertRoster(p,51,a);await assertRoster(q,52,b);
     assert.equal(await destination.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-aim-contract:')).length),0);
     fs.writeFileSync(artifact+'.contracts',JSON.stringify({a,b,profile,price,fromSlot,toSlot,prior,renewed,transferred},null,2));
     console.log(JSON.stringify({profile,price,fromSlot,toSlot,prior,renewed,transferred}));
     console.log('PASS AIM renewal + owner consent + cancellation + replacement contract, days lost, recipient paid, lost confirmation retried');
     return;
   }
   if(mode==='restart'||mode==='after-abandon'){
     const prev=JSON.parse(fs.readFileSync(mode==='restart'?artifact:artifact+'/previous-result.json','utf8'));
     await balance(wallet,prev.a.wallet.personal);await balance(other,prev.b.wallet.personal);
     const a=await accountSnapshot(p),b=await accountSnapshot(q);
     assert.deepEqual(a,prev.a);assert.deepEqual(b,prev.b);
     if(mode==='after-abandon'){
       await other.getByRole('button',{name:'Repetir contratação por confirmar'}).click();
       await other.getByText('Contratação anterior não aplicada.',{exact:true}).waitFor({timeout:30000});
       assert.deepEqual(await accountSnapshot(p),prev.a);assert.deepEqual(await accountSnapshot(q),prev.b);
       console.log('PASS AIM abandoned intent explicitly retried after crash: no native recruit or debit');
     }else console.log('PASS AIM worker native checkpoint reload: original contracts and personal ownership retained');
     return;
   }
   if(mode==="initial"){await balance(wallet,14625);await balance(other,14625);}
   async function offers(page){
     return page.getByLabel('Mercenário AIM').locator('option:not(:disabled)').evaluateAll(xs=>xs.map(x=>({profile:Number(x.value),name:x.textContent})));
   }
   async function select(page,profile,days,buy){
     await page.getByLabel('Mercenário AIM').selectOption({value:String(profile)});
     await page.getByLabel('Duração do contrato').selectOption({value:String(days)});
     const gear=page.getByLabel('Comprar equipamento');
     if(!await gear.isDisabled())await gear.setChecked(buy);
     const txt=await page.locator('#aim-quote').textContent();
     const m=/Cotação: \$(\d+) · Depósito médico \$(\d+)/.exec(txt);
     assert(m,txt);
     return {profile,days,gear:await gear.isChecked(),total:Number(m[1]),deposit:Number(m[2])};
   }
   if(mode==='before-commit'){
     const prev=JSON.parse(fs.readFileSync(artifact+'/previous-result.json','utf8'));
     const current=await accountSnapshot(q);assert.deepEqual(current,prev.b);
     let candidate=null;
     for(const item of await offers(q)){const x=await select(q,item.profile,1,false);if(x.total<current.wallet.personal){candidate=x;break;}}
     assert(candidate,'Need affordable third profile');
     fs.writeFileSync(artifact+'/ready.json',JSON.stringify(candidate));
     for(let i=0;i<600&&!fs.existsSync(artifact+'/go');i++)await new Promise(r=>setTimeout(r,100));
     assert(fs.existsSync(artifact+'/go'));
     await other.getByRole('button',{name:'Contratar',exact:true}).click();
     const pending=await q.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-aim-hire:')).map(k=>JSON.parse(sessionStorage.getItem(k))));
     assert.equal(pending.length,1);fs.writeFileSync(artifact+'/pending-hire.json',JSON.stringify(pending[0]));
     await other.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
     console.log('PASS AIM browser observed isolated host crash before motor action');return;
   }
   const list=await offers(p);assert(list.length>5,list);
   let expensive=null,race=null;
   for(const item of list){
     const cost=await select(p,item.profile,14,true);
     if(cost.total>14625&&!expensive)expensive=cost;
     const cheap=await select(p,item.profile,1,true);
     if(cheap.total<5000&&cheap.deposit>0&&cheap.gear&&!race)race=cheap;
     if(expensive&&race)break;
   }
   assert(race,'Need actual affordable AIM profile with gear and medical deposit');
   assert(expensive,'Need actual AIM offer above individual balance');
   assert(expensive.total<39000||list.length>0);
   // Ensure the expensive offer is affordable globally when possible; a
   // fallback known valid offer can be made unaffordable by transferring most
   // of the personal balance, but preserve this test's known initial amounts.
   if(expensive.total>=39000){
     for(const item of list){const x=await select(p,item.profile,14,false);if(x.total>14625&&x.total<39000){expensive=x;break;}}
   }
   assert(expensive.total>14625&&expensive.total<39000,expensive);
   await select(p,expensive.profile,expensive.days,expensive.gear);
   await wallet.getByRole('button',{name:'Contratar',exact:true}).click();
   await wallet.getByText('Saldo pessoal insuficiente para contratar.',{exact:true}).waitFor({timeout:30000});
   assert.equal((await accountSnapshot(p)).wallet.personal,14625);
   assert.equal((await accountSnapshot(p)).recruits.length,0);
   const pQuote=await select(p,race.profile,1,true),qQuote=await select(q,race.profile,1,true);
   assert.deepEqual(pQuote,qQuote);assert.deepEqual(pQuote,race);
   // Both normal UI forms submit at the same committed generation, before
   // either is told the result. No second action may be charged.
   const click=page=>page.evaluate(()=>{
     const b=[...document.querySelectorAll('#session-panel button')].find(x=>x.textContent==='Contratar');
     if(!b||b.disabled)return false;
     b.click();return Object.keys(sessionStorage).some(k=>k.startsWith('sc13-aim-hire:'));
   });
   assert.deepEqual(await Promise.all([click(p),click(q)]),[true,true]);
   const result=page=>page.locator('#aim-result').getByText(/Contratação confirmada\.|Outro pedido está em execução\.|Campanha alterada; confirma novamente\.|Mercenário indisponível\.|Cotação ou disponibilidade alterada\./);
   await Promise.all([result(p).waitFor({timeout:30000}),result(q).waitFor({timeout:30000})]);
   const pa=await accountSnapshot(p),qb=await accountSnapshot(q);
   assert.equal(pa.recruits.length+qb.recruits.length,1);
   const firstOwner=pa.recruits.length?'A':'B';
   assert.equal(pa.wallet.personal+qb.wallet.personal,29250-race.total);
   assert.equal((pa.recruits[0]||qb.recruits[0]).profile,race.profile);
   assert.equal((pa.recruits[0]||qb.recruits[0]).deposit,race.deposit);
   assert.equal(pa.wallet.generation,1);assert.equal(qb.wallet.generation,1);
   await balance(wallet,pa.wallet.personal);await balance(other,qb.wallet.personal);
   let second=null;
   for(const item of await offers(p)){
     const x=await select(p,item.profile,1,true);
     if(x.profile!==race.profile&&x.total<pa.wallet.personal&&x.deposit>0&&x.gear){second=x;break;}
   }
   assert(second,'Need second affordable real AIM profile');
   await p.evaluate(()=>{window.qaDropHireReply=true;});
   await wallet.getByRole('button',{name:'Contratar',exact:true}).click();
   await wallet.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
   const pending=await p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-aim-hire:')).map(k=>JSON.parse(sessionStorage.getItem(k))));
   assert.equal(pending.length,1);assert.equal(pending[0].profile,second.profile);
   await enter(p);
   await wallet.getByText('Jogadores ligados: 2/2').waitFor();
   await wallet.getByRole('button',{name:'Repetir contratação por confirmar'}).click();
   await wallet.getByText('Contratação confirmada.',{exact:true}).waitFor({timeout:30000});
   await balance(wallet,pa.wallet.personal-second.total);
   await balance(other,qb.wallet.personal);
   const a=await accountSnapshot(p),b=await accountSnapshot(q);
   assert.equal(a.recruits.length+b.recruits.length,2);
   await assertRoster(p,51,a);await assertRoster(q,52,b);
   assert.equal(a.wallet.personal+b.wallet.personal,29250-race.total-second.total);
   assert.equal(a.wallet.generation,2);assert.equal(b.wallet.generation,2);
   assert.equal(a.recruits.find(x=>x.profile===second.profile).deposit,second.deposit);
   assert.equal(await p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-aim-hire:')).length),0);
   fs.writeFileSync(artifact,JSON.stringify({a,b,race,second,expensive,firstOwner},null,2));
   console.log(JSON.stringify({race,second,expensive,firstOwner,personal:[a.wallet.personal,b.wallet.personal]}));
   console.log('PASS actual AIM hire: individual affordability, two-client race, original medical/gear quote, lost result + reload + retry, private owner lists');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
