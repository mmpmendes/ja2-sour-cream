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
     p.on('websocket',ws=>ws.on('framereceived',({payload})=>{try{const d=JSON.parse(payload);if('world' in d)p.qaState=d;}catch{}}));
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

   const first='QA mensagem <img src=x onerror=alert(1)> literal';
   const second='QA confirmação perdida e repetida';
   const third='QA do lobby enquanto o outro jogador está ausente';
   const originalA=structuredClone(a.qaState),originalB=structuredClone(b.qaState);
   const open=async p=>{await p.locator('#replica-comms').click();await p.getByText('Canal ativo',{exact:true}).waitFor({timeout:15000});};
   const send=async(p,text)=>{await p.locator('#chat-input').fill(text);await p.locator('#chat-send').click();};
   const see=async(p,text)=>p.locator('#chat-log').getByText(text,{exact:true}).waitFor({timeout:15000});
   await open(a);await open(b);
   if(process.env.SOURCREAM_COOP_M2_CHAT_RESTART==='1'){
      for(const p of [a,b])for(const msg of [first,second,third])await see(p,msg);
      assert.equal(await a.locator('#chat-log li').count(),3);assert.equal(await b.locator('#chat-log li').count(),3);
      assert.equal((await state(a)).generation,0);assert.equal((await state(b)).generation,0);
      console.log('PASS three original campaign text messages persisted independently across restart');return;
   }
   assert.equal(await a.locator('#chat-log li').count(),0);
   await send(a,first);await see(b,first);assert.equal(await b.locator('#chat-log img').count(),0);
   assert.match(await b.locator('#chat-log li').first().textContent(),/owner/);
   let lost=false;
   await b.route('**/communications',async route=>{
     if(route.request().method()==='POST'&&!lost){
       lost=true;const res=await route.fetch();assert.equal(res.status(),200);await route.abort('failed');
     }else await route.continue();
   });
   await send(b,second);await b.getByText('Envio por confirmar. Podes repetir sem duplicar.',{exact:true}).waitFor({timeout:15000});await see(a,second);
   await b.locator('#chat-send').click();await b.waitForFunction(()=>document.querySelector('#chat-send').textContent==='Enviar');
   await see(b,second);assert.equal(await a.locator('#chat-log').getByText(second,{exact:true}).count(),1);
   assert.equal(await b.locator('#chat-log').getByText(second,{exact:true}).count(),1);
   await a.locator('.chat-close').click();await b.locator('.chat-close').click();
   const afterA=await state(a),afterB=await state(b);
   assert.deepEqual(afterA.camera,aa.camera);assert.deepEqual(afterB.camera,bb.camera);
   assert.deepEqual(afterA.state,aa.state);assert.deepEqual(afterB.state,bb.state);
   assert.equal(a.qaState.world,originalA.world);assert.equal(b.qaState.world,originalB.world);
   assert.equal(a.qaState.generation,originalA.generation);assert.equal(b.qaState.generation,originalB.generation);
   await b.close();await a.getByText(/Ligados: 1\/2/).waitFor({timeout:20000});
   const lobby=await a.context().newPage();await lobby.goto(base+'/coop');
   await lobby.getByRole('button',{name:'Comunicações',exact:true}).click();
   await see(lobby,first);await see(lobby,second);
   await send(lobby,third);await see(lobby,third);
   assert.equal(a.qaState.world,originalA.world);assert.equal(a.qaState.generation,0);
   assert.deepEqual(diagnostics,[]);
   console.log('PASS two tactical clients & lobby text communication; escaped markup, lost reply deduplicated and absent player does not prevent chat; no clock/camera/state change');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
