const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=[];for(const username of ['owner','Alice']){const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);pages.push(await ctx.newPage());}
  await Promise.all(pages.map(async page=>{await page.goto(base+'/coop');await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});await page.getByText(/Ligados: 2\/2/).waitFor();}));
  const crossMedic=process.env.SOURCREAM_COOP_INTEGRATED_CROSS_MEDIC_CASE==='1',selfMedic=process.env.SOURCREAM_COOP_INTEGRATED_SELF_MEDIC_CASE==='1',slot=selfMedic||crossMedic?2:1,view=p=>p.evaluate(()=>window.coopReplica.get()),a=pages[slot-1],initial=await Promise.all(pages.map(view));assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&s.hostile&&!s.round&&s.realtimeAidEnabled&&!s.error));
  const owned=s=>s.state.actors.filter(t=>t.owner===s.view),own=(s,id)=>owned(s).find(t=>t.id===id),person=(s,id)=>s.state.privates.find(p=>p.profile===id);
  const patientSlot=crossMedic?1:slot,patientPage=pages[patientSlot-1];const target=initial[patientSlot-1].state.privates.filter(x=>x.life>0&&x.condition?.bleeding>0&&(!selfMedic||x.inventory.some(i=>[201,202].includes(i.item)))).sort((x,y)=>y.condition.bleeding-x.condition.bleeding)[0];
  const helper=selfMedic?target:initial[slot-1].state.privates.find(x=>x.profile!==target.profile&&x.condition?.aidKit&&x.condition.available);assert(target&&helper);
  let reportedGrid=null;if(crossMedic){
   const patient=own(initial[0],target.profile);assert(patient);
   const msg='Pedido de assistência: mercenário '+target.profile+' na célula '+patient.grid+' precisa de tratamento.';
   await patientPage.locator('#replica-comms').click();await patientPage.locator('#chat-input').fill(msg);await patientPage.locator('#chat-send').click();await patientPage.locator('#chat-log').getByText(msg,{exact:true}).waitFor();await patientPage.getByRole('button',{name:'Fechar',exact:true}).click();
   await a.locator('#replica-comms').click();const received=a.locator('#chat-log').getByText(msg,{exact:true});await received.waitFor();reportedGrid=Number((await received.textContent()).match(/célula (\d+)/)[1]);await a.getByRole('button',{name:'Fechar',exact:true}).click();
   console.log('PASS original communication from injured owner to medical ally');
  }
  const priorDraw=(await view(a)).lastDraw?.seq??0;
  await a.locator('#replica-squad-cards [data-profile="'+helper.profile+'"]').click();await a.locator('#canvas').scrollIntoViewIfNeeded();
  await a.waitForFunction(({id,prior})=>{const s=window.coopReplica.get();return s.selectedProfile===id&&s.lastDraw&&s.state&&s.lastDraw.rev===s.state.rev&&s.lastDraw.seq>prior&&!s.request&&!s.commandBusy;},{id:helper.profile,prior:priorDraw},{timeout:20000});
  const dist=(x,y)=>Math.abs(x%160-y%160)+Math.abs(Math.floor(x/160)-Math.floor(y/160)),attempted=new Set(),actions=[];
  const settled=async(before)=>{await a.waitForFunction(prev=>{const s=window.coopReplica.get();return s.lastCommand&&s.lastCommand.requestId!==prev;},before.lastCommand?.requestId??null,{timeout:120000});const s=await view(a);assert(s.world===manifest.world);actions.push(s.lastCommand);return s;};
  if(selfMedic&&!helper.condition.aidKit){
   const kit=helper.inventory.find(i=>[201,202].includes(i.item)&&i.slot>=6&&i.count===1);assert(kit);
   const before=await view(a);await a.locator('#replica-equip').selectOption(String(kit.slot));await a.locator('#replica-equip-use').click();const after=await settled(before);assert.equal(after.lastCommand.result,'applied');
   await a.waitForFunction(id=>window.coopReplica.get().state.privates.find(p=>p.profile===id)?.condition?.aidKit===true,helper.profile,{timeout:30000});
  }
  for(let tries=0;tries<8&&!selfMedic;tries++){
   const s=await view(a);assert(s.hostile&&!s.round,'Original turn started before realtime aid; no forced phase');
   const h=own(s,helper.profile),p=crossMedic?s.state.actors.find(x=>x.owner===patientSlot&&x.id===target.profile)??{grid:reportedGrid}:own(s,target.profile);assert(h&&p);
   if(dist(h.grid,p.grid)===1)break;
   // Actual original own-team positions only. Choose a visible free square
   // adjacent to the patient from the current original map.
   const candidates=[p.grid-1,p.grid+1,p.grid-160,p.grid+160].filter(g=>g>=0&&g<25600&&dist(g,p.grid)===1&&!attempted.has(g)&&!s.state.actors.some(x=>x.grid===g)).sort((x,y)=>dist(h.grid,x)-dist(h.grid,y));
   let moved=false;for(const grid of candidates){attempted.add(grid);const visible=await a.evaluate(g=>Module._sc13ReplicaV2GridScreen(g)>=0,grid);if(!visible)continue;
    await a.locator('#replica-grid').fill(String(grid));await a.locator('#replica-walk').click();const after=await settled(s);if(after.lastCommand.result==='applied'){moved=true;break;}}
   assert(moved,'Original adjacent route unavailable');
  }
  const before=await view(a),visiblePatient=crossMedic?before.state.actors.find(x=>x.owner===patientSlot&&x.id===target.profile):own(before,target.profile);assert(!before.round&&visiblePatient&&dist(own(before,helper.profile).grid,visiblePatient.grid)===(selfMedic?0:1)&&person(before,helper.profile).condition.aidKit);
  const patientBefore=await view(patientPage);
  await a.locator('#replica-aid').selectOption(String(target.profile));
  try{await a.waitForFunction(()=>{const s=window.coopReplica.get();return !s.commandBusy&&!s.request&&!document.querySelector('#replica-aid-use').disabled;},{},{timeout:20000});}
  catch(e){const x=await view(a);console.log('Public original aid UI unavailable',JSON.stringify({round:x.round,hostile:x.hostile,busy:x.commandBusy,selected:x.selectedProfile,helper:x.state?.privates?.find(p=>p.profile===helper.profile)?.condition,title:await a.locator('#replica-aid-use').getAttribute('title')}));throw e;}
  await a.locator('#replica-aid-use').click();const after=await settled(before);
  assert.equal(after.lastCommand.result,'applied');assert.equal(after.lastCommand.outcome,'complete');
  const injuredBefore=person(patientBefore,target.profile);
  await patientPage.waitForFunction(([g,id,bleeding])=>{const s=window.coopReplica.get();return s.generation===g&&s.state?.privates?.find(p=>p.profile===id)?.condition?.bleeding<bleeding;},[after.generation,target.profile,injuredBefore.condition.bleeding],{timeout:30000});
  const injuredAfter=person(await view(patientPage),target.profile);assert(injuredAfter.condition.bleeding<injuredBefore.condition.bleeding);
  await Promise.all(pages.map(page=>page.waitForFunction(g=>window.coopReplica.get().generation===g,after.generation,{timeout:30000})));
  const final=await Promise.all(pages.map(view));assert(final.every(s=>s.world===manifest.world&&s.generation===after.generation));
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:after.generation,epoch:final[0].epoch,world:manifest.world,helperSlot:slot,targetSlot:patientSlot,helper:helper.profile,target:target.profile,beforeBleeding:injuredBefore.condition.bleeding,afterBleeding:injuredAfter.condition.bleeding,actions,states:final}));
  console.log('PASS original realtime game aid service with strategic world frozen',JSON.stringify({generation:after.generation,helper:helper.profile,target:target.profile,beforeBleeding:injuredBefore.condition.bleeding,afterBleeding:injuredAfter.condition.bleeding}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
