const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifacts,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=[];
  for(const username of ['owner','Alice']){
   const ctx=await browser.newContext();
   await ctx.addInitScript(()=>{const add=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,callback,...opts){if(type!=='message'||typeof callback!=='function')return add.call(this,type,callback,...opts);return add.call(this,type,function(e){const d=JSON.parse(e.data);window.qaState=d;if(d.roster)window.qaRoster=d.roster;if(d.alliedLocations)window.qaAllies=d.alliedLocations;return callback.call(this,e);},...opts);};});
   assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   const p=await ctx.newPage();pages.push(p);await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();await p.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});
  }
  const [a,b]=pages;for(const p of pages){await p.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();await p.waitForFunction(()=>window.qaRoster?.length>0);}
  const state=p=>p.evaluate(()=>window.qaState),roster=p=>p.evaluate(()=>window.qaRoster);
  const continuing=process.env.SOURCREAM_COOP_INTEGRATED_CONTINUE_TRAVEL==='1';
  const back=process.env.SOURCREAM_COOP_INTEGRATED_LETTER_ROUTE_BACK==='1',east=process.env.SOURCREAM_COOP_INTEGRATED_DRASSEN_FIRST_ROUTE==='1',next=Number(process.env.SOURCREAM_COOP_INTEGRATED_DRASSEN_ROUTE_FROM||0),parallel=next===11,fromX=next|| (east?10:back?10:9),toX=next?next+1:east?11:back?9:10,from='A'+fromX,to='A'+toX;
  const own=(await roster(b)).find(m=>m.profile===1);assert(own&&own.x===fromX&&own.y===1&&own.z===0&&own.between===continuing);const other=(await roster(a)).find(m=>m.profile===0);assert(other&&(continuing||next>=12?other.between||!other.between:parallel?(!other.between&&other.x===9&&other.y===2):(other.between&&other.nextX===9&&other.nextY===2)));
  const otherDest=other.between?[other.nextX,other.nextY]:[other.x,other.y];
  const initial=await state(b);assert.equal(initial.scene,continuing?1:2);assert.equal(initial.world,manifest.world);assert.equal(initial.generation,manifest.generation);
  if(!continuing){
  await b.getByLabel('Mercenário no sector').selectOption('1');await b.getByRole('button',{name:'Voltar ao mapa estratégico',exact:true}).click();await b.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:45000});
  for(const p of pages)await p.waitForFunction(()=>window.qaState.scene===1&&window.qaState.phase==='paused');
  const groupOpt=b.getByLabel('Grupo próprio a pé').locator('option').getByText(`Grupo ${own.group} · ${from}`,{exact:true});await groupOpt.waitFor({state:'attached'});const val=await groupOpt.getAttribute('value');await b.getByLabel('Grupo próprio a pé').selectOption(val);
  await b.getByLabel('Sector destino').fill(to);await b.getByRole('button',{name:'Planear deslocação',exact:true}).click();await b.waitForFunction(t=>document.querySelector('#move-result')?.textContent.startsWith('Deslocação confirmada. Próximo sector: '+t),to,{timeout:30000});
  await b.waitForFunction(()=>window.qaRoster?.find(x=>x.profile===1)?.between===true);
  if(parallel){const opt=a.getByLabel('Grupo próprio a pé').locator('option').getByText(`Grupo ${other.group} · B9`,{exact:true});await opt.waitFor({state:'attached'});await a.getByLabel('Grupo próprio a pé').selectOption(await opt.getAttribute('value'));await a.getByLabel('Sector destino').fill('B10');await a.getByRole('button',{name:'Planear deslocação',exact:true}).click();await a.waitForFunction(()=>document.querySelector('#move-result')?.textContent.startsWith('Deslocação confirmada. Próximo sector: B10'),{},{timeout:30000});await a.waitForFunction(()=>window.qaRoster?.find(x=>x.profile===0)?.between===true);}
  }
  for(const p of pages)await p.getByLabel('Velocidade estratégica').selectOption('4');
  const deadline=Date.now()+150000;let holds=0,encounter=false;
  const concise=s=>({world:s.world,generation:s.generation,phase:s.phase,scene:s.scene,paused:s.paused,effectiveSpeed:s.effectiveSpeed,actualSpeed:s.actualSpeed,clockHoldReason:s.clockHoldReason,encounter:s.encounter});
  async function pauseBoth(){
    for(const p of pages)await p.getByLabel('Velocidade estratégica').selectOption('0');
    const until=Date.now()+30000;let last='';
    while(Date.now()<until){const ss=await Promise.all(pages.map(state));const v=JSON.stringify(ss.map(concise));if(v!==last){last=v;console.log('Public strategic pause state',v);}
      if(ss.every(x=>x.phase==='paused'&&x.paused||(['prebattle','tactical'].includes(x.encounter?.stage)&&x.actualSpeed===0)))return ss;
      if(ss.some(s=>s.phase==='failed'))throw Error('original route worker failed');
      await new Promise(r=>setTimeout(r,200));
    }
    throw Error('original strategic pause did not settle: '+last);
  }

  while(Date.now()<deadline){const s=await state(b),member=(await roster(b)).find(x=>x.profile===1);if(member?.x===toX&&member?.y===1&&!member.between)break;if(s.encounter?.stage==='prebattle'||s.encounter?.stage==='tactical'){encounter=true;break;}if(s.phase==='failed')throw Error('original route failed');if(s.phase==='native-hold'&&holds<4){holds++;const paused=await pauseBoth();if(paused.some(x=>['prebattle','tactical'].includes(x.encounter?.stage))){encounter=true;break;}for(const p of pages)await p.getByLabel('Velocidade estratégica').selectOption('4');}await new Promise(r=>setTimeout(r,200));}
  await pauseBoth();
  const pre=await state(a);
  if((parallel||continuing||next>=12)&&pre.encounter?.stage==='prebattle'){
   await a.waitForFunction(()=>window.qaState?.encounter?.stage==='prebattle'&&window.qaState.encounter.entryMask>0&&!window.qaState.permit,{},{timeout:130000});
   const mask=(await state(a)).encounter.entryMask;
   for(let i=0;i<pages.length;i++)if(mask&(1<<i))await pages[i].locator('#battle-enter').click();
   await pages[mask&1?0:1].getByText('Entrada no combate confirmada.',{exact:true}).waitFor({timeout:75000});
   for(const p of pages)await p.waitForFunction(w=>window.qaState.encounter?.stage==='tactical'&&window.qaState.phase==='paused'&&window.qaState.world===w,pre.world,{timeout:75000});
   for(let i=0;i<pages.length;i++)if(!(mask&(1<<i)))assert.equal((await state(pages[i])).sectorView,null);encounter=true;
   console.log('PASS original encounter, only participating owners entered');
  }
  const arrived=(await roster(b)).find(x=>x.profile===1),otherNow=(await roster(a)).find(x=>x.profile===0);assert(otherNow&&((otherNow.between&&otherNow.nextX===(parallel&&!continuing?10:otherDest[0])&&otherNow.nextY===(parallel&&!continuing?2:otherDest[1]))||(!otherNow.between&&otherNow.x===(parallel&&!continuing?10:otherDest[0])&&otherNow.y===(parallel&&!continuing?2:otherDest[1]))));let entered=false;
  if(arrived.x===toX&&arrived.y===1&&arrived.z===0&&!arrived.between&&!encounter){
   await b.getByLabel('Mercenário no sector').selectOption('1');await b.getByRole('button',{name:'Entrar no sector',exact:true}).click();
   await b.waitForFunction(()=>{const t=document.querySelector('#sector-result')?.textContent;return t&&(t.includes('confirmada.')||t.includes('indisponível')||t.includes('não autorizado')||t.includes('recusada')||t.includes('alterada')||t.includes('não aplicada'));},{},{timeout:45000});
   const notice=await b.locator('#sector-result').textContent();console.log('Original sector entry result',notice);
   if(notice==='Transição de sector confirmada.'){
    await b.waitForFunction(x=>window.qaState.scene===2&&window.qaState.sectorView?.[0]===x&&window.qaState.sectorView?.[1]===1&&window.qaState.sectorView?.[2]===0,toX);await a.waitForFunction(()=>window.qaState.scene===2&&window.qaState.sectorView===null);entered=true;
   }
  }
  const final=await state(b),first=await state(a);assert(final.world>initial.world&&first.world===final.world&&first.generation===final.generation);
  const result={generation:final.generation,epoch:final.epoch,world:final.world,initialWorld:initial.world,entered,encounter:final.encounter,owner:await roster(a),ally:await roster(b)};
  fs.writeFileSync(artifacts+'/integrated-resume-final.json',JSON.stringify(result));console.log('PASS original strategic travel after quest letter delivery',JSON.stringify({generation:result.generation,world:result.world,entered,encounter:result.encounter,routeA:{x:otherNow.x,y:otherNow.y,between:otherNow.between},routeB:{x:arrived.x,y:arrived.y,between:arrived.between}}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
