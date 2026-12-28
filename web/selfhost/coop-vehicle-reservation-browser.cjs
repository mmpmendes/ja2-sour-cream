const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const [base,password,data,artifact,rawManifest,qaRoot]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 assert(qaRoot&&path.basename(qaRoot)==='state'&&path.basename(path.dirname(qaRoot)).startsWith('sc13-projection-qa-'));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const peers=[];
  for(const [index,username] of ['owner','Alice'].entries()){
   const ctx=await browser.newContext({viewport:{width:1080,height:840}}),auth=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});assert.equal(auth.status(),200);
   const p={ctx,id:(await auth.json()).id,page:await ctx.newPage(),slot:index+1,latest:null};
   p.page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(Number.isInteger(d.generation))p.latest=d;}catch{}}));peers.push(p);
  }
  const [a,b]=peers;
  const all=async(predicate,timeout=60000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(peers.some(p=>p.latest?.phase==='failed'))throw Error('original worker failed');const r=await predicate();if(r)return r;await sleep(150);}throw Error('timed out waiting for original vehicle UI');};
  const lobby=async p=>{p.latest=null;await p.page.goto(base+'/coop');await p.page.locator('article').filter({has:p.page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();};
  const header=p=>({Origin:base,'X-SourCream-Sync':'1','X-SourCream-Account':p.id});
  const get=async(p,part)=>{const r=await p.ctx.request.get(base+'/api/coop/campaigns/'+manifest.cid+part,{headers:header(p)});assert.equal(r.status(),200);return r.json();};
  const wallets=()=>Promise.all(peers.map(p=>get(p,'/economy')));
  const stable=async(g)=>all(()=>peers.every(p=>p.latest?.phase==='paused'&&p.latest.paused&&p.latest.online===2&&p.latest.generation===g&&p.latest.vehicles&&p.latest.manualReady)?a.latest:null);
  await Promise.all(peers.map(lobby));await stable(manifest.generation);
  assert(peers.every(p=>p.latest.scene===1&&p.latest.vehicles.offers.length===0));
  const before=await wallets();const dirs=fs.readdirSync(qaRoot).filter(n=>n.startsWith('session-proof-'+manifest.cid+'-')&&fs.existsSync(path.join(qaRoot,n,'ipc','vehicle-catalogue')));assert.equal(dirs.length,1);
  // Only test-local marker, not a network command; actual fixture is an
  // isolated baseline. Original native catalogue discovers the vehicle.
  fs.writeFileSync(path.join(qaRoot,dirs[0],'ipc','qa-vehicle'),'test\n',{flag:'wx'});
  let generation=manifest.generation+1;await stable(generation);
  const getVehicle=p=>p.latest.vehicles.offers.find(v=>v.type===1);
  assert(peers.every(p=>getVehicle(p)?.canReserve&&getVehicle(p).owner===0&&getVehicle(p).occupied===0&&getVehicle(p).x===9&&getVehicle(p).y===1));
  assert.deepEqual(await a.page.locator('#vehicle-list').locator('option').allTextContents(),['Hummer · A9']);
  const id=getVehicle(a).id,baseline=generation;
  const missing=await a.ctx.request.post(base+'/api/coop/campaigns/'+manifest.cid+'/vehicle-reservation',{headers:header(a),data:{epoch:a.latest.epoch,generation,catalogueRev:a.latest.vehicles.revision,requestId:require('node:crypto').randomUUID().replaceAll('-',''),vehicle:id}});
  assert.equal(missing.status(),400);
  const spoof=await a.ctx.request.post(base+'/api/coop/campaigns/'+manifest.cid+'/vehicle-reservation',{headers:header(b),data:{epoch:a.latest.epoch,generation,catalogueRev:a.latest.vehicles.revision,requestId:require('node:crypto').randomUUID().replaceAll('-',''),vehicle:id,acquire:true}});
  assert.equal(spoof.status(),403);
  // Lose the real HTTP result after it has committed. The UI retains the
  // exact request and the peer sees the reservation.
  let lost=null;
  await a.page.route('**/vehicle-reservation',async route=>{lost=route.request().postDataJSON();await route.fetch();await route.abort();},{times:1});
  await a.page.getByRole('button',{name:'Reservar veículo',exact:true}).click();
  generation++;await stable(generation);assert(getVehicle(a).owner===1&&getVehicle(b).owner===1);
  assert(await b.page.getByRole('button',{name:'Reservar veículo',exact:true}).isDisabled());assert(await b.page.getByRole('button',{name:'Libertar reserva',exact:true}).isDisabled());
  await a.page.getByRole('button',{name:'Repetir reserva por confirmar',exact:true}).waitFor();await a.page.getByRole('button',{name:'Repetir reserva por confirmar',exact:true}).click();
  await a.page.locator('#vehicle-result').getByText('Reserva confirmada.',{exact:true}).waitFor();await stable(generation);assert(lost);
  const forged=async(p,acquire)=>{const s=p.latest;const r=await p.ctx.request.post(base+'/api/coop/campaigns/'+manifest.cid+'/vehicle-reservation',{headers:header(p),data:{epoch:s.epoch,generation:s.generation,catalogueRev:s.vehicles.revision,requestId:require('node:crypto').randomUUID().replaceAll('-',''),vehicle:id,acquire}});assert.equal(r.status(),200);return (await r.json()).result;};
  assert.equal(await forged(b,true),'reserved-by-peer');assert.equal(await forged(b,false),'forbidden');assert.equal(a.latest.generation,generation);
  await a.page.locator('#manual-name').fill('Reserva original do Hummer');await a.page.locator('#manual-save').click();await a.page.locator('#manual-result').getByText('Campanha guardada.',{exact:true}).waitFor();
  const saved=(await get(a,'/manual-saves')).saves.find(x=>x.name==='Reserva original do Hummer');assert(saved?.compatible&&saved.generation===generation);
  await a.page.getByRole('button',{name:'Libertar reserva',exact:true}).click();await a.page.locator('#vehicle-result').getByText('Reserva libertada.',{exact:true}).waitFor();generation++;await stable(generation);
  assert(peers.every(p=>getVehicle(p).owner===0&&getVehicle(p).canReserve));
  await b.page.getByRole('button',{name:'Reservar veículo',exact:true}).click();await b.page.locator('#vehicle-result').getByText('Reserva confirmada.',{exact:true}).waitFor();generation++;await stable(generation);assert(peers.every(p=>getVehicle(p).owner===2));
  await a.page.locator('#manual-select').selectOption(saved.id);await a.page.locator('#manual-propose').click();
  await Promise.all(peers.map(p=>p.page.locator('#manual-yes').waitFor({state:'visible'})));await a.page.locator('#manual-yes').click();
  assert.equal(getVehicle(a).owner,2);
  await b.page.locator('#manual-yes').click();
  const applied=await all(async()=>{const s=await get(a,'/manual-saves');return s.ballots.find(x=>x.status==='applied'&&x.resultGeneration===generation+1);});
  generation=applied.resultGeneration;await sleep(2000);await Promise.all(peers.map(lobby));await stable(generation);
  assert(peers.every(p=>getVehicle(p).owner===1));assert(await a.page.getByRole('button',{name:'Libertar reserva',exact:true}).isEnabled());
  const after=await wallets();assert.deepEqual(after.map(w=>[w.personal,w.treasury]),before.map(w=>[w.personal,w.treasury]));assert(peers.every(p=>p.latest.world===manifest.world));
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation,epoch:a.latest.epoch,world:manifest.world,vehicle:id,baseline,owner:1,initialWallet:before.map(w=>w.personal),wallet:after.map(w=>w.personal),treasury:after[0].treasury,savedId:saved.id}));
  console.log('PASS original Hummer catalogue, exclusive reservation, lost-response replay, release/peer guards and unanimous manual restore, no money or clock change');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
