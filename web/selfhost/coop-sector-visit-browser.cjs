const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,mode,artifact]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
  const [owner,alice]=await Promise.all([browser.newContext(),browser.newContext()]);
  for(const ctx of [owner,alice])await ctx.addInitScript(()=>{
    const original=WebSocket.prototype.addEventListener,send=WebSocket.prototype.send;
    WebSocket.prototype.addEventListener=function(type,callback,...opts){
      if(type!=='message'||typeof callback!=='function')return original.call(this,type,callback,...opts);
      return original.call(this,type,function(e){
        const d=JSON.parse(e.data);window.qaState=d;if(d.inventory)window.qaInventory=d.inventory;if(d.roster)window.qaRoster=d.roster;
        if(d.projection?.kind==='snapshot')window.qaProjection=d.projection;
        if(d.projection?.kind==='clear')window.qaProjection=null;
        if(window.qaDropSectorReply&&d.sectorVisit?.result==='applied'){window.qaDropSectorReply=false;this.close();return;}
        return callback.call(this,e);
      },...opts);
    };
    WebSocket.prototype.send=function(data){
      if(window.qaTamperSector&&typeof data==='string'){const msg=JSON.parse(data);
        if(msg.op==='sector-visit'){Object.assign(msg.sector,window.qaTamperSector);window.qaTamperSector=null;return send.call(this,JSON.stringify(msg));}}
      return send.call(this,data);
    };
  });
  for(const [ctx,username] of [[owner,'owner'],[alice,'Alice']]){
    assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
  }
  const a=await owner.newPage(),b=await alice.newPage();
  async function enter(page){
    await page.goto(base+'/coop');
    await page.locator('article').filter({has:page.getByRole('heading',{name:'Tactical projection QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();
    await page.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});
    await page.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();
    await page.getByText('Saldo pessoal: $14625 · Tesouraria: $9750',{exact:true}).waitFor();
    await page.waitForFunction(()=>window.qaInventory?.length===19&&!window.qaState?.inventoryPending,{},{timeout:20000});
  }
  const st=p=>p.evaluate(()=>window.qaState);
  const roster=p=>p.evaluate(()=>window.qaRoster);
  const inventory=p=>p.evaluate(()=>window.qaInventory);
  const btn=p=>p.getByRole('button',{name:'Entrar no sector',exact:true});
  const back=p=>p.getByRole('button',{name:'Voltar ao mapa estratégico',exact:true});
  const timings={};
  async function measure(label,action){
   const start=performance.now();await action();timings[label]=Math.round(performance.now()-start);
  }

  await Promise.all([enter(a),enter(b)]);
  if(mode==='restart'){
    const final=JSON.parse(fs.readFileSync(artifact+'/sector-visit-final.json','utf8'));
    assert.equal((await st(a)).scene,1);assert.equal((await st(b)).scene,1);
    assert.deepEqual(await roster(a),final.a);assert.deepEqual(await roster(b),final.b);
    assert.deepEqual(await inventory(a),final.ai);assert.deepEqual(await inventory(b),final.bi);
    console.log('PASS original mapscreen and independent sector groups restored');return;
  }
  const ar=await roster(a),br=await roster(b),ai=await inventory(a),bi=await inventory(b);
  assert.equal((await st(a)).scene,1);assert.equal((await st(b)).scene,1);
  await a.evaluate(()=>window.qaTamperSector={actor:52});
  await btn(a).click();await a.getByText('Sector não autorizado.',{exact:true}).waitFor();
  assert.equal((await st(a)).generation,0);
  await a.evaluate(()=>window.qaDropSectorReply=true);
  await btn(a).click();
  await a.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:45000});
  await enter(a);await a.getByRole('button',{name:'Repetir entrada por confirmar'}).click();
  await a.getByText('Transição de sector confirmada.',{exact:true}).waitFor();
  for(const p of [a,b])await p.waitForFunction(()=>window.qaState.scene===2&&window.qaState.sectorView?.[0]===13&&window.qaState.sectorView?.[1]===2&&window.qaProjection?.sector?.[0]===13,{},{timeout:30000});
  assert.equal((await st(a)).generation,1);assert.deepEqual(await roster(a),ar);assert.deepEqual(await roster(b),br);
  assert.deepEqual(await inventory(a),ai);assert.deepEqual(await inventory(b),bi);
  await measure('leaveSharedSectorMs',async()=>{await back(b).click();await b.getByText('Transição de sector confirmada.',{exact:true}).waitFor();});
  for(const p of [a,b])await p.waitForFunction(()=>window.qaState.scene===1&&window.qaState.generation===2&&window.qaState.sectorView===null);
  await b.getByLabel('Sector destino').fill('C13');await b.getByRole('button',{name:'Planear deslocação'}).click();
  await b.getByText(/Deslocação confirmada. Próximo sector: C13/).waitFor();
  await a.getByLabel('Velocidade estratégica').selectOption('4');await b.getByLabel('Velocidade estratégica').selectOption('2');
  await b.waitForFunction(()=>window.qaRoster?.[0]?.x===13&&window.qaRoster?.[0]?.y===3&&!window.qaRoster[0].between,{},{timeout:90000});
  await a.getByLabel('Velocidade estratégica').selectOption('0');await b.getByLabel('Velocidade estratégica').selectOption('0');
  await a.getByText('Pausa confirmada',{exact:true}).waitFor();await b.getByText('Pausa confirmada',{exact:true}).waitFor();
  const generation=(await st(b)).generation;
  await measure('enterDifferentSectorMs',async()=>{await btn(b).click();await b.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:40000});});
  await b.waitForFunction(()=>window.qaState.scene===2&&window.qaState.sectorView?.[0]===13&&window.qaState.sectorView?.[1]===3);
  await a.waitForFunction(()=>window.qaState.scene===2&&window.qaState.sectorView===null);
  assert.equal((await st(b)).generation,generation+1);
  assert(await back(a).isDisabled(),'Player in another sector has no local tactical authority');
  // Expose the present limitation, not a desired future success. One
  // loaded original tactical world blocks independent peaceful exploration.
  if(process.env.SOURCREAM_COOP_M2_SECTOR_TIMING_QA==='1'){
   assert(await btn(a).isDisabled(),'Current single-world workflow unexpectedly allows parallel entry');
   timings.peerPeacefulEntryBlocked=true;
  }

  assert.deepEqual(await inventory(a),ai);assert.deepEqual(await inventory(b),bi);
  await measure('leaveDifferentSectorMs',async()=>{await back(b).click();await b.getByText('Transição de sector confirmada.',{exact:true}).waitFor();});
  for(const p of [a,b])await p.waitForFunction(g=>window.qaState.scene===1&&window.qaState.generation===g+2,generation);
  const final={a:await roster(a),b:await roster(b),ai:await inventory(a),bi:await inventory(b),generation:generation+2};
  fs.writeFileSync(artifact+'/sector-visit-final.json',JSON.stringify(final));
  if(process.env.SOURCREAM_COOP_M2_SECTOR_TIMING_QA==='1'){fs.writeFileSync(artifact+'/sector-transition-timings.json',JSON.stringify(timings));console.log('Single-world transition timing',JSON.stringify(timings));}
  console.log('PASS original sector entry, exit, transit, second sector with only present owner view, lost reply and private state');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
