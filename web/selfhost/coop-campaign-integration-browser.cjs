const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const contexts=[];for(const username of ['owner','Alice']){const ctx=await browser.newContext({viewport:{width:1080,height:840}});contexts.push(ctx);await ctx.addInitScript(()=>{const add=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,callback,...opts){if(type!=='message'||typeof callback!=='function')return add.call(this,type,callback,...opts);return add.call(this,type,function(e){const d=JSON.parse(e.data);window.qaState=d;if(d.roster)window.qaRoster=d.roster;if(d.inventory)window.qaInventory=d.inventory;if(d.projection?.kind==='snapshot')window.qaProjection=d.projection;if(d.projection?.kind==='clear')window.qaProjection=null;return callback.call(this,e);},...opts);};});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);}
  const [owner,alice]=contexts,p=await owner.newPage();let q=await alice.newPage();
  await p.goto(base);await p.getByRole('link',{name:'Singleplayer',exact:true}).waitFor();await p.getByRole('link',{name:'Multiplayer',exact:true}).click();await q.goto(base+'/coop');
  await p.getByLabel('Nome da campanha').fill('Integrated campaign QA');await p.getByRole('button',{name:'Criar campanha'}).click();
  const card=x=>x.locator('article').filter({has:x.getByRole('heading',{name:'Integrated campaign QA'})}),a=card(p),b=card(q);
  await a.getByLabel('Nome de utilizador').fill('Alice');await a.getByRole('button',{name:'Convidar',exact:true}).click();await a.getByText('Alice · Convidado').waitFor();await q.getByRole('button',{name:'Atualizar campanhas'}).click();await b.getByRole('button',{name:'Aceitar convite'}).click();await b.getByRole('button',{name:'Estou pronto'}).click();await a.getByRole('button',{name:'Estou pronto'}).click();await a.getByRole('button',{name:'Confirmar grupo fixo'}).click();await q.reload();await b.getByText('Grupo fixo confirmado. Preparação dos IMP.').waitFor();
  for(const [page,c,nick,gender,agi] of [[p,a,'Alpha','1','65'],[q,b,'Bravo','0','65']]){
   await page.getByRole('button',{name:'Atualizar campanhas'}).click();await c.getByRole('button',{name:'Criar IMP'}).click();const e=page.locator('#imp-editor');await e.getByRole('heading',{name:'I.M.P. / Perfil pessoal'}).waitFor({timeout:90000});await e.getByLabel('Nome completo').fill(nick+' QA');await e.getByLabel('Alcunha').fill(nick);await e.getByLabel('Género').selectOption({value:gender});if(process.env.SOURCREAM_COOP_INTEGRATED_OPTIMIZED_IMPS==='1'){
     // The actual original IMP form; no profile edits. Both maximum agility,
     // wisdom, marksmanship; distinct quiz-only expert traits.
     const first=nick==='Alpha',bothStealth=process.env.SOURCREAM_COOP_INTEGRATED_BOTH_STEALTH==='1';
     const stats=first?(bothStealth?[85,85,85,70,85,35,85,0,0,0]:[75,85,80,50,85,70,85,0,0,0]):[70,85,80,45,85,35,85,65,0,0];
     const answers=first||bothStealth?[5,1,2,1,1,3,3,1,1,0,0,2,1,1,3,0]:[5,3,3,1,1,1,2,2,1,0,0,2,1,1,3,0];
     for(let i=0;i<stats.length;i++)await e.locator(`[name="stat-${i}"]`).fill(String(stats[i]));
     const questions=await e.locator('.question').all();assert.equal(questions.length,answers.length);
     for(const [i,question] of questions.entries())await question.locator('input').nth(answers[i]).check();
     assert.match(await e.locator('.budget').textContent(),/Pontos disponíveis: 0 \/ 590/);
    }else{await e.getByLabel('Agilidade',{exact:true}).fill(agi);for(const question of await e.locator('.question').all())await question.locator('input').first().check();}await e.getByRole('button',{name:'Confirmar IMP'}).click();
  }
  await p.getByRole('button',{name:'Atualizar campanhas'}).click();await a.getByRole('button',{name:'Iniciar campanha'}).click();await a.getByText(/Checkpoint privado criado/).waitFor({timeout:90000});await q.reload();await b.getByText(/Checkpoint privado criado/).waitFor();
  const href=await a.getByRole('link',{name:'Vista tática local (prova)'}).getAttribute('href');const cid=href.split('/').at(-1);fs.writeFileSync(artifact+'/integrated-campaign.json',JSON.stringify({cid,initial:'normal launcher, lobby, fixed group and IMP questionnaire'}));
  for(const page of [p,q])await card(page).getByRole('button',{name:'Entrar na sessão'}).click();for(const page of [p,q])await page.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor({timeout:90000});
  const get=page=>page.evaluate(()=>({state:window.qaState,roster:window.qaRoster,inventory:window.qaInventory,projection:window.qaProjection}));
  if(process.env.SOURCREAM_COOP_INTEGRATED_OPEN_SAVE==='1'){
   await p.waitForFunction(()=>window.qaState?.manualReady&&window.qaState?.manualVotersPresent&&window.qaState.generation===0,{},{timeout:90000});
   const original=(await get(p)).state;
   await p.locator('#manual-name').fill('Início da campanha');await p.locator('#manual-save').click();
   await p.locator('#manual-result').getByText('Campanha guardada.',{exact:true}).waitFor({timeout:30000});
   assert.equal((await get(p)).state.generation,0);
   fs.writeFileSync(artifact+'/integrated-open-save.json',JSON.stringify({world:original.world,epoch:original.epoch,generation:0}));
   console.log('PASS manual save at original bootstrap generation zero');
  }
  if(process.env.SOURCREAM_COOP_INTEGRATED_PREARRIVAL_ONLY==='1'){
   const states=await Promise.all([p,q].map(get));assert(states.every(s=>s.state.generation===0&&s.state.world===90000&&s.state.manualReady&&s.roster?.length===1));
   if(process.env.SOURCREAM_COOP_M2_VEHICLE_RESERVATION==="1")assert(states.every(s=>s.state.vehicleReservationEnabled&&s.state.vehicles?.offers?.length===0));
   fs.writeFileSync(artifact+'/integrated-final.json',JSON.stringify({cid,states,prearrival:true}));
   console.log('PASS normal optimized original campaign paused before helicopter departure');return;
  }
  for(const page of [p,q])await page.getByLabel('Velocidade estratégica').selectOption('4');
  const deadline=Date.now()+180000;let lastLog=0,openingDisconnect=false;
  while(Date.now()<deadline){const states=await Promise.all([p,q].map(get));fs.writeFileSync(artifact+'/integrated-last.json',JSON.stringify(states));if(states.some(x=>x.state?.phase==='failed'))throw Error('Integrated original engine halted');
   if(process.env.SOURCREAM_COOP_INTEGRATED_DISCONNECT_CASE==='1'&&!openingDisconnect&&states[0].state?.encounter?.stage==='tactical'&&states[0].state.generation===0){
    const before=states[0].state;await q.close();await p.getByText('Jogadores ligados: 1/2',{exact:true}).waitFor();await new Promise(r=>setTimeout(r,2000));const after=(await get(p)).state;assert.equal(after.world,before.world);assert.equal(after.generation,before.generation);assert.equal(after.permit,false);q=await alice.newPage();await q.goto(base+'/coop');await card(q).getByRole('button',{name:'Entrar na sessão'}).click();await p.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();openingDisconnect=true;console.log('PASS original opening paused during real peer disconnect and resumed after return');continue;
   }
   if(states.every(x=>x.state?.generation>=1&&x.roster?.some(r=>r.kind==='imp'&&r.group>0&&r.assignment<20&&r.state==='active'))){for(const page of [p,q])await page.getByLabel('Velocidade estratégica').selectOption('0');break;}if(Date.now()-lastLog>10000){console.log('Integrated actual campaign',states.map(x=>({phase:x.state?.phase,world:x.state?.world,roster:x.roster?.map(r=>[r.profile,r.group,r.assignment])})));lastLog=Date.now();}await new Promise(r=>setTimeout(r,300));}
  for(const page of [p,q])await page.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});const states=await Promise.all([p,q].map(get));assert(states.every((x,i)=>x.roster?.some(r=>r.profile===51+i&&r.kind==='imp'&&r.group>0&&r.assignment<20&&r.state==='active')));assert.notEqual(states[0].roster[0].group,states[1].roster[0].group);
  assert(states.every(x=>x.state.generation>=1&&x.state.clockEnabled&&x.state.commandEnabled&&x.state.combatActionsEnabled&&x.state.npcStoryEnabled&&x.state.recruitEnabled&&x.state.communicationsEnabled));
  if(process.env.SOURCREAM_COOP_INTEGRATED_DISCONNECT_CASE==='1')assert(openingDisconnect,'opening disconnect condition not exercised');
  const letters=states.flatMap(x=>x.inventory??[]).filter(i=>i.item===227).reduce((n,i)=>n+i.count,0);assert.equal(letters,1);
  fs.writeFileSync(artifact+'/integrated-final.json',JSON.stringify({cid,states,letters,openingDisconnect}));console.log('PASS integrated normal UI original campaign bootstrap through actual arrival, all features enabled, one letter and two independent IMPs');
  if(process.env.SOURCREAM_COOP_INTEGRATED_TACTICAL_CASE==='1'){
   const tactical=[p,q];
   for(const page of tactical)await page.goto(base+'/coop/replica/'+cid);
   await Promise.all(tactical.map(async page=>{await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});}));
   const view=page=>page.evaluate(()=>window.coopReplica.get());
   for(const page of tactical){const s=await view(page);assert(s.lastDraw,s.error||JSON.stringify(s));await page.getByText(/Ligados: 2\/2/).waitFor();}
   for(const page of tactical){const s=await view(page);assert(s.hostile&&!s.round);assert.deepEqual(s.localSector,[9,1,0]);assert.equal(await page.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);}
   const initial=await Promise.all(tactical.map(view));const world=initial[0].world;let equips=0,walks=0;
   async function result(page){await page.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:120000});const s=await view(page);assert.equal(s.world,world);return s;}
   for(const [i,page] of tactical.entries()){
    const before=await view(page);const my=before.state.privates.find(t=>t.profile===51+i),pocket=my.inventory.find(t=>t.slot===6);assert(pocket&&pocket.count===1);const hand=my.inventory.find(t=>t.slot===5);assert(hand&&hand.item!==pocket.item);
    // Forged other-owner request must not execute. Then the original own
    // equipment UI swaps the two existing visible inventory objects.
    if(i===0){await page.evaluate(()=>window.coopReplica.queueCommand('battle-equip',{actor:52,pocket:6,turnGeneration:window.coopReplica.get().generation}));const rejected=await result(page);assert.equal(rejected.lastCommand.result,'forbidden');}
    await page.locator('#replica-equip').selectOption('6');const lost=i===0&&process.env.SOURCREAM_COOP_INTEGRATED_EQUIP_REPLAY==='1';if(lost)await page.evaluate(()=>window.coopReplica.dropReply());await page.locator('#replica-equip-use').click();
    if(lost){await page.getByText('Ligação interrompida.',{exact:true}).waitFor();await page.reload();await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null,{},{timeout:150000});await page.locator('#replica-retry').click();console.log('Realtime equipment original confirmation loss/reload/retry');}
    const after=await result(page);assert.equal(after.lastCommand.result,'applied',JSON.stringify(after.lastCommand));const inv=after.state.privates.find(x=>x.profile===51+i).inventory;assert.equal(inv.find(x=>x.slot===5).item,pocket.item);assert.equal(inv.find(x=>x.slot===6).item,hand.item);equips++;console.log('Original realtime equipment owner',i+1,after.generation);
   }
   // Explore from the actual arrival coordinates, using visible terrain
   // and legal original UI movement only. The original engine decides if
   // and when enemy visibility initiates turn-based combat.
   const tried=[new Set(),new Set()];let firstRound=null;
   for(const offset of [4,8,12,16,20,24]){for(const [i,page] of tactical.entries()){
    const before=await view(page);if(before.round){firstRound=before.round;break;}const own=before.state.actors.find(x=>x.id===51+i);const origin=initial[i].state.actors.find(x=>x.id===51+i).grid;
    for(const [dx,dy] of [[0,offset],[offset,offset],[-offset,offset],[offset,0],[-offset,0]]){const x=origin%160+dx,y=Math.floor(origin/160)+dy,g=y*160+x;if(x<1||x>=159||y<1||y>=159||g===own.grid||tried[i].has(g))continue;tried[i].add(g);await page.locator('#replica-grid').fill(String(g));await page.locator('#replica-walk').click();const after=await result(page);if(['rejected','unavailable','stale-view'].includes(after.lastCommand.result)){if(after.round){firstRound=after.round;break;}continue;}assert.equal(after.lastCommand.result,'applied',JSON.stringify(after.lastCommand));walks++;console.log('Original integrated walk',i+1,g,after.lastCommand.outcome,after.round?.round??'realtime');if(after.round)firstRound=after.round;break;}
    if(firstRound)break;
   }if(firstRound)break;}
   const final=await Promise.all(tactical.map(view));assert(equips===2&&walks>0);fs.writeFileSync(artifact+'/integrated-tactical.json',JSON.stringify({cid,world,equips,walks,firstRound:final[0].round??final[1].round??firstRound,states:final}));console.log('PASS two original realtime equipment actions and original opening exploration; turn-based combat reached:',!!(final[0].round??final[1].round??firstRound));
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
