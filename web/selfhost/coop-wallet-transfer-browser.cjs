const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const [base,password,cid,mode]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
   const [owner,alice]=await Promise.all([browser.newContext(),browser.newContext()]);
   await owner.addInitScript(()=>{
     const original=WebSocket.prototype.addEventListener;
     WebSocket.prototype.addEventListener=function(type,callback,...opts){
       if(type!=='message'||typeof callback!=='function')return original.call(this,type,callback,...opts);
       return original.call(this,type,function(e){
         if(window.qaDropWalletReply&&JSON.parse(e.data)?.transfer?.result==='applied'){
           window.qaDropWalletReply=false;this.close();return;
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
   }
   await Promise.all([enter(p),enter(q)]);
   const wallet=p.locator('#session-panel'),other=q.locator('#session-panel');
   async function balance(panel,personal,treasury){
     await panel.getByText('Saldo pessoal: $'+personal+' · Tesouraria: $'+treasury,{exact:true}).waitFor({timeout:30000});
   }
   async function send(panel,slot,amount){
     await panel.getByLabel('Destino da transferência').selectOption({value:String(slot)});
     await panel.getByLabel('Montante da transferência').fill(String(amount));
     await panel.getByRole('button',{name:'Transferir',exact:true}).click();
   }
   await wallet.getByText('Jogadores ligados: 2/2').waitFor();
   await other.getByText('Jogadores ligados: 2/2').waitFor();
   if(mode==='restart'){
     await balance(wallet,13615,10260);await balance(other,15125,10260);
     console.log('PASS M2 transfer restart: both independent session wallets and unchanged native aggregate');
     return;
   }
   await balance(wallet,14625,9750);await balance(other,14625,9750);
   await send(wallet,2,1000);await wallet.getByText('Transferência confirmada.',{exact:true}).waitFor();
   await balance(wallet,13625,9750);await balance(other,15625,9750);
   await send(other,0,500);await other.getByText('Transferência confirmada.',{exact:true}).waitFor();
   await balance(wallet,13625,10250);await balance(other,15125,10250);
   await send(wallet,0,13626);await wallet.getByText('Saldo pessoal insuficiente.',{exact:true}).waitFor();
   await balance(wallet,13625,10250);
   await p.evaluate(()=>{window.qaDropWalletReply=true;});
   await send(wallet,0,10);
   await wallet.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor();
   const pending=await p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-wallet-transfer:')).map(k=>JSON.parse(sessionStorage.getItem(k))));
   assert.equal(pending.length,1);assert.equal(pending[0].amount,10);
   await balance(other,15125,10260);
   // Lose the browser page, not just the connection, then explicit retry.
   await enter(p);
   await wallet.getByText('Jogadores ligados: 2/2').waitFor();
   await wallet.getByRole('button',{name:'Repetir pedido por confirmar'}).click();
   await wallet.getByText('Transferência confirmada.',{exact:true}).waitFor();
   await balance(wallet,13615,10260);await balance(other,15125,10260);
   assert.equal(await p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-wallet-transfer:')).length),0);
   console.log('PASS M2 real Chrome UI: player transfer, treasury contribution, insufficient balance, actual lost reply + full reload + idempotent retry');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
