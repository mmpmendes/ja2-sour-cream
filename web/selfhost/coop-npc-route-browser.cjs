const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,data,artifacts]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=[];
  for(const username of ['owner','Alice']){
   const ctx=await browser.newContext();
   await ctx.addInitScript(()=>{const add=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,callback,...opts){if(type!=='message'||typeof callback!=='function')return add.call(this,type,callback,...opts);return add.call(this,type,function(e){const d=JSON.parse(e.data);window.qaState=d;if(d.roster)window.qaRoster=d.roster;if(d.alliedLocations)window.qaAllies=d.alliedLocations;return callback.call(this,e);},...opts);};});
   assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   const p=await ctx.newPage();pages.push(p);await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Tactical projection QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();await p.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});
  }
  const [a,b]=pages;for(const p of pages){await p.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();await p.waitForFunction(()=>window.qaRoster?.length>0);}
  const state=p=>p.evaluate(()=>window.qaState),roster=p=>p.evaluate(()=>window.qaRoster);
  const own=(await roster(a)).find(m=>m.profile===51);assert(own&&own.x===9&&own.y===1&&own.z===0);const other=await roster(b);assert(other.every(x=>x.x===9&&x.y===1&&x.z===0));
  const initial=await state(a);assert.equal(initial.scene,2);
  await a.getByLabel('Mercenário no sector').selectOption('51');await a.getByRole('button',{name:'Voltar ao mapa estratégico',exact:true}).click();await a.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:30000});
  for(const p of pages)await p.waitForFunction(()=>window.qaState.scene===1&&window.qaState.phase==='paused');
  // Fatima's previously observed northeast movement led out of A9;
  // travel east to adjacent A10 through original strategic route UI.
  const groupOpt=a.getByLabel('Grupo próprio a pé').locator('option').getByText(`Grupo ${own.group} · A9`,{exact:true});await groupOpt.waitFor({state:'attached'});const val=await groupOpt.getAttribute('value');await a.getByLabel('Grupo próprio a pé').selectOption(val);
  await a.getByLabel('Sector destino').fill('A10');await a.getByRole('button',{name:'Planear deslocação',exact:true}).click();await a.getByText(/Deslocação confirmada. Próximo sector: A10/).waitFor({timeout:30000});
  await a.waitForFunction(()=>window.qaRoster?.find(x=>x.profile===51)?.between===true);
  assert.deepEqual(await roster(b),other);
  for(const p of pages)await p.getByLabel('Velocidade estratégica').selectOption('4');
  const deadline=Date.now()+150000;let holds=0;
  while(Date.now()<deadline){const s=await state(a),member=(await roster(a)).find(x=>x.profile===51);if(member?.x===10&&member?.y===1&&!member.between)break;if(s.phase==='failed')throw Error('original route failed');if(s.phase==='native-hold'&&holds<4){holds++;for(const p of pages)await p.getByLabel('Velocidade estratégica').selectOption('0');for(const p of pages)await p.getByText('Pausa confirmada',{exact:true}).waitFor();for(const p of pages)await p.getByLabel('Velocidade estratégica').selectOption('4');}await new Promise(r=>setTimeout(r,200));}
  for(const p of pages)await p.getByLabel('Velocidade estratégica').selectOption('0');for(const p of pages)await p.getByText('Pausa confirmada',{exact:true}).waitFor();
  const arrived=(await roster(a)).find(x=>x.profile===51);assert(arrived.x===10&&arrived.y===1&&arrived.z===0&&!arrived.between,JSON.stringify(arrived));assert((await roster(b)).every(x=>x.x===9&&x.y===1&&!x.between));
  await a.getByLabel('Mercenário no sector').selectOption('51');await a.getByRole('button',{name:'Entrar no sector',exact:true}).click();await a.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:45000});
  await a.waitForFunction(()=>window.qaState.scene===2&&window.qaState.sectorView?.[0]===10&&window.qaState.sectorView?.[1]===1&&window.qaState.sectorView?.[2]===0);await b.waitForFunction(()=>window.qaState.scene===2&&window.qaState.sectorView===null);
  const final=await state(a);assert(final.world>initial.world);fs.writeFileSync(artifacts+'/npc-follow-final.json',JSON.stringify({route:true,generation:final.generation,world:final.world,initialWorld:initial.world,waits:0,group:own.group,owner:await roster(a),other:await roster(b)}));console.log('PASS original own group followed A9 to A10 and entered, other owner remains A9');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
