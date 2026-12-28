const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 assert([178,181].includes(manifest.generation));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  async function load(p){
   await p.locator('#replica-folder').waitFor({timeout:30000});
   await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});
   await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});
   await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});
   await p.locator('#replica-start').click();
   await p.waitForFunction(()=>{const s=window.coopReplica?.get();return s?.error||s?.engineReady&&s.epoch>0;},{},{timeout:150000});
  }
  async function ready(p){await p.getByText(/Ligados: 2\/2/).waitFor({timeout:60000});
   await p.waitForFunction(m=>{const s=window.coopReplica.get();return s?.error||s.generation===m.generation&&s.world===m.world&&s.hostile&&!s.round&&s.lastDraw&&s.lastDraw.rev===s.state?.rev&&Array.isArray(s.state?.rooms);},manifest,{timeout:60000});
   const s=await p.evaluate(()=>window.coopReplica.get());assert(!s.error,s.error);return s;
  }
  const pages=await Promise.all(['owner','Alice'].map(async username=>{
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   const p=await ctx.newPage();await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await load(p);return p;
  }));
  const [a,b]=pages,[own,peer]=await Promise.all(pages.map(ready));
  const ra=own.state.rooms,rb=peer.state.rooms,exclusive=ra.filter(r=>!rb.includes(r));
  assert(ra.length>0,'own original visible room absent');
  assert(exclusive.length>0,'no exclusive original own room in this campaign snapshot');
  async function geometry(p,rooms,expected){
   for(const room of rooms)assert.equal(await p.evaluate(room=>Module._sc13ReplicaV2RoomState(room),room),expected);
  }
  await geometry(a,ra,1);await geometry(b,rb,1);await geometry(b,exclusive,0);
  await a.locator('#canvas').screenshot({path:artifact+'/room-own.png'});await b.locator('#canvas').screenshot({path:artifact+'/room-peer.png'});
  // Switch perspective: no private room authority in the spectator
  // contract, no synthetic FOV, original local roof restored.
  await a.locator('#replica-observe').selectOption('2');
  await a.waitForFunction(()=>{const s=window.coopReplica.get();return s.error||s.observeSlot===2&&s.lastDraw?.observed===2;},{},{timeout:30000});
  let s=await a.evaluate(()=>window.coopReplica.get());assert(!s.error,s.error);assert(!('rooms' in s.observedFrame));
  await geometry(a,exclusive,0);
  await a.locator('#replica-observe').selectOption('0');
  await a.waitForFunction(()=>{const s=window.coopReplica.get();return s.error||s.observeSlot===0&&s.lastDraw?.observed===0&&s.lastDraw.rev===s.state?.rev;},{},{timeout:30000});
  s=await a.evaluate(()=>window.coopReplica.get());assert(!s.error,s.error);await geometry(a,ra,1);await geometry(b,exclusive,0);
  // A fresh renderer at the exact same original native checkpoint
  // must reveal the same authorized room set, not infer it from actors.
  await a.reload();await load(a);const again=await ready(a);
  assert.deepEqual(again.state.rooms,ra);await geometry(a,ra,1);await geometry(b,exclusive,0);
  await a.locator('#canvas').screenshot({path:artifact+'/room-own-reconnect.png'});
  assert.equal(again.generation,manifest.generation);assert.equal(again.world,manifest.world);
  fs.writeFileSync(artifact+'/room-view-result.json',JSON.stringify({result:'passed',generation:again.generation,roomCount:ra.length,peerCount:rb.length,exclusiveCount:exclusive.length}));
  console.log('PASS authorized rooms, independent peer roof, spectator reset, own restoration and fresh renderer at unchanged native checkpoint');
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exit(1)});
