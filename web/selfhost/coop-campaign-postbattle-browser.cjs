const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,_data,artifact,rawManifest,qaRoot]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const rescue=process.env.SOURCREAM_COOP_INTEGRATED_RESCUE_RECRUIT_CASE==='1',arrival=process.env.SOURCREAM_COOP_INTEGRATED_RESCUE_ARRIVAL_CASE==='1';const medic=process.env.SOURCREAM_COOP_INTEGRATED_MEDIC_RECRUIT_CASE==='1';const medicalAssignment=process.env.SOURCREAM_COOP_INTEGRATED_MEDICAL_ASSIGN_CASE==='1';const medicArrival=process.env.SOURCREAM_COOP_INTEGRATED_MEDIC_ARRIVAL_CASE==='1';const medicalTreatmentQA=process.env.SOURCREAM_COOP_INTEGRATED_MEDICAL_TREATMENT_QA==='1';
 const recoveryPlan=process.env.SOURCREAM_COOP_INTEGRATED_RECOVERY_PLAN;
 const recoveryReturnPlan=process.env.SOURCREAM_COOP_INTEGRATED_RECOVERY_RETURN_PLAN;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const peers=await Promise.all(['owner','Alice'].map(async(username,index)=>{
   const context=await browser.newContext({viewport:{width:1080,height:840}});
   assert.equal((await context.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   const page=await context.newPage();const frames=[];let ownRoster=null,ownRevision=-1,alliedLocations=null,ownInventory=null;
   // The original client receives roster changes as deltas. Retain the
   // last authenticated own roster only for the matching revision; observe
   // every newer public phase even when the roster is not retransmitted.
   page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(d.epoch!==manifest.epoch+1)return;if(d.rosterPending){ownRoster=null;ownRevision=-1;return;}if(d.inventoryPending)ownInventory=null;if(Array.isArray(d.inventory))ownInventory=d.inventory;if(Array.isArray(d.roster)){ownRoster=d.roster;ownRevision=d.rosterRevision;if(Array.isArray(d.alliedLocations))alliedLocations=d.alliedLocations;}if(ownRoster&&ownRevision===d.rosterRevision&&(rescue||arrival||medic||medicalAssignment||medicArrival||medicalTreatmentQA||recoveryPlan||recoveryReturnPlan?d.generation>=manifest.generation:d.generation===manifest.generation))frames.push({...d,roster:ownRoster,alliedLocations,ownInventory});}catch{}}));
   await page.goto(base+'/coop');const card=page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})});
   await card.getByRole('button',{name:'Entrar na sessão'}).click();return {page,frames,slot:index+1};
  }));
  await Promise.all(peers.map(p=>p.page.waitForFunction(g=>document.querySelector('#session-checkpoint')?.textContent.includes('revisão '+g),manifest.generation,{timeout:40000})));
  const deadline=Date.now()+60000;while(Date.now()<deadline&&!peers.every(p=>p.frames.some(f=>f.online===f.required&&f.phase!=='failed')))await new Promise(r=>setTimeout(r,150));
  const result=[];
  for(const p of peers){const d=p.frames.filter(f=>f.online===f.required&&f.phase!=='failed').at(-1);assert(d,'postbattle own roster not obtained');assert.equal(d.world,manifest.world);assert(d.roster.every(m=>m.slot===p.slot));assert.equal(d.round,null);const ui=await p.page.locator('#own-roster').textContent();if(d.roster.some(m=>m.assignment===32)){assert.match(ui,/Prisioneiro · Saúde e localização desconhecidas/);for(const m of d.roster.filter(m=>m.assignment===32)){assert.deepEqual([m.life,m.maxLife,m.x,m.y,m.z],[-1,-1,-1,-1,-1]);}if(d.own?.assignment===32){assert.equal(d.own.life,-1);assert.equal(d.own.maxLife,-1);}assert(!(d.alliedLocations??[]).some(a=>a.group===0&&a.x===13&&a.y===9));}if(d.roster.length&&d.roster.every(m=>m.assignment===32)){for(const name of ['Planear deslocação','Entrar no sector','Separar em novo grupo'])assert(await p.page.getByRole('button',{name,exact:true}).isDisabled());assert(!d.observer);}if(process.env.SOURCREAM_COOP_INTEGRATED_EXPECT_MAP==='1')assert.equal(d.scene,1);const status=await p.page.locator('#session-phase').textContent();result.push({slot:p.slot,observer:d.observer,phase:d.phase,scene:d.scene,encounter:d.encounter,round:d.round,roster:d.roster.map(({profile,slot,kind,state,life,maxLife,x,y,z,assignment,group,between})=>({profile,slot,kind,state,life,maxLife,x,y,z,assignment,group,between})),ui,status});}
  if(process.env.SOURCREAM_COOP_INTEGRATED_EXPECT_SURRENDER_CAPTURE==='1'){
   assert(result[0].roster.some(m=>m.profile===0&&m.assignment===32&&m.life===-1&&m.x===-1),'original captured owner missing/private state disclosed');
   assert(result[1].roster.filter(m=>[1,52].includes(m.profile)).every(m=>m.assignment!==32&&m.between&&m.x===11&&m.y===1),'nonparticipant capture or movement');
   assert(result.every(p=>!p.round&&!p.encounter?.active));
   console.log('PASS original surrender capture only affected owner, private prisoner state and other group still travelling');
  }
  let questJournal=[];
  if(process.env.SOURCREAM_COOP_INTEGRATED_QUEST_CASE==='1'){
   for(const p of peers)await p.page.locator('#quest-history li').first().waitFor({timeout:30000});
   const journals=await Promise.all(peers.map(p=>p.page.locator('#quest-history li').allTextContents()));assert(journals[0].length>0);assert.deepEqual(journals[0],journals[1]);questJournal=journals[0];console.log('Original shared visible quest history',JSON.stringify(questJournal));if(process.env.SOURCREAM_COOP_INTEGRATED_EXPECT_LETTER_DONE==='1')assert(questJournal.some(q=>/Concluída: Letter delivered, joined up with Rebels/i.test(q)),'original completed letter missing from shared diary');
  }
  let generation=manifest.generation;const hires=[];
  if(rescue){
   assert(result.every(p=>p.scene===1&&p.roster.length===1&&p.roster[0].assignment===32&&!p.observer));
   for(const p of peers){
    const page=p.page,merc=page.getByLabel('Mercenário AIM',{exact:true}),duration=page.getByLabel('Duração do contrato',{exact:true}),gear=page.getByLabel('Comprar equipamento',{exact:true}),buy=page.getByRole('button',{name:'Contratar',exact:true});
    await page.waitForFunction(g=>document.querySelector('#session-checkpoint')?.textContent.includes('revisão '+g),generation,{timeout:40000});
    await page.waitForFunction(()=>document.querySelector('#wallet-balances')?.textContent.includes('Saldo pessoal: $15750'),null,{timeout:30000});
    if(hires.length){await merc.locator(`option[value="${hires[0].profile}"]:disabled`).waitFor({state:'attached',timeout:20000}).catch(e=>{console.log('shared catalogue after hire',JSON.stringify(p.frames.filter(f=>f.generation===generation&&f.catalogue).at(-1)?.catalogue?.offers?.find(o=>o.profile===hires[0].profile)));throw e;});const disabled=await merc.locator(`option[value="${hires[0].profile}"]:disabled`).evaluate(el=>el.disabled===true);assert(disabled);console.log('Original catalogue: hired mercenary disabled for other player',hires[0].profile);}
    await duration.selectOption('7');const options=await merc.locator('option:not([disabled])').evaluateAll(xs=>xs.map(x=>({profile:Number(x.value),name:x.textContent})));
    let chosen;for(const opt of options){await merc.selectOption(String(opt.profile));if(await gear.isDisabled())continue;await gear.check();const quote=await page.locator('#aim-quote').textContent(),price=Number(quote.match(/Cotação: \$(\d+)/)?.[1]);if(price>0&&price<=10000){chosen={...opt,price};break;}}
    assert(chosen,'no affordable original rescue mercenary with equipment');assert(!hires.some(h=>h.profile===chosen.profile));await buy.waitFor();assert(await buy.isEnabled());await buy.click();
    await page.waitForFunction(()=>document.querySelector('#aim-result')?.textContent==='Contratação confirmada.',null,{timeout:120000});generation++;await page.waitForFunction(({g,b})=>document.querySelector('#session-checkpoint')?.textContent.includes('revisão '+g)&&document.querySelector('#wallet-balances')?.textContent.includes('Saldo pessoal: $'+b+' · Tesouraria: $10500'),{g:generation,b:15750-chosen.price},{timeout:30000});
    hires.push({...chosen,slot:p.slot,generation});console.log('Original rescue team hire',JSON.stringify(hires.at(-1)));
   }
   const until=Date.now()+30000;while(Date.now()<until&&!peers.every(p=>p.frames.some(f=>f.generation===generation&&f.roster.some(m=>m.profile===hires.find(h=>h.slot===p.slot).profile))))await new Promise(r=>setTimeout(r,150));
   for(const p of peers){const d=p.frames.filter(f=>f.generation===generation).at(-1);assert(d&&d.world===manifest.world&&d.roster.every(m=>m.slot===p.slot));assert(d.roster.some(m=>m.assignment===32));const hired=d.roster.find(m=>m.profile===hires.find(h=>h.slot===p.slot).profile);assert(hired&&hired.state==='active'&&hired.assignment===24);assert(!d.roster.some(m=>m.profile===hires.find(h=>h.slot!==p.slot).profile));}
  }
  if(medic){
   assert(result.every(p=>p.scene===1&&!p.observer));
   const medicSlot=Number(process.env.SOURCREAM_COOP_INTEGRATED_MEDIC_SLOT||1);assert([1,2].includes(medicSlot));const page=peers[medicSlot-1].page,other=peers[2-medicSlot].page,merc=page.getByLabel('Mercenário AIM',{exact:true}),duration=page.getByLabel('Duração do contrato',{exact:true}),gear=page.getByLabel('Comprar equipamento',{exact:true}),buy=page.getByRole('button',{name:'Contratar',exact:true});
   const parseWallet=t=>{const m=t.match(/Saldo pessoal: \$(\d+) · Tesouraria: \$(\d+)/);assert(m,'wallet missing');return [Number(m[1]),Number(m[2])];};
   await page.waitForFunction(()=>document.querySelector('#wallet-balances')?.textContent.includes('Saldo pessoal: $'),{},{timeout:30000});
   await other.waitForFunction(()=>document.querySelector('#wallet-balances')?.textContent.includes('Saldo pessoal: $'),{},{timeout:30000});
   const before=parseWallet(await page.locator('#wallet-balances').textContent()),peerBefore=parseWallet(await other.locator('#wallet-balances').textContent());
   await merc.locator('option:not([disabled])').first().waitFor({state:'attached',timeout:30000});
   const options=await merc.locator('option:not([disabled])').evaluateAll(xs=>xs.map(x=>({profile:Number(x.value),name:x.textContent})));
   const order=[/M\.?D\.?\b|Michael Dawson/i,/Fox/i,/Spider/i,/Dr\.? Q/i,/Danny/i,/Cliff/i];
   const ranked=order.flatMap(re=>options.filter(x=>re.test(x.name)));
   let chosen;
   for(const opt of ranked){await merc.selectOption(String(opt.profile));if(await gear.isDisabled())continue;await gear.check();
    for(const days of [7,1]){await duration.selectOption(String(days));const quote=await page.locator('#aim-quote').textContent(),price=Number(quote.match(/Cotação: \$(\d+)/)?.[1]);if(price>0&&price<=before[0]){chosen={...opt,price,days};break;}}
    if(chosen)break;
   }
   assert(chosen,'no affordable known medic with gear in original public catalogue');assert(await buy.isEnabled());await buy.click();
   await page.waitForFunction(()=>document.querySelector('#aim-result')?.textContent==='Contratação confirmada.',{},{timeout:120000});
   generation++;await page.waitForFunction(({g,b,c})=>document.querySelector('#session-checkpoint')?.textContent.includes('revisão '+g)&&document.querySelector('#wallet-balances')?.textContent.includes('Saldo pessoal: $'+b+' · Tesouraria: $'+c),{g:generation,b:before[0]-chosen.price,c:before[1]},{timeout:30000});
   await other.waitForFunction(g=>document.querySelector('#session-checkpoint')?.textContent.includes('revisão '+g),generation,{timeout:30000});
   assert.deepEqual(parseWallet(await other.locator('#wallet-balances').textContent()),peerBefore);
   const end=Date.now()+30000;while(Date.now()<end&&!peers.every(p=>p.frames.some(f=>f.generation===generation&&f.roster.every(m=>m.slot===p.slot))))await new Promise(r=>setTimeout(r,150));
   const f0=peers[0].frames.filter(f=>f.generation===generation).at(-1),f1=peers[1].frames.filter(f=>f.generation===generation).at(-1);assert(f0&&f1&&f0.world===manifest.world&&f1.world===manifest.world);
   const hiredRoster=medicSlot===1?f0.roster:f1.roster,peerRoster=medicSlot===1?f1.roster:f0.roster;assert(hiredRoster.some(m=>m.profile===chosen.profile&&m.slot===medicSlot&&m.assignment===24)&&!peerRoster.some(m=>m.profile===chosen.profile));
   assert(f0.roster.some(m=>m.profile===0&&m.between)&&f1.roster.filter(m=>[1,52].includes(m.profile)).every(m=>m.between));
   hires.push({...chosen,slot:medicSlot,generation});console.log('PASS original individually funded medic hired with equipment',JSON.stringify(hires.at(-1)));
  }
  const medicalAssignments=[];
  if(medicalAssignment){
   const medicalSlot=Number(process.env.SOURCREAM_COOP_INTEGRATED_MEDICAL_ASSIGN_SLOT||2);assert([1,2].includes(medicalSlot));const page=peers[medicalSlot-1].page;
   if(result[medicalSlot-1].scene===2){await page.getByLabel('Mercenário no sector').selectOption('1');await page.getByRole('button',{name:'Voltar ao mapa estratégico',exact:true}).click();
    await page.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:45000});generation++;}
   for(const p of peers)await p.page.waitForFunction(g=>document.querySelector('#session-checkpoint')?.textContent.includes('revisão '+g),generation,{timeout:40000});
   const actor=page.getByLabel('Mercenário a reorganizar',{exact:true});
   const doctor=page.getByRole('button',{name:'Atribuir como médico',exact:true}),patient=page.getByRole('button',{name:'Atribuir como paciente',exact:true});
   const otherSlot=3-medicalSlot,beforeOther=peers[otherSlot-1].frames.filter(f=>f.generation===generation).at(-1)?.roster;
   assert(beforeOther&&beforeOther.every(m=>m.slot===otherSlot));const onlyDoctor=Number(process.env.SOURCREAM_COOP_INTEGRATED_MEDICAL_ASSIGN_DOCTOR||0);
   for(const [profile,button,assignment] of (onlyDoctor?[[onlyDoctor,doctor,21]]:[[1,doctor,21],[52,patient,22]])){
    await actor.selectOption(String(profile));assert(await button.isEnabled());await button.click();
    await page.waitForFunction(()=>{const t=document.querySelector('#squad-result')?.textContent;return t&&t!=='Organização por confirmar…'&&t!=='Organização por confirmar da sessão anterior.';},{},{timeout:20000});
    const notice=await page.locator('#squad-result').textContent();console.log('Original medical assignment',profile,assignment,notice);
    if(!notice.startsWith('Grupo confirmado:')){assert(notice.includes('indisponível'));continue;}
    generation++;await page.waitForFunction(g=>document.querySelector('#session-checkpoint')?.textContent.includes('revisão '+g),generation,{timeout:30000});
    const until=Date.now()+30000;while(Date.now()<until&&!peers.every(p=>p.frames.some(f=>f.generation===generation&&f.roster.every(m=>m.slot===p.slot))))await new Promise(r=>setTimeout(r,150));
    const a=peers[0].frames.filter(f=>f.generation===generation).at(-1),b=peers[1].frames.filter(f=>f.generation===generation).at(-1);
    const assigned=medicalSlot===1?a:b,unaffected=medicalSlot===1?b:a;assert.deepEqual(unaffected.roster,beforeOther);assert(assigned.roster.some(m=>m.profile===profile&&m.assignment===assignment&&m.slot===medicalSlot));assert.equal(a.world,manifest.world);assert.equal(b.world,manifest.world);
    medicalAssignments.push({profile,assignment,generation});
   }
   assert(medicalAssignments.length>0,'no original medical assignment accepted');
   if(onlyDoctor&&process.env.SOURCREAM_COOP_INTEGRATED_MEDICAL_RETURN==='1'){
    await actor.selectOption(String(onlyDoctor));const split=page.getByRole('button',{name:'Separar em novo grupo',exact:true});assert(await split.isEnabled());await split.click();
    await page.waitForFunction(()=>document.querySelector('#squad-result')?.textContent.startsWith('Grupo confirmado:'),{},{timeout:20000});
    generation++;await page.waitForFunction(g=>document.querySelector('#session-checkpoint')?.textContent.includes('revisão '+g),generation,{timeout:30000});
    const until=Date.now()+30000;while(Date.now()<until&&!peers.every(p=>p.frames.some(f=>f.generation===generation&&f.roster.every(m=>m.slot===p.slot))))await new Promise(r=>setTimeout(r,150));
    const owner=peers[medicalSlot-1].frames.filter(f=>f.generation===generation).at(-1),peer=peers[otherSlot-1].frames.filter(f=>f.generation===generation).at(-1);
    const returned=owner.roster.find(m=>m.profile===onlyDoctor);assert(returned&&returned.assignment>=0&&returned.assignment<20);assert.deepEqual(peer.roster,beforeOther);
    medicalAssignments.push({profile:onlyDoctor,assignment:returned.assignment,generation});
    console.log('PASS original doctor returned to own squad',returned.group);
   }

  }
  let finalWorld=manifest.world,arrivalStates=[],medicalTreatment=null;
  // Genuine campaign recovery (no synthetic wound or fixture). Configure
  // only original assignments using the public authenticated own roster.

  if(recoveryPlan||recoveryReturnPlan){
   assert(!medicalTreatmentQA&&!medicalAssignment&&!rescue&&!arrival);
   const plan=JSON.parse(recoveryPlan??'[]'),returns=JSON.parse(recoveryReturnPlan??'[]');
   assert(Array.isArray(plan)&&Array.isArray(returns)&&plan.length+returns.length>0&&plan.length+returns.length<=12&&new Set(plan.map(r=>r[1])).size===plan.length&&new Set(returns.map(r=>r[1])).size===returns.length);
   for(const [slot,profile,assignment] of plan)assert([1,2].includes(slot)&&Number.isInteger(profile)&&[21,22].includes(assignment));
   for(const [slot,profile,target] of returns)assert([1,2].includes(slot)&&Number.isInteger(profile)&&Number.isInteger(target)&&profile!==target);
   assert(!returns.length||!process.env.SOURCREAM_COOP_INTEGRATED_RECOVERY_WAIT_SECONDS);
   const last=p=>p.frames.at(-1),sleep=ms=>new Promise(r=>setTimeout(r,ms));
   async function recoverySettled(expectedScene){
    const until=Date.now()+40000;
    while(Date.now()<until){const ss=peers.map(last);if(ss.every(d=>d?.phase==='paused'&&d.effectiveSpeed===0&&d.roster?.length&&d.scene===expectedScene&&d.generation===generation&&d.world===manifest.world&&!d.round&&!d.encounter?.active))return ss;await sleep(150);}
    throw Error('original recovery checkpoint did not settle');
   }
   if(result[0].scene===2){
    const p=peers[0].page,actor=Number(process.env.SOURCREAM_COOP_INTEGRATED_RECOVERY_MAP_ACTOR);
    assert(result[0].roster.some(r=>r.profile===actor&&r.life>=15&&r.state==='active'&&!r.between));
    await p.getByLabel('Mercenário no sector').selectOption(String(actor));
    await p.getByRole('button',{name:'Voltar ao mapa estratégico',exact:true}).click();
    await p.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:45000});generation++;
   }
   let ss=await recoverySettled(1);
   for(const [slot,profile,assignment] of plan){
    const p=peers[slot-1].page,own=ss[slot-1].roster.find(r=>r.profile===profile),other=ss[2-slot].roster;
    assert(own&&own.state==='active'&&!own.between&&own.life>0&&own.slot===slot);
    if(own.assignment===assignment)continue;
    const selector=p.getByLabel('Mercenário a reorganizar',{exact:true});
    await selector.selectOption(String(profile));
    // Original interface requires returning to a squad before a doctor
    // and patient can exchange assignments. Use its normal split command.
    if(own.assignment>=20){
     const split=p.getByRole('button',{name:'Separar em novo grupo',exact:true});
     assert(await split.isEnabled());await split.click();
     await p.waitForFunction(()=>document.querySelector('#squad-result')?.textContent.startsWith('Grupo confirmado:'),{},{timeout:20000});
     generation++;ss=await recoverySettled(1);
     const returned=ss[slot-1].roster.find(r=>r.profile===profile);
     assert(returned&&returned.assignment>=0&&returned.assignment<20&&returned.slot===slot&&returned.life===own.life);assert.deepEqual(ss[2-slot].roster,other);
     medicalAssignments.push({slot,profile,assignment:returned.assignment,generation});
     await selector.selectOption(String(profile));
    }
    const button=p.getByRole('button',{name:assignment===21?'Atribuir como médico':'Atribuir como paciente',exact:true});
    assert(await button.isEnabled());await button.click();
    await p.waitForFunction(()=>document.querySelector('#squad-result')?.textContent.startsWith('Grupo confirmado:'),{},{timeout:20000});
    generation++;ss=await recoverySettled(1);
    assert(ss[slot-1].roster.some(r=>r.profile===profile&&r.assignment===assignment&&r.slot===slot&&r.life===own.life));
    assert.deepEqual(ss[2-slot].roster,other);
    medicalAssignments.push({slot,profile,assignment,generation});
    console.log('Original campaign recovery assignment',slot,profile,assignment,generation);
   }
   // End original service assignments by joining the owner's original
   // available squad, not by manufacturing a group or transferring control.
   for(const [slot,profile,target] of returns){
    const p=peers[slot-1].page,own=ss[slot-1].roster.find(r=>r.profile===profile),dest=ss[slot-1].roster.find(r=>r.profile===target),other=ss[2-slot].roster;
    assert(own&&dest&&own.slot===slot&&dest.slot===slot&&own.life>=15&&dest.life>=15&&!own.between&&!dest.between&&dest.assignment>=0&&dest.assignment<20&&own.x===dest.x&&own.y===dest.y&&own.z===dest.z);
    if(own.group===dest.group&&own.assignment===dest.assignment)continue;
    await p.getByLabel('Mercenário a reorganizar',{exact:true}).selectOption(String(profile));
    const targetControl=p.getByLabel('Grupo próprio de destino',{exact:true});
    const options=await targetControl.locator('option:not([disabled])').evaluateAll(xs=>xs.map(x=>Number(x.value)));
    const actualTarget=options.find(id=>ss[slot-1].roster.some(r=>r.profile===id&&r.group===dest.group&&r.slot===slot&&r.assignment===dest.assignment));
    assert(actualTarget!=null,'own original destination group not offered');
    await targetControl.selectOption(String(actualTarget));
    const join=p.getByRole('button',{name:'Juntar ao grupo próprio',exact:true});assert(await join.isEnabled());await join.click();
    await p.waitForFunction(()=>document.querySelector('#squad-result')?.textContent.startsWith('Grupo confirmado:'),{},{timeout:20000});
    generation++;ss=await recoverySettled(1);
    const returned=ss[slot-1].roster.find(r=>r.profile===profile);assert(returned&&returned.life===own.life&&returned.slot===slot&&returned.assignment===dest.assignment&&returned.group===dest.group);assert.deepEqual(ss[2-slot].roster,other);
    medicalAssignments.push({slot,profile,assignment:returned.assignment,generation,target:actualTarget,group:dest.group});
    console.log('Original campaign returned to own squad',slot,profile,dest.group,generation);
   }
   console.log('PASS original campaign recovery assignments without time advance');
   const waitSeconds=Number(process.env.SOURCREAM_COOP_INTEGRATED_RECOVERY_WAIT_SECONDS??0);
   if(waitSeconds){
    assert(Number.isInteger(waitSeconds)&&waitSeconds>=300&&waitSeconds<=21600);
    const before=ss,baseWorld=ss[0].world,target=baseWorld+waitSeconds;
    const kits=frames=>frames.map((d,i)=>d.ownInventory?.filter(x=>plan.some(r=>r[0]===i+1&&r[1]===x.profile&&r[2]===21)&&x.item===202&&x.count>0).reduce((sum,x)=>sum+x.condition*x.count,0)??null);
    const beforeKits=kits(before);
    const speed=p=>p.page.getByLabel('Velocidade estratégica',{exact:true});
    const setSpeed=async v=>{for(const p of peers){const control=speed(p);if(await control.isEnabled())await control.selectOption(String(v));else if(v!==0)throw Error('original recovery clock unavailable');}};
    const event=frames=>frames.some(d=>d.round||d.encounter?.active||['prebattle','tactical'].includes(d.encounter?.stage));
    const degraded=frames=>frames.some((d,i)=>d.roster.some(r=>!before[i].roster.some(x=>x.profile===r.profile&&x.slot===r.slot&&x.life<=r.life&&x.x===r.x&&x.y===r.y&&x.z===r.z)));
    async function synced(){const end=Date.now()+30000;while(Date.now()<end){const f=peers.map(last);if(f.every(x=>x?.roster?.length)&&f[0].world===f[1].world&&f[0].generation===f[1].generation)return f;await sleep(150);}throw Error('recovery roster sync timed out');}
    async function pause(){await setSpeed(0);const end=Date.now()+45000;while(Date.now()<end){const f=await synced();if(f.every(x=>x.effectiveSpeed===0&&(x.phase==='paused'||event(f))))return f;if(f.some(x=>x.phase==='failed'))throw Error('original recovery worker failed');await sleep(150);}throw Error('original recovery pause did not settle');}
    let selected=waitSeconds>3600?3:2;
    if(process.env.SOURCREAM_COOP_INTEGRATED_RECOVERY_ONE_PLAYER_PAUSE_QA==='1'){
     await speed(peers[0]).selectOption(String(selected));
     const deadline=Date.now()+15000;
     while(Date.now()<deadline&&last(peers[0])?.selectedSpeed!==selected)await sleep(150);
     assert.equal(last(peers[0])?.selectedSpeed,selected);
     await sleep(2000);const alone=await synced();
     assert(alone.every(x=>x.generation===generation&&x.world===baseWorld&&x.effectiveSpeed===0&&x.actualSpeed===0));
     console.log('PASS one original clock choice cannot resume the shared campaign');
    }
    await setSpeed(selected);
    const deadline=Date.now()+180000;
    while(Date.now()<deadline){
     ss=await synced();if(ss[0].world>=target||event(ss)||degraded(ss))break;
     if(ss.some(x=>x.phase==='failed'))throw Error('original recovery worker failed');
     // An original strategic notice/hold requires a new shared choice.
     // Preserve this partial checkpoint; never auto-resume a paused notice.
     if(ss[0].world>baseWorld&&(ss.some(x=>x.phase==='native-hold')||ss.every(x=>x.phase==='paused'&&x.effectiveSpeed===0)))break;
     if(selected===3&&target-ss[0].world<=3600){selected=2;await setSpeed(selected);}
     await sleep(150);
    }
    ss=await pause();generation=ss[0].generation;finalWorld=ss[0].world;
    const expectedNotice=Number(process.env.SOURCREAM_COOP_INTEGRATED_EXPECT_STRATEGIC_NOTICE??0);
    if(expectedNotice){
     assert(ss.every(x=>x.strategicNoticeCode===expectedNotice&&x.effectiveSpeed===0&&x.actualSpeed===0));
     const labels={1:'Contrato terminado',2:'Tarefa concluída',3:'Mercenário de regresso à tarefa',4:'Descanso automático',5:'Aviso de fim de contrato'};
     await Promise.all(peers.map(p=>p.page.waitForFunction(label=>document.querySelector('#strategic-clock-info')?.textContent.includes(label),labels[expectedNotice],{timeout:15000})));
     console.log('PASS original strategic notice visible to both players while stopped',expectedNotice);
    }
    assert(finalWorld>baseWorld&&generation>manifest.generation&&finalWorld<=baseWorld+86400);
    assert(ss.every((d,i)=>d.roster.length===before[i].roster.length&&d.roster.every(r=>before[i].roster.some(x=>x.profile===r.profile&&x.slot===r.slot))));
    const lifeBefore=before.flatMap(d=>d.roster.map(x=>[x.profile,x.life])),lifeAfter=ss.flatMap(d=>d.roster.map(x=>[x.profile,x.life]));
    medicalTreatment={beforeWorld:baseWorld,afterWorld:finalWorld,beforeLife:lifeBefore,afterLife:lifeAfter,beforeKits,afterKits:kits(ss),interrupted:event(ss),degraded:degraded(ss),partial:finalWorld<target};
    console.log('PASS original recovery clock checkpoint',JSON.stringify(medicalTreatment));
   }
   arrivalStates=ss.map((d,i)=>({slot:peers[i].slot,world:d.world,generation:d.generation,scene:d.scene,encounter:d.encounter,roster:d.roster}));
  }
  if(arrival){
   assert(result.every(p=>p.scene===1&&p.roster.length===2&&p.roster.some(m=>m.assignment===32)&&p.roster.some(m=>m.kind==='aim'&&m.assignment===24)&&!p.observer));
   const speed=p=>p.page.getByLabel('Velocidade estratégica',{exact:true});
   const originalClock=await peers[0].page.locator('#session-world').textContent();await speed(peers[0]).selectOption('4');
   await new Promise(r=>setTimeout(r,2000));assert.equal(await peers[0].page.locator('#session-world').textContent(),originalClock);assert.equal(await peers[1].page.locator('#session-world').textContent(),originalClock);
   await speed(peers[1]).selectOption('4');
   const latest=p=>p.frames.at(-1),hasArrived=d=>d?.roster.some(m=>m.kind==='aim'&&m.assignment!==24&&m.state==='active');
   let resumedNarrative=false;const until=Date.now()+(process.env.SOURCREAM_COOP_INTEGRATED_DIAG_ONLY==='1'?15000:200000);
   while(Date.now()<until){const ss=peers.map(latest);if(ss.every(hasArrived)||ss.some(d=>hasArrived(d)&&d.encounter?.stage!=='none'))break;
    if(!resumedNarrative&&ss.every(d=>d?.generation>manifest.generation&&d.phase==='paused'&&d.effectiveSpeed===0&&d.scene===1)&&ss[0].world===ss[1].world){
     console.log('Original narrative saved and both clocks paused',ss[0].world,ss[0].generation);resumedNarrative=true;await Promise.all(peers.map(async p=>{assert(await speed(p).isEnabled());await speed(p).selectOption('4');}));
    }
    await new Promise(r=>setTimeout(r,150));
   }
   assert(peers.some(p=>hasArrived(latest(p))),'original rescue merc did not arrive');
   await Promise.all(peers.map(async p=>{if(await speed(p).isEnabled())await speed(p).selectOption('0');}));
   const settled=Date.now()+30000;while(Date.now()<settled){const ss=peers.map(latest);if(ss.every(d=>d?.phase==='paused'&&d.effectiveSpeed===0)&&ss[0].world===ss[1].world&&ss[0].generation===ss[1].generation)break;await new Promise(r=>setTimeout(r,150));}
   const ss=peers.map(latest);assert(ss.every(d=>d.phase==='paused'&&d.effectiveSpeed===0));assert.equal(ss[0].world,ss[1].world);assert.equal(ss[0].generation,ss[1].generation);generation=ss[0].generation;finalWorld=ss[0].world;assert(generation>manifest.generation&&finalWorld>manifest.world);
   arrivalStates=ss.map((d,i)=>({slot:peers[i].slot,world:d.world,generation:d.generation,scene:d.scene,encounter:d.encounter,roster:d.roster.map(({profile,slot,kind,state,life,x,y,z,assignment,group,between})=>({profile,slot,kind,state,life,x,y,z,assignment,group,between}))}));
   assert(arrivalStates.every(p=>p.roster.every(m=>m.slot===p.slot)));console.log('Original rescue team arrivals',JSON.stringify(arrivalStates));
  }
  if(medicArrival){
   assert(result.every(p=>p.scene===1&&!p.observer));
   const latest=p=>p.frames.at(-1),speed=p=>p.page.getByLabel('Velocidade estratégica',{exact:true});
   const arrived=d=>d?.roster.some(x=>[38,14].includes(x.profile)&&x.assignment!==24&&x.state==='active');
   await Promise.all(peers.map(p=>speed(p).selectOption('4')));
   const until=Date.now()+150000;let holds=0,lastResume=-1;
   while(Date.now()<until){
    const ss=peers.map(latest);if(ss.some(arrived)||ss.some(s=>['prebattle','tactical'].includes(s?.encounter?.stage)))break;
    if(ss.some(s=>s?.phase==='failed'))throw Error('original medic arrival worker failed');
    if(ss.every(s=>s?.phase==='paused'&&s.effectiveSpeed===0&&s.scene===1&&s.generation>manifest.generation)&&ss[0].generation===ss[1].generation&&lastResume!==ss[0].generation){
     lastResume=ss[0].generation;console.log('Original campaign event settled; both players resume clock',ss[0].world,lastResume);
     await Promise.all(peers.map(p=>speed(p).selectOption('4')));
    }

    if(ss.some(s=>s?.phase==='native-hold')&&holds++<4){
     await Promise.all(peers.map(p=>speed(p).selectOption('0')));
     const holdUntil=Date.now()+30000;while(Date.now()<holdUntil&&!peers.every(p=>latest(p)?.phase==='paused'||['prebattle','tactical'].includes(latest(p)?.encounter?.stage)))await new Promise(r=>setTimeout(r,150));
     if(peers.some(p=>arrived(latest(p))||['prebattle','tactical'].includes(latest(p)?.encounter?.stage)))break;
     await Promise.all(peers.map(p=>speed(p).selectOption('4')));
    }
    await new Promise(r=>setTimeout(r,150));
   }
   await Promise.all(peers.map(p=>speed(p).selectOption('0')));
   const settle=Date.now()+40000;while(Date.now()<settle&&!peers.every(p=>latest(p)?.phase==='paused'||['prebattle','tactical'].includes(latest(p)?.encounter?.stage)))await new Promise(r=>setTimeout(r,150));
   const pre=latest(peers[0]);
   if(pre?.encounter?.stage==='prebattle'){
    const a=peers[0].page;
    await a.waitForFunction(()=>document.querySelector('#battle-enter')?.hidden===false,{},{timeout:30000});
    const readyEnd=Date.now()+90000;while(Date.now()<readyEnd&&!latest(peers[0])?.encounter?.entryMask)await new Promise(r=>setTimeout(r,150));
    const mask=latest(peers[0]).encounter.entryMask;assert(mask>0);
    for(const p of peers)if(mask&(1<<(p.slot-1)))await p.page.locator('#battle-enter').click();
    for(const p of peers)await p.page.waitForFunction(()=>document.querySelector('#session-phase')?.textContent==='Pausa confirmada'&&document.querySelector('#session-encounters')?.textContent.startsWith('Combate ativo'),{},{timeout:75000});
   }
   const final=peers.map(latest);assert(final.every(s=>s.phase==='paused'&&s.effectiveSpeed===0&&s.generation===final[0].generation&&s.world===final[0].world));
   generation=final[0].generation;finalWorld=final[0].world;assert(generation>manifest.generation&&finalWorld>manifest.world);
   arrivalStates=final.map((d,i)=>({slot:peers[i].slot,world:d.world,generation:d.generation,scene:d.scene,encounter:d.encounter,roster:d.roster}));
   console.log('Original medical recruit arrivals or intervening encounter',JSON.stringify(arrivalStates.map(s=>({slot:s.slot,world:s.world,encounter:s.encounter,roster:s.roster.map(m=>[m.profile,m.assignment,m.life,m.x,m.y,m.between])}))));
  }
  if(medicalTreatmentQA){
   // Explicit disposable baseline only; no fabricated state in the main
   // campaign. All treatment after the initial wound is original gameplay.
   assert(qaRoot&&result.every(p=>p.scene===1&&!p.observer));
   const candidates=fs.readdirSync(qaRoot).filter(n=>n.startsWith('session-proof-')&&fs.existsSync(qaRoot+'/'+n+'/ipc/roster'));assert.equal(candidates.length,1);
   fs.writeFileSync(qaRoot+'/'+candidates[0]+'/ipc/qa-departure','medical-qa\n',{flag:'wx'});
   const last=p=>p.frames.at(-1),speed=p=>p.page.getByLabel('Velocidade estratégica',{exact:true});
   const fox=d=>d?.roster.find(m=>m.profile===14);
   const started=fox(last(peers[1]));assert.equal(started.life,started.maxLife);
   await Promise.all(peers.map(p=>speed(p).selectOption('2')));
   let deadline=Date.now()+45000;while(Date.now()<deadline&&!((fox(last(peers[1]))?.life??0)<started.life&&last(peers[1])?.generation>manifest.generation))await new Promise(r=>setTimeout(r,150));
   await Promise.all(peers.map(p=>speed(p).selectOption('0')));
   async function settled(){const end=Date.now()+45000;while(Date.now()<end){const ss=peers.map(last);if(ss.every(x=>x?.phase==='paused'&&x.effectiveSpeed===0)&&ss[0].generation===ss[1].generation&&ss[0].world===ss[1].world)return ss;await new Promise(r=>setTimeout(r,150));}throw Error('original medical test clock did not settle');}
   let ss=await settled();const wound=fox(ss[1]).life;assert(wound<started.life&&wound>0);generation=ss[0].generation;
   const doctors=[{p:peers[0],profile:38,button:'Atribuir como médico',assignment:21},{p:peers[1],profile:14,button:'Atribuir como paciente',assignment:22}];
   for(const {p,profile,button,assignment} of doctors){
    const select=p.page.getByLabel('Mercenário a reorganizar',{exact:true}),b=p.page.getByRole('button',{name:button,exact:true});
    await select.selectOption(String(profile));assert(await b.isEnabled());await b.click();
    await p.page.waitForFunction(()=>document.querySelector('#squad-result')?.textContent.startsWith('Grupo confirmado:'),{},{timeout:20000});
    generation++;await p.page.waitForFunction(g=>document.querySelector('#session-checkpoint')?.textContent.includes('revisão '+g),generation,{timeout:30000});
    ss=await settled();assert.equal(ss[0].generation,generation);assert(ss[p.slot-1].roster.some(r=>r.profile===profile&&r.assignment===assignment));
    console.log('Original treatment assignment',profile,assignment,generation);
   }
   const beforeWorld=ss[0].world;
   const kits=s=>s.ownInventory?.filter(i=>i.profile===38&&i.item===202&&i.count>0).reduce((sum,i)=>sum+i.condition*i.count,0);
   const beforeKit=kits(ss[0]);assert(beforeKit>0,'original MD medical kit missing');
   await Promise.all(peers.map(p=>speed(p).selectOption('4')));
   deadline=Date.now()+100000;
   while(Date.now()<deadline){const s=peers.map(last);if(fox(s[1])?.life>wound)break;await new Promise(r=>setTimeout(r,150));}
   await Promise.all(peers.map(p=>speed(p).selectOption('0')));ss=await settled();
   const afterLife=fox(ss[1]).life,afterKit=kits(ss[0]);assert(afterLife>wound&&afterKit<beforeKit&&ss[0].world>beforeWorld);
   assert(ss[0].roster.some(x=>x.profile===38&&x.slot===1)&&ss[1].roster.some(x=>x.profile===14&&x.slot===2));
   generation=ss[0].generation;finalWorld=ss[0].world;medicalTreatment={beforeLife:wound,afterLife,beforeKit,afterKit,beforeWorld,afterWorld:finalWorld};
   console.log('PASS original hourly medical treatment between consenting player assignments',JSON.stringify(medicalTreatment));
  }
  let narrative=[];
  if(process.env.SOURCREAM_COOP_INTEGRATED_NARRATIVE_CASE==='1'){
   for(const p of peers)await p.page.locator('#narrative-lines li').first().waitFor({timeout:30000});
   const transcripts=await Promise.all(peers.map(p=>p.page.locator('#narrative-lines li').allTextContents()));assert(transcripts[0].length>0);assert.deepEqual(transcripts[0],transcripts[1]);narrative=transcripts[0];console.log('Original narrative subtitles shown to both',JSON.stringify(narrative));
  }
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation,world:finalWorld,states:result,hires,arrivalStates,questJournal,narrative,medicalAssignments,medicalTreatment}));console.log('PASS original postbattle checkpoint reopened, separate own rosters',JSON.stringify(result));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
