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
        if(window.qaDropSquadReply&&d.squad?.result==='applied'){window.qaDropSquadReply=false;this.close();return;}
        return callback.call(this,e);
      },...opts);
    };
    WebSocket.prototype.send=function(data){
      if(window.qaTamperSquad&&typeof data==='string'){const msg=JSON.parse(data);
        if(msg.op==='squad-assign'){Object.assign(msg.squad,window.qaTamperSquad);window.qaTamperSquad=null;return send.call(this,JSON.stringify(msg));}}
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
    await page.waitForFunction(()=>window.qaInventory?.length===38&&!window.qaState?.inventoryPending,{},{timeout:20000});
  }
  const roster=p=>p.evaluate(()=>window.qaRoster);
  const inventory=p=>p.evaluate(()=>window.qaInventory);
  const actor=p=>p.getByLabel('Mercenário a reorganizar');
  const target=p=>p.getByLabel('Grupo próprio de destino');
  const split=p=>p.getByRole('button',{name:'Separar em novo grupo',exact:true});
  const join=p=>p.getByRole('button',{name:'Juntar ao grupo próprio',exact:true});
  if(mode==='after-crash'){
    const saved=JSON.parse(fs.readFileSync(artifact+'/squad-pending.json','utf8'));
    await a.goto(base+'/coop');
    await a.evaluate(async([id,request])=>{
      const account=(await (await fetch('/api/auth/session')).json()).id;
      sessionStorage.setItem('sc13-squad-assign:'+account+':'+id,JSON.stringify(request));
    },[cid,saved]);
  }
  await Promise.all([enter(a),enter(b)]);
  if(mode==='after-crash'){
    const initial=JSON.parse(fs.readFileSync(artifact+'/squad-initial.json','utf8'));
    assert.deepEqual(await roster(a),initial.ar);assert.deepEqual(await roster(b),initial.br);
    assert.deepEqual(await inventory(a),initial.ai);assert.deepEqual(await inventory(b),initial.bi);
    await a.getByRole('button',{name:'Repetir organização por confirmar'}).click();
    await a.getByText('Organização anterior não aplicada.',{exact:true}).waitFor();
    assert.equal(await a.evaluate(()=>window.qaState.generation),initial.gen);
    console.log('PASS abandoned squad intent explicitly retried, original group/inventory intact');return;
  }
  if(mode==='restart'){
    const final=JSON.parse(fs.readFileSync(artifact+'/squad-final.json','utf8'));
    assert.deepEqual(await roster(a),final.a);assert.deepEqual(await roster(b),final.b);
    assert.deepEqual(await inventory(a),final.ai);assert.deepEqual(await inventory(b),final.bi);
    console.log('PASS original independent squads and all pockets restored after restart');return;
  }
  fs.writeFileSync(artifact+'/ready','ready');
  for(let i=0;i<600&&!fs.existsSync(artifact+'/go');i++)await new Promise(r=>setTimeout(r,100));
  assert(fs.existsSync(artifact+'/go'));
  await a.getByLabel('Velocidade estratégica').selectOption('2');
  await b.getByLabel('Velocidade estratégica').selectOption('2');
  for(const p of [a,b])await p.waitForFunction(()=>window.qaRoster?.length===2&&window.qaRoster.every(x=>x.assignment>=0&&x.assignment<20&&x.group>0)&&window.qaState.phase==='paused'&&window.qaState.generation>=1&&window.qaState.selectedSpeed===0,{},{timeout:30000});
  const ar=await roster(a),br=await roster(b),ai=await inventory(a),bi=await inventory(b);
  assert.deepEqual(ar.map(x=>x.profile),[40,51]);assert.deepEqual(br.map(x=>x.profile),[41,52]);
  assert.equal(ar[0].group,ar[1].group);assert.equal(br[0].group,br[1].group);assert.notEqual(ar[0].group,br[0].group);
  const gen=await a.evaluate(()=>window.qaState.generation);
  fs.writeFileSync(artifact+'/squad-initial.json',JSON.stringify({ar,br,ai,bi,gen}));
  await actor(a).selectOption('40');await actor(b).selectOption('41');
  await a.evaluate(()=>window.qaTamperSquad={actor:41,group:31});
  await split(a).click();await a.getByText('Grupo não autorizado.',{exact:true}).waitFor();
  assert.deepEqual(await roster(a),ar);assert.deepEqual(await roster(b),br);
  if(mode==='before-crash'){
    fs.writeFileSync(artifact+'/squad-ready','ready');
    for(let i=0;i<600&&!fs.existsSync(artifact+'/squad-go');i++)await new Promise(r=>setTimeout(r,100));
    assert(fs.existsSync(artifact+'/squad-go'));
    await split(a).click();
    const saved=await a.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-squad-assign:')).map(k=>JSON.parse(sessionStorage.getItem(k))));
    assert.equal(saved.length,1);fs.writeFileSync(artifact+'/squad-pending.json',JSON.stringify(saved[0]));
    await a.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
    console.log('PASS precommit original squad intent interrupted');return;
  }
  await a.evaluate(()=>window.qaDropSquadReply=true);
  await split(a).click();
  await a.getByText('Ligação interrompida. A campanha aguarda o teu regresso.',{exact:true}).waitFor({timeout:30000});
  await enter(a);await a.getByRole('button',{name:'Repetir organização por confirmar'}).click();
  await a.getByText(/Grupo confirmado:/).waitFor();
  await a.waitForFunction(()=>window.qaRoster[0].group!==window.qaRoster[1].group);
  const afterSplit=await roster(a);assert.deepEqual(await roster(b),br);
  assert.deepEqual(await inventory(a),ai);assert.deepEqual(await inventory(b),bi);
  assert.equal(afterSplit[1].group,ar[1].group);
  await actor(a).selectOption('40');await target(a).selectOption('51');
  await a.evaluate(()=>window.qaTamperSquad={target:52});
  await join(a).click();await a.getByText('Grupo não autorizado.',{exact:true}).waitFor();
  assert.deepEqual(await roster(a),afterSplit);
  await join(a).click();await a.getByText(/Grupo confirmado:/).waitFor();
  await a.waitForFunction(()=>window.qaRoster[0].group===window.qaRoster[1].group);
  assert.deepEqual(await roster(a),ar);assert.deepEqual(await roster(b),br);
  const joinedGen=await a.evaluate(()=>window.qaState.generation);
  await b.waitForFunction(g=>window.qaState.generation===g&&!window.qaState.rosterPending&&!window.qaState.inventoryPending,joinedGen,{timeout:30000});
  await b.waitForFunction(g=>window.qaState.generation===g,joinedGen,{timeout:30000});
  await actor(b).selectOption('41');
  await split(b).click();try{await b.getByText(/Grupo confirmado:/).waitFor();}catch(e){console.log('Public group result after B split',await b.locator('#squad-result').textContent(),await b.evaluate(()=>({generation:window.qaState.generation,phase:window.qaState.phase,roster:window.qaRoster.map(m=>[m.profile,m.assignment,m.group])})));throw e;}
  await b.waitForFunction(()=>window.qaRoster[0].group!==window.qaRoster[1].group);
  const final={a:await roster(a),b:await roster(b),ai:await inventory(a),bi:await inventory(b)};
  assert.deepEqual(final.a,ar);assert.deepEqual(final.ai,ai);assert.deepEqual(final.bi,bi);
  assert.equal(final.b[1].group,br[1].group);assert.notEqual(final.b[0].group,br[0].group);
  assert.equal(await b.evaluate(()=>window.qaState.generation),gen+3);
  fs.writeFileSync(artifact+'/squad-final.json',JSON.stringify(final));
  console.log('PASS original MERC arrivals, own squad split/join, cross-owner denied, lost reply/explicit retry, other items and owners unchanged');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
