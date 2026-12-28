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
   const fs=require('node:fs');
   const aa=await state(a),bb=await state(b);assert(aa.npcEnabled&&bb.npcEnabled);
   const letter=s=>s.state?.privates?.find(x=>x.profile===51)?.inventory.find(x=>x.item===227);
   if(process.env.SOURCREAM_COOP_M2_NPC_RESTART==='1'){
     const saved=JSON.parse(fs.readFileSync(artifacts+'/npc-final.json','utf8'));assert.equal(aa.generation,saved.generation);assert.equal(bb.generation,saved.generation);assert.equal(aa.world,saved.world);assert.equal(Boolean(letter(aa)),saved.letterRetained);assert.equal(aa.npcView,null);assert.equal(bb.npcView,null);console.log('PASS original NPC checkpoint and item after restart');return;
   }
   assert(letter(aa));fs.writeFileSync(artifacts+'/npc-ready','ready');
   await a.waitForFunction(()=>window.coopReplica.get().generation>=1&&window.coopReplica.get().state?.actors.some(x=>x.owner===0&&x.team===4),{},{timeout:40000});
   const deadline=Date.now()+15000;while(!fs.existsSync(artifacts+'/npc-fixture')&&Date.now()<deadline)await new Promise(r=>setTimeout(r,100));
   const [profile,npc,id,grid,pocket]=fs.readFileSync(artifacts+'/npc-fixture','utf8').trim().split(' ').map(Number);assert.equal(profile,51);assert.equal(npc,101);
   await a.locator('#replica-actor').selectOption('51');await a.locator('#replica-npc').selectOption(String(id));
   const before=await state(a);assert(before.state.actors.some(x=>x.id===id));assert.equal(letter(before).slot,pocket);
   const bs=await state(b);await b.evaluate(({id,grid,generation})=>window.coopReplica.queueCommand('npc-letter',{actor:51,contactId:id,grid,pocket:15,turnGeneration:generation}),{id,grid:before.state.actors.find(x=>x.id===id).grid,generation:bs.generation});
   await b.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:15000});assert.equal((await state(b)).lastCommand.result,'forbidden');
   await a.locator('#replica-npc-letter').click();
   let sawDialogue=false,lastRevision=-1;
   const max=Date.now()+150000;
   while(Date.now()<max){
      const x=await state(a),y=await state(b);assert.equal(y.npcView,null,'foreign dialog leak');
      if(x.lastCommand){console.log('original NPC reply',JSON.stringify(x.lastCommand));break;}
      if(x.npcView?.active){sawDialogue=true;if(x.npcView.revision!==lastRevision){
         const action=x.npcView.talking?'8':x.npcView.ready?'7':null;
         if(action!==null){const btn=a.locator(`[data-npc-choice="${action}"]`);if(await btn.isEnabled()){lastRevision=x.npcView.revision;await btn.click();}}
      }}
      await new Promise(r=>setTimeout(r,250));
   }
   const final=await state(a);assert(final.lastCommand,JSON.stringify(final));assert.equal(final.lastCommand.result,'applied');assert(sawDialogue,'original dialogue was not observed');
   await a.waitForFunction(g=>window.coopReplica.get().generation===g&&window.coopReplica.get().state,final.lastCommand.generation,{timeout:15000});
   const after=await state(a);assert.equal(after.world,before.world);assert.equal(after.generation,before.generation+1);assert(!letter(after),'original letter was not accepted');
   fs.writeFileSync(artifacts+'/npc-final.json',JSON.stringify({generation:after.generation,world:after.world,letterRetained:Boolean(letter(after))}));console.log('PASS actual original letter delivery, private dialogue and checkpoint');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
