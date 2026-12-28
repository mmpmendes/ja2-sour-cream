const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,mode,artifact]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
   const [owner,alice]=await Promise.all([browser.newContext(),browser.newContext()]);
   await alice.addInitScript(()=>{
     const original=WebSocket.prototype.addEventListener;
     WebSocket.prototype.addEventListener=function(type,callback,...opts){
       if(type!=='message'||typeof callback!=='function')return original.call(this,type,callback,...opts);
       return original.call(this,type,function(e){
         if(window.qaDropCommonReply&&JSON.parse(e.data)?.common?.result==='applied'){
           window.qaDropCommonReply=false;this.close();return;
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
     try{await page.locator('#session-panel').getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});}
     catch(e){console.error('QA session phase:',await page.locator('#session-panel').textContent());throw e;}
     await page.getByLabel('Treinador e sector').waitFor();
   }
   if(mode==='after-crash'){
     const saved=JSON.parse(fs.readFileSync(artifact+'/pending-vote.json','utf8'));
     await q.goto(base+'/coop');
     await q.evaluate(async([id,request])=>{
       const account=(await (await fetch('/api/auth/session')).json()).id;
       sessionStorage.setItem('sc13-common-militia:'+account+':'+id,JSON.stringify(request));
     },[cid,saved]);
   }
   await Promise.all([enter(p),enter(q)]);
   const wallet=p.locator('#session-panel'),other=q.locator('#session-panel');
   async function balance(panel,personal,treasury){
     await panel.getByText('Saldo pessoal: $'+personal+' · Tesouraria: $'+treasury,{exact:true}).waitFor({timeout:30000});
   }
   async function read(page){
     return page.evaluate(async(id)=>{
       const account=(await (await fetch('/api/auth/session')).json()).id;
       const headers={'X-SourCream-Account':account,'X-SourCream-Sync':'1'};
       const w=await fetch('/api/coop/campaigns/'+id+'/economy',{headers});
       const pr=await fetch('/api/coop/campaigns/'+id+'/common-proposals',{headers});
       if(!w.ok||!pr.ok)throw Error('Wallet or proposal unavailable');
       return {wallet:await w.json(),proposals:(await pr.json()).proposals};
     },cid);
   }
   await wallet.getByText('Jogadores ligados: 2/2').waitFor();
   await other.getByText('Jogadores ligados: 2/2').waitFor();
   if(mode==='restart'){
     await balance(wallet,14625,9000);await balance(other,14625,9000);
     await wallet.getByText('B13 · $750 · 2/2 aprovações · Paga',{exact:true}).waitFor();
     assert.equal(await p.getByLabel('Treinador e sector').locator('option').count(),0);
     const a=await read(p),b=await read(q);
     assert.equal(a.wallet.generation,4);assert.deepEqual(a.wallet,b.wallet);
     assert.deepEqual(a.proposals.map(x=>x.status),['applied','rejected']);
     console.log('PASS common expense restored after native host restart, no duplicate training offer');
     return;
   }
   if(mode==='after-crash'){
     await balance(wallet,14625,9750);await balance(other,14625,9750);
     await other.getByRole('button',{name:'Repetir votação por confirmar'}).click();
     await other.getByText('Despesa anterior não aplicada.',{exact:true}).waitFor({timeout:30000});
     const a=await read(p);assert.equal(a.wallet.generation,1);assert.equal(a.proposals[0].status,'abandoned');
     console.log('PASS abandoned unanimous-vote intent: retry does not execute expense after crash');
     return;
   }
   const personal=mode==='insufficient'?19500:14625,treasury=mode==='insufficient'?0:9750;
   await balance(wallet,personal,treasury);await balance(other,personal,treasury);
   const getOwn=page=>page.getByLabel('Treinador e sector').locator('option').evaluateAll(xs=>xs.map(x=>x.value));
   await p.getByLabel('Treinador e sector').locator('option').first().waitFor({state:'attached'});
   await q.getByLabel('Treinador e sector').locator('option').first().waitFor({state:'attached'});
   assert.deepEqual(await getOwn(p),['51:13:2']);assert.deepEqual(await getOwn(q),['52:13:2']);
   async function propose(){
     await p.getByLabel('Treinador e sector').selectOption({value:'51:13:2'});
     await wallet.getByRole('button',{name:'Propor e aprovar treino de milícia'}).click();
     await wallet.getByText('Proposta registada e voto favorável.',{exact:true}).waitFor();
     await other.getByText('B13 · $750 · 1/2 aprovações · Pendente',{exact:true}).waitFor();
   }
   await propose();
   const first=await read(p),firstB=await read(q);
   assert.equal(first.wallet.generation,1);assert.equal(first.wallet.treasury,treasury);
   assert.equal(first.proposals[0].votes.find(v=>v.isYou).approve,true);
   assert.equal(firstB.proposals[0].votes.find(v=>v.isYou).approve,null);
   assert(await wallet.getByRole('button',{name:'Aprovar despesa comum'}).isDisabled());
   if(mode==='before-crash'){
     fs.writeFileSync(artifact+'/ready.json',JSON.stringify(first.proposals[0]));
     for(let i=0;i<600&&!fs.existsSync(artifact+'/go');i++)await new Promise(r=>setTimeout(r,100));
     assert(fs.existsSync(artifact+'/go'));
     await other.getByRole('button',{name:'Aprovar despesa comum'}).click();
     const saved=await q.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-common-militia:')).map(k=>JSON.parse(sessionStorage.getItem(k))));
     assert.equal(saved.length,1);fs.writeFileSync(artifact+'/pending-vote.json',JSON.stringify(saved[0]));
     await other.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
     console.log('PASS second affirmative vote interrupted by isolated host failure before original action');return;
   }
   if(mode==='insufficient'){
     await other.getByRole('button',{name:'Aprovar despesa comum'}).click();
     await other.getByText('Tesouraria insuficiente; sem pagamento.',{exact:true}).waitFor();
     const a=await read(p),b=await read(q);
     assert.equal(a.wallet.generation,2);assert.equal(a.wallet.treasury,0);assert.equal(a.wallet.personal,19500);assert.equal(b.wallet.personal,19500);
     assert.equal(a.proposals[0].status,'insufficient');
     console.log('PASS unanimous vote cannot spend personal funds when treasury is insufficient');return;
   }
   await other.getByRole('button',{name:'Recusar despesa comum'}).click();
   await other.getByText('Proposta recusada sem pagamento.',{exact:true}).waitFor();
   await wallet.getByText('B13 · $750 · 1/2 aprovações · Recusada',{exact:true}).waitFor();
   assert.equal((await read(p)).wallet.treasury,9750);
   await propose();
   assert.equal((await read(p)).wallet.generation,3);
   await q.evaluate(()=>{window.qaDropCommonReply=true;});
   await other.getByRole('button',{name:'Aprovar despesa comum'}).click();
   await other.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
   const saved=await q.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-common-militia:')).map(k=>JSON.parse(sessionStorage.getItem(k))));
   assert.equal(saved.length,1);assert.equal(saved[0].action,'vote');
   await balance(wallet,14625,9000);
   await enter(q);
   await other.getByText('Jogadores ligados: 2/2').waitFor();
   await other.getByRole('button',{name:'Repetir votação por confirmar'}).click();
   await other.getByText('Despesa comum aprovada e paga.',{exact:true}).waitFor();
   await balance(other,14625,9000);await balance(wallet,14625,9000);
   const a=await read(p),b=await read(q);assert.deepEqual(a.wallet,b.wallet);assert.equal(a.wallet.generation,4);
   assert.deepEqual(a.proposals.map(x=>x.status),['applied','rejected']);
   assert(a.proposals[0].votes.every(v=>v.approve===true));assert.equal(await p.getByLabel('Treinador e sector').locator('option').count(),0);
   assert.equal(await q.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-common-militia:')).length),0);
   console.log('PASS two Chrome common vote: author yes without payment, refusal free, unanimity triggers real expense, lost reply + reload + retry');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
