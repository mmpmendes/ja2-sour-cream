const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const [base,password,mode]=process.argv.slice(2);
 const native=mode==="native"||mode==="session";
 const session=mode==="session";
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
   const [owner,alice]=await Promise.all([browser.newContext(),browser.newContext()]);
   async function login(ctx,username){
     const result=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});
     assert.equal(result.status(),200);
   }
   await login(owner,'owner');await login(alice,'Alice');
   const p=await owner.newPage(),q=await alice.newPage();
   await p.goto(base);await p.getByRole('link',{name:'Singleplayer',exact:true}).waitFor();
   await p.getByRole('button',{name:'Play',exact:true}).waitFor();
   await p.getByRole('link',{name:'Multiplayer',exact:true}).click();
   await q.goto(base+'/coop');
   await p.getByText('Sessão: owner').waitFor();
   await q.getByText('Sessão: Alice').waitFor();
   await p.getByLabel('Nome da campanha').fill('Browser QA');
   const economy=native&&process.env.SOURCREAM_COOP_M2_INITIAL_ECONOMY==="1";
   if(economy){
     await p.getByLabel('Tesouraria comum (%)').waitFor();
     await p.getByLabel('Tesouraria comum (%)').fill('40');
   }

   await p.getByRole('button',{name:'Criar campanha'}).click();
   const a=p.locator('article').filter({has:p.getByRole('heading',{name:'Browser QA'})});
   await a.getByLabel('Nome de utilizador').fill('Alice');
   await a.getByRole('button',{name:'Convidar',exact:true}).click();
   await a.getByText('Alice · Convidado').waitFor();
   await q.getByRole('button',{name:'Atualizar campanhas'}).click();
   const b=q.locator('article').filter({has:q.getByRole('heading',{name:'Browser QA'})});
   if(economy)await b.getByText('Economia: 40% comum / 60% individual').waitFor();
   await b.getByRole('button',{name:'Aceitar convite'}).click();
   await b.getByRole('button',{name:'Estou pronto'}).click();
   await b.getByText('Alice (tu) · Pronto').waitFor();
   await a.getByRole('button',{name:'Estou pronto'}).click();
   await a.getByRole('button',{name:'Confirmar grupo fixo'}).click();
   const lockedText=native?'Grupo fixo confirmado. Preparação dos IMP.':'Grupo fixo confirmado. Aguarda integração do motor.';
   await a.getByText(lockedText).waitFor();
   await q.reload();await b.getByText(lockedText).waitFor();
   if(native){
     await a.getByRole('button',{name:'Criar IMP'}).click();
     const e=p.locator('#imp-editor');await e.getByRole('heading',{name:'I.M.P. / Perfil pessoal'}).waitFor({timeout:90000});
     await e.getByLabel('Nome completo').fill('Álvaro QA');await e.getByLabel('Alcunha').fill('Álvaro');
     await e.getByLabel('Agilidade',{exact:true}).fill('75');
     await e.getByLabel('Retrato',{exact:true}).selectOption({value:'2'});
     assert.equal(await e.getByLabel('Retrato',{exact:true}).inputValue(),'2');
     await p.waitForFunction(()=>document.querySelector('#imp-editor img').naturalWidth>0);
     await e.getByLabel('Voz',{exact:true}).selectOption({value:'1'});
     await e.getByRole('button',{name:'Carregar amostra de voz'}).click();
     const media=e.locator('audio');await media.waitFor();
     // Decode metadata only: no sound playback in automated QA.
     await media.evaluate(a=>{a.preload='metadata';a.load();});
     await p.waitForFunction(()=>Number.isFinite(document.querySelector('#imp-editor audio').duration)&&document.querySelector('#imp-editor audio').duration>0);
     for(const question of await e.locator('.question').all())await question.locator('input').first().check();
     await e.getByRole('button',{name:'Confirmar IMP'}).click();
     await a.getByText('IMP prontos: 1/2').waitFor();
     await q.getByRole('button',{name:'Atualizar campanhas'}).click();
     await b.getByRole('button',{name:'Criar IMP'}).click();
     const f=q.locator('#imp-editor');await f.getByRole('heading',{name:'I.M.P. / Perfil pessoal'}).waitFor();
     assert.equal(await f.getByLabel('Nome completo').inputValue(),'');
     await f.getByLabel('Nome completo').fill('Brávo QA');await f.getByLabel('Alcunha').fill('Brávo');
     await f.getByLabel('Género').selectOption({value:'0'});
     await f.getByLabel('Agilidade',{exact:true}).fill('65');
     await q.setViewportSize({width:390,height:844});
     assert(await q.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
     for(const question of await f.locator('.question').all())await question.locator('input').first().check();
     await f.getByRole('button',{name:'Confirmar IMP'}).click();
     await b.getByText('IMP prontos: 2/2').waitFor();
     assert.equal(await b.getByRole('button',{name:'Iniciar campanha'}).count(),0);
     await p.reload();await a.getByRole('button',{name:'Rever IMP'}).click();
     await e.getByLabel('Nome completo').waitFor();
     assert.equal(await e.getByLabel('Nome completo').inputValue(),'Álvaro QA');
     assert.equal(await e.getByLabel('Retrato',{exact:true}).inputValue(),'2');
     assert.equal(await e.locator('.question input:checked').count(),16);
     await e.getByRole('button',{name:'Fechar',exact:true}).click();
     await a.getByRole('button',{name:'Iniciar campanha'}).click();
     await a.getByText(/Checkpoint privado criado/).waitFor({timeout:90000});
     await q.reload();await b.getByText(/Checkpoint privado criado/).waitFor();
     const ap=await a.getByText(/Checkpoint privado criado/).textContent(),bp=await b.getByText(/Checkpoint privado criado/).textContent();
     assert.notEqual(ap,bp);
     if(economy){
       const initial='Orçamento inicial após IMP: $12600 pessoal · $16800 tesouraria (não é o saldo atual)';
       await a.getByText(initial).waitFor();
       await b.getByText(initial).waitFor();
       console.log('PASS Chrome M2: configurable 40/60, both initial balances after original IMP bootstrap');
     }

     console.log('PASS Chrome native: both independent IMP forms, original portraits and decoded speech metadata, PT names, restored drafts, mobile, owner checkpoint');
     if(session){
       await a.getByRole('button',{name:'Entrar na sessão'}).click();
       const sp=p.locator('#session-panel');
       await sp.getByText('Jogadores ligados: 1/2').waitFor();
       await sp.getByRole('button',{name:'Pedir avanço do relógio'}).click();
       await sp.getByText('Aguardando todos os jogadores e a velocidade escolhida.').waitFor();
       await b.getByRole('button',{name:'Entrar na sessão'}).click();
       const sq=q.locator('#session-panel');
       await sq.getByText('Jogadores ligados: 2/2').waitFor();
       await sp.getByText('Jogadores ligados: 2/2').waitFor();
       await sq.getByRole('button',{name:'Pedir avanço do relógio'}).click();
       await sp.getByText('Todos os jogadores autorizaram o avanço.').waitFor();
       await sp.getByText(/Motor a aguardar evento original|Motor em execução/).waitFor({timeout:90000});
       await sp.getByText(/Agilidade 75/).waitFor();await sq.getByText(/Agilidade 65/).waitFor();
       assert.notEqual(await sp.locator('#session-own-profile').textContent(),await sq.locator('#session-own-profile').textContent());
       assert.equal(await sp.getByText(/Agilidade 65/).count(),0);assert.equal(await sq.getByText(/Agilidade 75/).count(),0);
       const dup=await alice.newPage();await dup.goto(base+'/coop');
       await dup.locator('article').filter({has:dup.getByRole('heading',{name:'Browser QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();
       await dup.getByText(/Ligação interrompida/).waitFor();
       assert.equal(await sp.getByText('Jogadores ligados: 2/2').count(),1);
       await dup.close();
       // Real WebSocket close: close the independent page, not merely offline emulation.
       await q.close();
       await sp.getByText('Jogadores ligados: 1/2').waitFor();
       await sp.getByText('Aguardando todos os jogadores e a velocidade escolhida.').waitFor();
       await sp.getByText(/Pausa confirmada/).waitFor();
       const frozen=await sp.locator('#session-world').textContent();
       await p.waitForTimeout(2200);
       assert.equal(await sp.locator('#session-world').textContent(),frozen);
       const q2=await alice.newPage();
       await q2.addInitScript(()=>{
         const send=WebSocket.prototype.send;
         WebSocket.prototype.send=function(data){
           if(window.__qaMuteHeartbeat&&typeof data==='string'&&JSON.parse(data).op==='heartbeat')return;
           return send.call(this,data);
         };
       });
       await q2.goto(base+'/coop');
       const b2=q2.locator('article').filter({has:q2.getByRole('heading',{name:'Browser QA'})});
       await b2.getByRole('button',{name:'Entrar na sessão'}).click();
       await sp.getByText('Jogadores ligados: 2/2').waitFor();
       await sp.getByText('Todos os jogadores autorizaram o avanço.').waitFor();
       // Keep transport open but suppress application heartbeats.
       await q2.evaluate(()=>window.__qaMuteHeartbeat=true);
       await sp.getByText('Jogadores ligados: 1/2').waitFor({timeout:10000});
       await sp.getByText(/Pausa confirmada/).waitFor();
       const muted=await sp.locator('#session-world').textContent();
       await p.waitForTimeout(1000);assert.equal(await sp.locator('#session-world').textContent(),muted);
       await q2.close();
       const q3=await alice.newPage();await q3.goto(base+'/coop');
       await q3.locator('article').filter({has:q3.getByRole('heading',{name:'Browser QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();
       await sp.getByText('Jogadores ligados: 2/2').waitFor();
       const sessionInfo=await alice.request.get(base+'/api/auth/session');
       const aid=(await sessionInfo.json()).id;
       const revoked=await alice.request.post(base+'/api/auth/revoke-all',{headers:{Origin:base,'X-SourCream-Sync':'1','X-SourCream-Account':aid}});
       assert.equal(revoked.status(),204);
       await sp.getByText('Jogadores ligados: 1/2').waitFor();
       await sp.getByText(/Pausa confirmada/).waitFor();
       await q3.close();
       await sp.getByRole('button',{name:'Sair da sessão'}).click();
       console.log('PASS Chrome session: one authority, two independent private IMPs, duplicate tab rejected, actual socket loss, frozen world, same account reconnect, missing heartbeat and revocation fail-closed');
       return;
     }
   }
   await q.setViewportSize({width:390,height:844});
   assert(await q.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await q.getByRole('link',{name:'← Singleplayer / Um jogador'}).click();
   await q.getByRole('link',{name:'Multiplayer',exact:true}).waitFor();
   console.log('PASS Chrome: two independent accounts, create/invite/accept/ready/lock/reload, mobile layout and singleplayer return');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
