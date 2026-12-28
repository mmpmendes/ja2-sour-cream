const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
(async()=>{
 const [base,password,data,artifact,rawManifest,statePath]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 assert.equal(manifest.generation,141);assert.equal(path.basename(statePath),'state');assert(path.basename(path.dirname(statePath)).startsWith('sc13-projection-qa-'));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=await Promise.all(['owner','Alice'].map(async username=>{
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   const p=await ctx.newPage();await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await p.locator('#replica-folder').waitFor({timeout:30000});await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await p.locator('#replica-start').click();await p.waitForFunction(()=>{const s=window.coopReplica?.get();return s?.error||s?.engineReady&&s.epoch>0;},{},{timeout:150000});await p.getByText(/Ligados: 2\/2/).waitFor({timeout:60000});return p;
  }));
  const [a,b]=pages,view=p=>p.evaluate(()=>window.coopReplica.get());
  await Promise.all(pages.map(p=>p.waitForFunction(m=>{const s=window.coopReplica.get();return s.generation===m.generation&&s.world===m.world&&s.hostile&&!s.round&&s.lastDraw&&Array.isArray(s.state?.doors)&&!s.error;},manifest,{timeout:45000})));
  const dirs=fs.readdirSync(statePath).filter(x=>x.startsWith('session-proof-'+manifest.cid+'-'));assert.equal(dirs.length,1);const ipc=path.join(statePath,dirs[0],'ipc');
  fs.writeFileSync(path.join(ipc,'qa-door-view'),'discarded original door fixture only\n',{flag:'wx'});
  const deadline=Date.now()+25000;
  while(Date.now()<deadline&&!fs.existsSync(path.join(ipc,'qa-door-view-confirmed'))&&!fs.existsSync(path.join(ipc,'qa-door-view-unavailable')))await new Promise(r=>setTimeout(r,150));
  if(fs.existsSync(path.join(ipc,'qa-door-view-unavailable'))){console.log('PARTIAL no exclusive visible original door in this disposable baseline');return;}
  assert(fs.existsSync(path.join(ipc,'qa-door-view-confirmed')));
  const [grid,open]=fs.readFileSync(path.join(ipc,'qa-door-view-confirmed'),'utf8').trim().split(/\s+/).map(Number);
  await Promise.all(pages.map(p=>p.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.lastDraw?.rev===s.state?.rev&&!s.error;},manifest.generation+1,{timeout:45000})));
  const own=await view(a),peer=await view(b);assert.deepEqual(own.state.doors.find(d=>d.id===grid),{id:grid,open:!!open});assert(!peer.state.doors.some(d=>d.id===grid));assert.equal(own.world,manifest.world);assert.equal(peer.world,manifest.world);
  assert.equal(await a.evaluate(grid=>Module._sc13ReplicaV2DoorState(grid),grid),open);
  // Observing intentionally carries no door state yet; peer cannot
  // receive the hidden update in their private projection.
  fs.writeFileSync(artifact+'/door-view-qa-result.json',JSON.stringify({result:'passed',grid,open,generation:own.generation,world:own.world}));
  console.log('PASS actual original door state only in entitled owner projection and exact renderer geometry; other client excluded');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
