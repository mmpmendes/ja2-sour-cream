const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=[];for(const [i,username] of ['owner','Alice'].entries()){
   const ctx=await browser.newContext({viewport:{width:1440,height:900}});
   assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   const page=await ctx.newPage();page.on('pageerror',e=>console.log('Layout page error',i,e.message));pages.push(page);
  }
  // Boot independently; a slow file import in one context is not a
  // presence failure in the other. Touch and narrow viewport are emulated.
  await Promise.all(pages.map(async (page,i)=>{
   const log=stage=>console.log('Layout boot',i,stage);
   try{
    await page.goto(base+'/coop');log('lobby');
    await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();log('replica');
    if(process.env.SC13_SHORTCUTS_CASE==='1'){
     await page.locator('#replica-shortcuts summary').click();
     const team=page.locator('#shortcut-team'),crouch=page.locator('#shortcut-crouch'),status=page.locator('#replica-shortcut-status');
     assert.equal(await team.inputValue(),'=');assert.equal(await crouch.inputValue(),'c');
     if(i===0){
      await team.selectOption('c');assert.equal(await team.inputValue(),'=');assert.match(await status.textContent(),/Conflito/);
      await team.selectOption('shift+q');assert.equal(await team.inputValue(),'shift+q');assert.match(await status.textContent(),/guardado/);
      await page.reload();await page.locator('#replica-shortcuts summary').click();assert.equal(await team.inputValue(),'shift+q');
     }
     await page.locator('#replica-shortcuts summary').click();
    }
    await page.locator('#replica-folder').waitFor({timeout:30000});
    await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});log('folder ready');
    await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});log('files selected');
    await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});log('import ready');
    await page.locator('#replica-start').click();log('renderer start');
    await page.waitForFunction(()=>{const s=window.coopReplica?.get();return !!s&&(!!s.lastDraw||!!s.error);},{},{timeout:180000});
    const diagnostic=await page.evaluate(()=>({status:document.querySelector('#replica-status')?.textContent,error:window.coopReplica.get().error,lastDraw:window.coopReplica.get().lastDraw,view:window.coopReplica.get().view}));
    console.log('Layout launch',i,JSON.stringify(diagnostic));assert(!diagnostic.error,JSON.stringify(diagnostic));
   }catch(e){console.log('Layout startup failure',i,await page.evaluate(()=>({status:document.querySelector('#replica-status')?.textContent,error:window.coopReplica?.get()?.error,view:window.coopReplica?.get()?.view})).catch(()=>null));await page.screenshot({path:artifact+'/failure-'+i+'.png',fullPage:false}).catch(()=>{});throw e;}
  }));
  for(const [i,page] of pages.entries()){
   try{await page.getByText(/Ligados: 2\/2/).waitFor({timeout:60000});}
   catch(e){console.log('Layout presence failure',i,await page.evaluate(()=>({status:document.querySelector('#replica-status')?.textContent,error:window.coopReplica?.get()?.error})));await page.screenshot({path:artifact+'/failure-'+i+'.png',fullPage:false});throw e;}
  }
  if(process.env.SC13_ORIGINAL_COVER_CASE==='1'){
   // Isolated math/graphics trial only. No live endpoint and no game action.
   const proof=[];
   for(const [i,page] of pages.entries()){
    const s=await page.evaluate(()=>window.coopReplica.get()),path=artifact+'/qa-cover-'+(i+1);
    const deadline=Date.now()+15000;while(!fs.existsSync(path)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,100));
    const [header,...lines]=fs.readFileSync(path,'utf8').trim().split('\n'),[kind,...fields]=header.split(' '),[slot,profile,save,world,x,y,z,center,radius,contacts,count,micros]=fields.map(Number);
    assert.equal(kind,'qa-cover-1');assert.equal(slot,s.view);assert.equal(profile,s.profile);
    assert.equal(world,manifest.world);assert.deepEqual([x,y,z],s.state.sector);
    assert.equal(center,s.state.actors.find(a=>a.owner===slot&&a.id===profile).grid);assert.equal(radius,4);
    assert.equal(contacts,s.state.actors.filter(a=>a.owner===0&&a.team===1).length);
    assert(count>=0&&count<=81&&micros>=0);assert.equal(count===0,contacts===0);
    const tiles=lines.map(r=>{const [grid,colour]=r.split(' ').map(Number);assert(Number.isInteger(colour)&&colour>=1&&colour<=5);return {grid,colour};});
    assert.equal(tiles.length,count);
    const result=await page.evaluate(async({tiles,center,radius,profile})=>{
     const {encodeFrame,encodeColourOverlayFrame}=await import('/coop/projection.mjs'),c=window.coopReplica.get(),s=c.state,fs=Module.FS,canvas=Module.canvas;
     let seq=c.lastDraw.seq;
     const context={epoch:c.epoch,generation:c.generation},base=()=>encodeFrame(s,c.profile,c.view,++seq,c.camera.x,c.camera.y,profile);
     const draw=frame=>{
      fs.writeFile('/sc13-v2-frame',frame);
      if(Module._sc13ReplicaV2Draw()!==1||fs.analyzePath('/sc13-v2-error').exists)throw Error('cover render rejected');
      const [header,...rows]=fs.readFile('/sc13-v2-ack',{encoding:'utf8'}).trim().split('\n');
      return {counts:header.split(' ').map(Number).slice(3),actors:rows.filter(r=>r.startsWith('A ')||r.startsWith('G ')),colours:rows.filter(r=>r.startsWith('C ')).map(r=>r.split(' ').slice(1).map(Number)),picture:canvas.toDataURL('image/png')};
     };
     const initial=draw(base()),normal=draw(base());
     const overlay={...context,view:c.view,profile,rev:s.rev,sector:s.sector,mode:'cover',center,radius,tiles};
     const shown=tiles.length?draw(encodeColourOverlayFrame(s,c.profile,c.view,++seq,c.camera.x,c.camera.y,profile,context,overlay)):normal,clear=draw(base());
     // Combat backgrounds may animate between draws. Prove that every
     // pixel changed by the overlay is restored, not just its bookkeeping.
     async function pixels(frame){
      const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(frame.picture.split(',')[1]),c=>c.charCodeAt(0))],{type:'image/png'}));
      const off=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=off.getContext('2d');ctx.drawImage(bitmap,0,0);
      const data=ctx.getImageData(0,0,bitmap.width,bitmap.height).data;bitmap.close();return data;
     }
     const [a,b,d]=await Promise.all([normal,shown,clear].map(pixels));
     let changed=0,residual=0;
     for(let i=0;i<a.length;i+=4){
      if(a[i]===b[i]&&a[i+1]===b[i+1]&&a[i+2]===b[i+2]&&a[i+3]===b[i+3])continue;
      changed++;
      if(a[i]!==d[i]||a[i+1]!==d[i+1]||a[i+2]!==d[i+2]||a[i+3]!==d[i+3])residual++;
     }
     return {initial,normal,shown,clear,changed,residual,generation:c.generation,world:c.world,request:c.request};
    },{tiles,center,radius,profile});
    assert.equal(result.generation,manifest.generation);assert.equal(result.world,manifest.world);assert(!result.request);
    assert.deepEqual(result.normal.counts,result.shown.counts);assert.deepEqual(result.normal.actors,result.shown.actors);
    assert.equal(result.shown.colours.length,tiles.length);assert.deepEqual(result.clear.colours,[]);
    if(count)assert.notEqual(result.normal.picture,result.shown.picture);
    for(const name of ["initial","normal","shown","clear"])fs.writeFileSync(artifact+"/cover-"+slot+"-"+name+".png",Buffer.from(result[name].picture.split(",")[1],"base64"));
    assert.equal(result.residual,0,"cover renderer left changed overlay pixels");assert.equal(result.changed>0,count>0);
    proof.push({slot,profile,contacts,count,micros,pixelsRestored:result.changed});
    if(count)fs.writeFileSync(artifact+'/view-'+slot+'-actual-original-cover.png',Buffer.from(result.shown.picture.split(',')[1],'base64'));
    if(process.env.SC13_LOCAL_COVER_PROOF==='1'){
     const local=await page.evaluate(async({tiles,center,profile,slot})=>{
      const {encodeFrame}=await import('/coop/projection.mjs'),c=window.coopReplica.get(),s=c.state,fs=Module.FS;
      let seq=c.lastDraw.seq+10;
      const draw=state=>{
       fs.writeFile('/sc13-v2-frame',encodeFrame(state,c.profile,c.view,++seq,c.camera.x,c.camera.y,profile));
       if(Module._sc13ReplicaV2Draw()!==1||fs.analyzePath('/sc13-v2-error').exists)throw Error('local cover frame rejected');
       return fs.readFile('/sc13-v2-ack',{encoding:'utf8'}).trim().split('\n').filter(r=>r.startsWith('A ')||r.startsWith('G '));
      };
      const compute=()=>tiles.map(t=>Module._sc13ReplicaV2KnownTileCover(profile,t.grid,6));
      const original=draw(s),first=compute(),second=compute();
      const foreign=profile===51?52:51,denied=[Module._sc13ReplicaV2KnownTileCover(foreign,center,6),Module._sc13ReplicaV2KnownTileCover(profile,-1,6),Module._sc13ReplicaV2KnownTileCover(profile,center,255)];
      const ordinary=draw(s),without={...s,actors:s.actors.filter(a=>a.owner!==0||a.team!==1)};
      draw(without);const removed=compute(),noContact=Module._sc13ReplicaV2KnownTileCover(profile,center,6);
      const restored=draw(s),again=compute();draw(s);
      return {first,second,removed,noContact,again,denied,original,ordinary,restored,generation:c.generation,world:c.world,request:c.request};
     },{tiles,center,profile,slot});
     assert.equal(local.generation,manifest.generation);assert.equal(local.world,manifest.world);assert(!local.request);
     assert.deepEqual(local.denied,[0,0,0]);assert.deepEqual(local.original,local.ordinary);assert.deepEqual(local.original,local.restored);
     assert.equal(local.noContact,0);assert(local.removed.every(c=>c===0));
     assert.deepEqual(local.first,local.second);assert.deepEqual(local.first,local.again);
     assert(local.first.every(c=>c>=1&&c<=5));
     const matches=local.first.filter((colour,i)=>colour===tiles[i].colour).length;
     proof.at(-1).localMatches=matches;proof.at(-1).localTotal=tiles.length;
     proof.at(-1).localRepeatAndRemoval=true;
     console.log('Local cover QA (not exact native parity)',slot,matches,'of',tiles.length);
    }

   }
   assert(proof.some(p=>p.contacts>0&&p.count>0)&&proof.some(p=>p.contacts===0&&p.count===0));
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,world:manifest.world,originalCover:proof}));
   console.log('PASS isolated original coverage computation and rendering; no colours with no contacts',JSON.stringify(proof));return;
  }
  if(process.env.SC13_RADAR_UI_CASE==='1'){
   const get=p=>p.evaluate(()=>window.coopReplica.get()),initial=await Promise.all(pages.map(get)),results=[];
   assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&!s.error));
   for(const [i,page] of pages.entries()){
    const s=await get(page),peer=pages[1-i],peerBefore=await get(peer),toggle=page.locator('#replica-radar-toggle'),radar=page.locator('#replica-radar');
    await toggle.waitFor();assert(await toggle.isEnabled()&&await radar.isHidden());
    await toggle.click();await radar.waitFor();
    await page.waitForFunction(()=>{const c=document.querySelector('#replica-radar'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;return d.some((v,i)=>i%4!==3&&v>30);},{},{timeout:12000});
    const colours=await radar.evaluate(c=>{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data,set=new Set();for(let i=0;i<d.length;i+=4)set.add(d.slice(i,i+4).join(','));return set.size;});
    assert(colours>10,'original radar artwork is empty');
    await page.screenshot({path:artifact+'/radar-'+s.view+'.png',fullPage:false});
    // Radar is independent of the existing local LOS overlay, and both
    // are read-only. Verify composition at the owned actor's actual view.
    const canvas=page.locator('#canvas');await canvas.scrollIntoViewIfNeeded();
    const pos=await page.evaluate(()=>{const v=window.coopReplica.get(),a=v.state.actors.find(x=>x.owner===v.view&&x.id===v.selectedProfile),n=Module._sc13ReplicaV2GridScreen(a.grid),c=Module.canvas,r=c.getBoundingClientRect();return n<0?null:{x:r.left+(n>>>16)*r.width/c.width,y:r.top+(n&65535)*r.height/c.height};});
    assert(pos);await canvas.focus();await page.mouse.move(pos.x,pos.y);await page.keyboard.down('End');
    await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles>0,{},{timeout:12000});
    assert(await radar.isVisible());await page.keyboard.up('End');
    await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles===0);
    const before=await get(page);
    for(const point of [[.25,.25],[.7,.7],[.5,.5]]){
     const box=await radar.boundingBox();await page.mouse.click(box.x+box.width*point[0],box.y+box.height*point[1]);await new Promise(r=>setTimeout(r,200));
     if(JSON.stringify((await get(page)).camera)!==JSON.stringify(before.camera))break;
    }
    const after=await get(page),peerAfter=await get(peer);
    assert.notDeepEqual(after.camera,before.camera,'radar did not pan this client');
    assert.deepEqual(peerAfter.camera,peerBefore.camera,'radar pan changed other client');
    assert.equal(after.generation,s.generation);assert.equal(after.world,s.world);assert(!after.request&&!after.lastCommand);
    assert.deepEqual(after.state.actors,s.state.actors);assert.deepEqual(after.state.privates,s.state.privates);
    await toggle.click();assert(await radar.isHidden());
    await page.setViewportSize({width:390,height:844});await toggle.scrollIntoViewIfNeeded();await toggle.click();await radar.waitFor();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'radar mobile overflow');
    await page.screenshot({path:artifact+'/radar-mobile-'+s.view+'.png',fullPage:false});
    await toggle.click();assert(await radar.isHidden());await page.setViewportSize({width:1440,height:900});
    const observe=page.locator('#replica-observe');
    let observation=false;
    if(await observe.isVisible()){
     await observe.selectOption(String(initial[1-i].view));
     await page.waitForFunction(()=>window.coopReplica.get().observeSlot!==0&&window.coopReplica.get().lastDraw?.observed!==0);
     await toggle.click();await radar.waitFor();
     await page.waitForFunction(()=>{const c=document.querySelector('#replica-radar'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;return d.some((v,i)=>i%4!==3&&v>30);},{},{timeout:12000});
     const observedBefore=await get(page),otherBefore=await get(peer);
     for(const point of [[.73,.62],[.25,.25],[.5,.5]]){
      const box=await radar.boundingBox();await page.mouse.click(box.x+box.width*point[0],box.y+box.height*point[1]);await new Promise(r=>setTimeout(r,200));
      if(JSON.stringify((await get(page)).observeCamera)!==JSON.stringify(observedBefore.observeCamera))break;
     }
     const observedAfter=await get(page);assert.notDeepEqual(observedAfter.observeCamera,observedBefore.observeCamera);
     assert.deepEqual(observedAfter.camera,observedBefore.camera);assert.deepEqual((await get(peer)).camera,otherBefore.camera);
     assert(!observedAfter.request&&!observedAfter.lastCommand);assert.equal(observedAfter.generation,s.generation);
     await toggle.click();await observe.selectOption('0');
     await page.waitForFunction(()=>window.coopReplica.get().observeSlot===0&&window.coopReplica.get().lastDraw?.observed===0);
     observation=true;
    }
    results.push({view:s.view,colours,before:before.camera,after:after.camera,observation,admittedHostile:s.state.actors.filter(a=>a.owner===0&&(a.team===1||a.team===2)).length});
   }
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,world:manifest.world,radarUI:results}));
   console.log('PASS original local radar artwork and independent camera navigation, no campaign action',JSON.stringify(results));return;
  }
  if(process.env.SC13_PATH_UI_CASE==='1'){
   const get=p=>p.evaluate(()=>window.coopReplica.get()),initial=await Promise.all(pages.map(get)),results=[];
   assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&!s.error));
   for(const [i,page] of pages.entries()){
    const s=initial[i],button=page.locator('#replica-path'),canvas=page.locator('#canvas');
    if(s.round&&s.round.owner!==s.view){assert(await button.isDisabled());continue;}
    await button.waitFor();assert(await button.isEnabled());
    await canvas.scrollIntoViewIfNeeded();
    const candidate=await page.evaluate(async()=>{
     const v=window.coopReplica.get(),id=(await(await fetch('/api/auth/session')).json()).id;
     const q='/api/coop/campaigns/'+location.pathname.split('/').at(-1)+'/sight/'+v.selectedProfile+'?epoch='+v.epoch+'&generation='+v.generation+'&revision='+v.state.rev;
     let response;for(let i=0;i<40;i++){response=await fetch(q,{headers:{'X-SourCream-Account':id,'X-SourCream-Sync':'1'}});if(response.status!==202)break;await new Promise(r=>setTimeout(r,150));}
     if(!response.ok)return null;
     const a=await response.json(),{localPathTiles}=await import('/coop/projection.mjs'),visible=(g,r)=>Module._sc13ReplicaV2KnownTileSight(v.selectedProfile,g,r);
     const foreign=v.state.actors.find(x=>x.owner!==v.view&&x.owner>0);if(foreign&&(Module._sc13ReplicaV2KnownPath(foreign.id,a.center,4,0)!==0||Module._sc13ReplicaV2PathAP()!==-1))throw Error('foreign preview permitted');
     const stealth=Number(v.state.privates.find(p=>p.profile===v.selectedProfile)?.condition?.stealth===true);
     for(const t of a.cells){
      const n=Module._sc13ReplicaV2KnownPath(v.selectedProfile,t.grid,4,stealth);
      if(!n||n>32)continue;const route=Array.from({length:n},(_,i)=>Module._sc13ReplicaV2PathGrid(i));
      const tiles=localPathTiles(a.center,t.grid,4,route,a.cells,visible),xy=Module._sc13ReplicaV2GridScreen(t.grid);
      if(tiles.length<2||xy<0)continue;
      const c=Module.canvas,r=c.getBoundingClientRect();
      const ap=Module._sc13ReplicaV2PathAP();if(!Number.isInteger(ap)||ap<=0)continue;
      return {grid:t.grid,tiles:tiles.length,ap,x:r.left+(xy>>>16)*r.width/c.width,y:r.top+(xy&65535)*r.height/c.height};
     }
     return null;
    });
    assert(candidate,'no short observed path candidate for own selected actor');
    await button.click();await canvas.scrollIntoViewIfNeeded();await canvas.focus();await page.mouse.move(candidate.x,candidate.y);
    await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.overlayMode==='path'&&window.coopReplica.get().lastDraw?.sightTiles>0,{},{timeout:12000});
    const shown=await get(page);assert.equal(shown.lastDraw.sightTiles,candidate.tiles);assert.equal(shown.generation,s.generation);assert.equal(shown.world,s.world);
    assert.equal(await button.getAttribute('aria-pressed'),'true');
    assert.equal(shown.lastDraw.pathAP,s.round?candidate.ap:null);
    if(s.round)assert((await page.locator('#replica-sight-status').textContent()).includes(`~${candidate.ap} PA /`));
    await page.screenshot({path:artifact+'/path-preview-'+s.view+'.png',fullPage:false});
    await page.mouse.click(candidate.x,candidate.y);const after=await get(page);assert.equal(after.generation,s.generation);assert(!after.request&&!after.lastCommand);
    await page.keyboard.press('Escape');await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles===0);
    assert.equal(await button.getAttribute('aria-pressed'),'false');
    const observe=page.locator('#replica-observe');
    if(await observe.isVisible()){
     await observe.selectOption(String(initial[1-i].view));
     await page.waitForFunction(()=>window.coopReplica.get().observeSlot!==0&&window.coopReplica.get().lastDraw?.observed!==0);
     assert(await button.isHidden());await observe.selectOption('0');
     await page.waitForFunction(()=>window.coopReplica.get().observeSlot===0&&window.coopReplica.get().lastDraw?.observed===0);
    }
    await page.setViewportSize({width:390,height:844});await button.scrollIntoViewIfNeeded();
    assert(await button.isVisible()&&await button.isEnabled());
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'mobile path controls overflow');
    await page.screenshot({path:artifact+'/path-preview-mobile-'+s.view+'.png',fullPage:false});
    const end=await get(page);assert.deepEqual(end.state.actors,s.state.actors);assert.deepEqual(end.state.privates,s.state.privates);assert.equal(end.world,s.world);assert.equal(end.generation,s.generation);
    results.push({view:s.view,profile:s.selectedProfile,route:candidate.tiles,ap:s.round?candidate.ap:null,mobile:true});
   }
   assert(results.length>0);
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,world:manifest.world,pathUI:results}));
   console.log('PASS local original path preview, observed cells only, click/escape no campaign change',JSON.stringify(results));return;
  }
  if(process.env.SC13_LOOK_UI_CASE==='1'){
   const initial=await Promise.all(pages.map(p=>p.evaluate(()=>window.coopReplica.get())));
   assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&s.hostile&&!s.error));
   const combat=!!initial[0].round,slot=combat?initial[0].round.owner:2;assert(slot===1||slot===2);
   const get=p=>p.evaluate(()=>window.coopReplica.get()),page=pages[slot-1],peer=pages[2-slot],before=initial[slot-1];
   const actor=before.state.privates.filter(p=>p.life>=55&&p.condition?.available&&(!combat||p.ap>=5)).map(p=>before.state.actors.find(a=>a.owner===slot&&a.id===p.profile)).find(a=>a&&(a.height===6||a.height===3));assert(actor);
   if(combat){
    const other=await get(peer);assert(await peer.locator('#replica-look').isDisabled());
    await peer.evaluate(k=>window.coopReplica.queueCommand('combat-look',k),{grid:other.state.actors.find(a=>a.owner===other.view).grid,turnEncounter:other.round.encounter,turnRound:other.round.round,turnIndex:other.round.index,turnGeneration:other.generation,turnInterrupt:other.round.interrupt});
    await peer.waitForFunction(()=>window.coopReplica.get().lastCommand?.result==='forbidden');assert.equal((await get(peer)).generation,manifest.generation);
   }
   await page.locator('#replica-actor').selectOption(String(actor.id));await page.waitForFunction(id=>window.coopReplica.get().lastDraw?.selected===id,actor.id);
   const canvas=page.locator('#canvas'),button=page.locator('#replica-look');
   await canvas.focus();await page.keyboard.press('l');assert.equal(await button.getAttribute('aria-pressed'),'true');
   await page.keyboard.press('Escape');assert.equal(await button.getAttribute('aria-pressed'),'false');assert.equal((await get(page)).generation,manifest.generation);
   let result,chosen;
   for(const g of [actor.grid+2,actor.grid-2,actor.grid+320,actor.grid-320]){
    const pos=await page.evaluate(grid=>{const n=Module._sc13ReplicaV2GridScreen(grid),c=Module.canvas,r=c.getBoundingClientRect();return n<0?null:{x:r.left+(n>>>16)*r.width/c.width,y:r.top+(n&65535)*r.height/c.height};},g);
    if(!pos)continue;
    await page.waitForFunction(()=>!document.querySelector('#replica-look').disabled);
    const prior=(await get(page)).lastCommand?.requestId??null;
    await canvas.focus();await page.keyboard.press('l');assert.equal(await button.getAttribute('aria-pressed'),'true');
    await page.mouse.click(pos.x,pos.y);
    await page.waitForFunction(id=>{const r=window.coopReplica.get().lastCommand;return r?.requestId&&r.requestId!==id&&r.result!=='pending';},prior,{timeout:130000});
    result=await get(page);console.log('Original look attempt',result.lastCommand.result,result.lastCommand.outcome);
    if(result.lastCommand.result==='applied'){chosen=g;break;}
    assert(['rejected','busy','stale-view'].includes(result.lastCommand.result));assert.equal(result.generation,manifest.generation);
   }
   assert(chosen&&result.lastCommand.outcome==='complete','no original look completed');
   await Promise.all(pages.map(p=>p.waitForFunction(g=>{const v=window.coopReplica.get();return v.generation===g&&v.lastDraw?.rev===v.state?.rev;},manifest.generation+1,{timeout:45000})));
   const after=await get(page),other=await get(peer),a=after.state.actors.find(a=>a.owner===slot&&a.id===actor.id),oldAp=before.state.privates.find(p=>p.profile===actor.id).ap,afterAp=after.state.privates.find(p=>p.profile===actor.id).ap;
   assert.notEqual(a.direction,actor.direction);assert.equal(a.grid,actor.grid);assert.equal(a.height,actor.height);assert.equal(after.world,manifest.world);assert.equal(other.world,manifest.world);assert(!after.lookMode);
   if(combat)assert(afterAp<oldAp);else assert.equal(afterAp,oldAp);
   assert.deepEqual(other.state.privates,initial[2-slot].state.privates);
   const proof={combat,slot,profile:actor.id,grid:actor.grid,target:chosen,beforeDirection:actor.direction,afterDirection:a.direction,height:actor.height,beforeAp:oldAp,afterAp,world:after.world,generation:after.generation};
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:after.generation,world:after.world,lookUI:proof}));
   console.log('PASS original look L changes own direction only, original AP and no foreign turn',JSON.stringify(proof));return;
  }
  if(process.env.SC13_POSTURE_STEP_CASE==='1'){
   // Ordinary original peaceful stance transitions, separate discarded copy.
   const initial=await Promise.all(pages.map(p=>p.evaluate(()=>window.coopReplica.get())));
   assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&!s.hostile&&!s.round&&!s.error));
   const page=pages[1],peer=pages[0],get=p=>p.evaluate(()=>window.coopReplica.get()),before=initial[1];
   const actor=before.state.privates.filter(p=>p.life>=55&&p.condition?.available).map(p=>before.state.actors.find(a=>a.owner===2&&a.id===p.profile)).find(a=>a?.height===6);assert(actor);
   await page.locator('#replica-actor').selectOption(String(actor.id));await page.waitForFunction(id=>window.coopReplica.get().lastDraw?.selected===id,actor.id);
   const canvas=page.locator('#canvas'),proof=[];
   await canvas.focus();await page.keyboard.press('PageUp');assert.equal((await get(page)).generation,manifest.generation);
   for(const [key,height,kind] of [['PageDown',3,'crouch'],['PageDown',1,'prone'],['PageUp',3,'crouch'],['PageUp',6,'stand']]){
    const prior=await get(page);
    await page.waitForFunction(()=>!document.querySelector('#replica-prone').disabled);
    await canvas.focus();await page.keyboard.press(key);
    await page.waitForFunction(id=>{const s=window.coopReplica.get();return s.lastCommand?.requestId&&s.lastCommand.requestId!==id&&s.lastCommand.result!=='pending';},prior.lastCommand?.requestId??null,{timeout:130000});
    const result=await get(page);assert.equal(result.lastCommand.result,'applied');
    await Promise.all(pages.map(p=>p.waitForFunction(g=>{const v=window.coopReplica.get();return v.generation===g&&v.lastDraw?.rev===v.state?.rev;},prior.generation+1,{timeout:45000})));
    const after=await get(page),a=after.state.actors.find(a=>a.owner===2&&a.id===actor.id);
    assert.equal(a.height,height);assert.equal(a.grid,actor.grid);assert.equal(after.world,manifest.world);
    assert.deepEqual((await get(peer)).state.privates,initial[0].state.privates);
    proof.push({generation:after.generation,kind,height});
    if(height===1){const id=after.lastCommand.requestId;await canvas.focus();await page.keyboard.press('PageDown');assert.equal((await get(page)).lastCommand.requestId,id);}
   }
   const final=await get(page);assert.equal(final.generation,manifest.generation+4);assert(!final.request);
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:final.generation,world:final.world,postureSteps:proof,profile:actor.id}));
   console.log('PASS original posture stepping and boundary no-op',JSON.stringify(proof));return;
  }
  if(process.env.SC13_PRONE_UI_CASE==='1'){
   // Ordinary original stance action on a disposable campaign copy.
   const initial=await Promise.all(pages.map(p=>p.evaluate(()=>window.coopReplica.get())));
   assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&!s.error));
   const combat=!!initial[0].round,slot=combat?initial[0].round.owner:2;assert(slot===1||slot===2);
   const get=p=>p.evaluate(()=>window.coopReplica.get()),page=pages[slot-1],peer=pages[2-slot],before=initial[slot-1];
   const actor=before.state.privates.filter(p=>p.life>=55&&p.condition?.available&&(!combat||p.ap>=8)).map(p=>before.state.actors.find(a=>a.owner===slot&&a.id===p.profile)).find(a=>a&&(a.height===6||a.height===3));
   assert(actor,'no eligible standing or crouching own actor');
   const key=s=>({turnEncounter:s.round.encounter,turnRound:s.round.round,turnIndex:s.round.index,turnGeneration:s.generation,turnInterrupt:s.round.interrupt});
   if(combat){
    const other=await get(peer);assert(await peer.locator('#replica-prone').isDisabled());
    await peer.evaluate(k=>window.coopReplica.queueCommand('combat-prone',k),key(other));
    await peer.waitForFunction(()=>window.coopReplica.get().lastCommand?.result==='forbidden');
    assert.equal((await get(peer)).generation,manifest.generation);
   }
   await page.locator('#replica-actor').selectOption(String(actor.id));
   await page.waitForFunction(id=>window.coopReplica.get().lastDraw?.selected===id,actor.id);
   await page.waitForFunction(()=>!document.querySelector('#replica-prone').disabled);
   const old=await get(page),canvas=page.locator('#canvas');
   await canvas.focus();await page.keyboard.press('p');
   await page.waitForFunction(()=>window.coopReplica.get().lastCommand?.result==='applied',{},{timeout:130000});
   await Promise.all(pages.map(p=>p.waitForFunction(g=>{const v=window.coopReplica.get();return v.generation===g&&v.lastDraw?.rev===v.state?.rev;},manifest.generation+1,{timeout:45000})));
   const after=await get(page),other=await get(peer),afterActor=after.state.actors.find(a=>a.owner===slot&&a.id===actor.id),oldAp=old.state.privates.find(p=>p.profile===actor.id).ap,afterAp=after.state.privates.find(p=>p.profile===actor.id).ap;
   assert.equal(afterActor.height,1);assert.equal(afterActor.grid,actor.grid);if(before.hostile)assert.equal(after.lastCommand.outcome,'complete');assert.equal(after.world,manifest.world);assert.equal(other.world,manifest.world);
   if(combat)assert(afterAp<oldAp);else assert.equal(afterAp,oldAp);
   assert.deepEqual(other.state.privates,initial[2-slot].state.privates);
   const proof={combat,hostile:before.hostile,slot,profile:actor.id,beforeHeight:actor.height,afterHeight:1,beforeAp:oldAp,afterAp,world:after.world,generation:after.generation};
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:after.generation,world:after.world,proneUI:proof}));
   console.log('PASS original prone via P, own actor only, original stance/AP and checkpoint',JSON.stringify(proof));return;
  }
  if(process.env.SC13_LOCAL_SELECTION_CASE==='1'){
   const initial=await Promise.all(pages.map(p=>p.evaluate(()=>window.coopReplica.get())));
   assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&s.round&&!s.error));
   const proof=[];
   for(const [i,page] of pages.entries()){
    const s=initial[i],peer=initial[1-i],canvas=page.locator('#canvas'),get=()=>page.evaluate(()=>window.coopReplica.get());
    const own=s.state.privates.map(p=>p.profile);assert(own.length>=2&&own.every(id=>!peer.state.privates.some(p=>p.profile===id)));
    await canvas.focus();await page.keyboard.press('F1');await page.waitForFunction(id=>window.coopReplica.get().selectedProfile===id&&window.coopReplica.get().lastDraw?.selected===id,own[0]);
    await page.keyboard.press('Space');await page.waitForFunction(id=>window.coopReplica.get().selectedProfile===id&&window.coopReplica.get().lastDraw?.selected===id,own[1]);
    await page.keyboard.press('F1');await page.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,own[0]);
    await page.keyboard.press('F'+own.length);await page.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,own.at(-1));
    await page.keyboard.press('Space');await page.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,own[0]);
    await page.keyboard.press('F10');assert.equal((await get()).selectedProfile,own[0]);
    // The original renderer clamps some requested camera centres to
    // map/viewport bounds. Compare with its actual selected-actor render,
    // rather than assuming the raw requested coordinates are identical.
    await page.waitForFunction(id=>window.coopReplica.get().lastDraw?.selected===id,own[0]);
    const centred=await get();
    for(let n=0;n<4;n++){await page.locator('#pan-right').click();}
    await page.waitForFunction(({x,y,seq})=>{const v=window.coopReplica.get();return v.lastDraw?.seq>seq&&(v.lastDraw.x!==x||v.lastDraw.y!==y);},{x:centred.lastDraw.x,y:centred.lastDraw.y,seq:centred.lastDraw.seq});
    await canvas.focus();await page.keyboard.press('/');
    await page.waitForFunction(({id,x,y})=>{const v=window.coopReplica.get(),a=v.state.actors.find(x=>x.id===id&&x.owner===v.view);return v.camera.x===Math.max(100,Math.min(1500,Math.round(a.x)))&&v.camera.y===Math.max(100,Math.min(1500,Math.round(a.y)))&&v.lastDraw?.x===x&&v.lastDraw?.y===y;},{id:own[0],x:centred.lastDraw.x,y:centred.lastDraw.y},{timeout:10000});
    // E navigates only admitted own-team contacts and never selects a
    // mercenary or sends a game action. Different players see different lists.
    const beforeE=await get(),contacts=beforeE.state.actors.filter(a=>a.owner===0&&(a.team===1||a.team===2));
    await canvas.focus();await page.keyboard.press('e');
    if(contacts.length){
     const first=contacts[0];await page.waitForFunction(a=>{const s=window.coopReplica.get();return s.camera.x===Math.max(100,Math.min(1500,Math.round(a.x)))&&s.camera.y===Math.max(100,Math.min(1500,Math.round(a.y)));},first);
     assert.equal(await page.locator('#replica-contact').inputValue(),String(first.id));
    }else{
     assert.match(await page.locator('#replica-target-hint').textContent(),/Sem contactos hostis/);
     assert.deepEqual((await get()).camera,beforeE.camera);
    }
    assert.equal((await get()).selectedProfile,beforeE.selectedProfile);assert.equal((await get()).generation,manifest.generation);
    await canvas.focus();await page.keyboard.press('/');
    // A remap is private per account and can be reverted; input focus
    // must not turn a keyboard edit into actor selection.
    if(i===0){
     await page.locator('#replica-shortcuts summary').click();await page.locator('#shortcut-slot2').selectOption('shift+q');await page.locator('#replica-shortcuts summary').click();
     await canvas.focus();await page.keyboard.press('F2');assert.equal((await get()).selectedProfile,own[0]);
     await page.keyboard.press('Shift+q');await page.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,own[1]);
     await page.locator('#replica-shortcuts summary').click();await page.locator('#shortcut-slot2').focus();await page.keyboard.press('F1');assert.equal((await get()).selectedProfile,own[1]);
     await page.locator('#replica-shortcut-reset').click();
     // Expanded preferences still fit the narrow UI.
     await page.setViewportSize({width:390,height:844});await page.waitForTimeout(100);
     assert(await page.locator('#replica-shortcut-fields').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'shortcut preferences overflow narrow viewport');
     await page.setViewportSize({width:1440,height:900});await page.locator('#replica-shortcuts summary').click();
    }
    const beforeObserver=(await get()).selectedProfile,observe=page.locator('#replica-observe');
    if(await observe.isVisible()){
     await observe.selectOption(String(peer.view));await page.waitForFunction(()=>window.coopReplica.get().observeSlot!==0&&window.coopReplica.get().lastDraw?.observed!==0,{},{timeout:15000});
     await canvas.focus();await page.keyboard.press('Space');await page.keyboard.press('F2');await page.keyboard.press('e');assert.equal((await get()).selectedProfile,beforeObserver);
     await observe.selectOption('0');await page.waitForFunction(()=>window.coopReplica.get().observeSlot===0&&window.coopReplica.get().lastDraw?.observed===0);
    }
    const final=await get();assert.equal(final.generation,s.generation);assert.equal(final.world,s.world);assert(!final.request&&!final.lastCommand);assert.deepEqual(final.state.actors,s.state.actors);
    const peerNow=await pages[1-i].evaluate(()=>window.coopReplica.get());if(i===0)assert.equal(peerNow.selectedProfile,peer.selectedProfile);
    assert.deepEqual(peerNow.state.actors,peer.state.actors);assert.equal(peerNow.generation,peer.generation);assert.equal(peerNow.world,peer.world);
    proof.push({view:s.view,own:own.length,otherTurn:s.round.owner!==s.view,contacts:contacts.length,selection:final.selectedProfile});
   }
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,world:manifest.world,localSelection:proof}));
   console.log('PASS original own-only local selection Space, F slots, recenter and visible-contact cycle E, remap, focus and observer isolation',JSON.stringify(proof));return;
  }
  if(process.env.SC13_COVER_UI_CASE==='1'){
   const initial=await Promise.all(pages.map(p=>p.evaluate(()=>window.coopReplica.get())));
   assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&s.round&&!s.error));
   const contacts=initial.map(s=>s.state.actors.filter(a=>a.owner===0&&a.team===1).length);
   assert(contacts[0]>0&&contacts[1]===0);
   const results=[];
   for(const [i,page] of pages.entries()){
    const s=initial[i],peer=initial[1-i],cover=page.locator('#replica-cover'),sight=page.locator('#replica-sight'),canvas=page.locator('#canvas'),status=page.locator('#replica-sight-status');
    const view=()=>page.evaluate(()=>window.coopReplica.get());
    assert(await cover.isVisible()&&await cover.isEnabled());
    await canvas.scrollIntoViewIfNeeded();
    const pos=await page.evaluate(()=>{const v=window.coopReplica.get(),a=v.state.actors.find(x=>x.owner===v.view&&x.id===v.selectedProfile),n=Module._sc13ReplicaV2GridScreen(a.grid),c=Module.canvas,r=c.getBoundingClientRect();return {x:r.left+(n>>>16)*r.width/c.width,y:r.top+(n&65535)*r.height/c.height};});
    await canvas.focus();await page.mouse.move(pos.x,pos.y);await page.keyboard.down('Delete');
    await page.waitForFunction(has=>{const v=window.coopReplica.get(),status=document.querySelector('#replica-sight-status').textContent;return v.lastDraw?.overlayMode==='cover'&&(has?v.lastDraw.sightTiles>0:status.includes('sem contactos conhecidos')&&v.lastDraw.sightTiles===0);},!!contacts[i],{timeout:15000});
    const shown=await view();assert.equal(shown.generation,s.generation);assert.equal(shown.world,s.world);
    assert.equal(await cover.getAttribute('aria-pressed'),'true');assert.equal(await sight.getAttribute('aria-pressed'),'false');
    await page.keyboard.press('=');await page.waitForFunction(()=>document.querySelector('#replica-sight-status').textContent.includes('raio 5'));
    assert.equal(await page.locator('#replica-team-walk').getAttribute('aria-pressed'),'false');
    await page.mouse.click(pos.x,pos.y);assert.equal((await view()).generation,s.generation);
    await page.keyboard.press('-');await page.waitForFunction(()=>document.querySelector('#replica-sight-status').textContent.includes('raio 4'));
    await page.screenshot({path:artifact+'/cover-ui-'+s.view+'.png',fullPage:false});
    await page.keyboard.up('Delete');await page.waitForFunction(()=>{const v=window.coopReplica.get();return v.lastDraw?.sightTiles===0&&v.lastDraw?.overlayMode===null;},{},{timeout:10000});
    assert.equal(await cover.getAttribute('aria-pressed'),'false');
    if(i===0){
     await page.locator('#replica-shortcuts summary').click();await page.locator('#shortcut-cover').selectOption('shift+q');await page.locator('#replica-shortcuts summary').click();
     await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox();await canvas.focus();await page.mouse.move(box.x+box.width*.5,box.y+box.height*.32);
     await page.keyboard.down('Shift');await page.keyboard.down('q');await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.overlayMode==='cover'&&window.coopReplica.get().lastDraw?.sightTiles>0,{},{timeout:15000});
     await page.locator('#replica-shortcuts summary').click();await page.locator('#shortcut-cover').focus();await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles===0);
     await page.keyboard.up('q');await page.keyboard.up('Shift');await page.locator('#replica-shortcut-reset').click();await page.locator('#replica-shortcuts summary').click();
     // Touch toggle and transition to the separate End mode.
     await cover.click();await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.overlayMode==='cover'&&window.coopReplica.get().lastDraw?.sightTiles>0,{},{timeout:15000});
     await sight.click();await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.overlayMode==='los'&&window.coopReplica.get().lastDraw?.sightTiles>0,{},{timeout:15000});assert.equal(await cover.getAttribute('aria-pressed'),'false');
     const observe=page.locator('#replica-observe');
     if(await observe.isVisible()){
      await observe.selectOption(String(peer.view));await page.waitForFunction(()=>{const v=window.coopReplica.get();return v.observeSlot!==0&&!!v.observedFrame&&v.lastDraw?.observed!==0&&v.lastDraw?.sightTiles===0;},{},{timeout:15000});
      assert(await cover.isHidden());await observe.selectOption('0');await page.waitForFunction(()=>window.coopReplica.get().observeSlot===0&&window.coopReplica.get().lastDraw?.observed===0);
     }else await sight.click();
    }
    const final=await view();assert.equal(final.generation,s.generation);assert.equal(final.world,s.world);assert(!final.request&&!final.lastCommand);
    assert.deepEqual(final.state.actors,s.state.actors);
    results.push({view:s.view,profile:s.selectedProfile,contacts:contacts[i],shown:shown.lastDraw.sightTiles});
   }
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,world:manifest.world,coverUI:results}));
   console.log('PASS original local cover hold/release, no hidden-contact colours, radius, remap, focus and separate LOS',JSON.stringify(results));return;
  }
  if(process.env.SC13_SIGHT_UI_CASE==='1'){
   const initial=await Promise.all(pages.map(p=>p.evaluate(()=>window.coopReplica.get())));
   const combatSight=process.env.SC13_SIGHT_UI_COMBAT==='1';
   assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&!!s.round===combatSight&&!s.error));
   if(combatSight){
    const contacts=initial.map(s=>s.state.actors.filter(a=>a.owner===0&&(a.team===1||a.team===2)).length);
    assert.notEqual(contacts[0],contacts[1]);console.log('Distinct authorized visible enemy counts',contacts);
   }
   const results=[];
   for(const [i,page] of pages.entries()){
    const s=initial[i],peer=initial[1-i],button=page.locator('#replica-sight'),canvas=page.locator('#canvas');
    const view=()=>page.evaluate(()=>window.coopReplica.get());
    const query=(actor,rev,gen)=>page.evaluate(async({actor,rev,gen})=>{
     const x=window.coopReplica.get(),id=(await (await fetch('/api/auth/session')).json()).id;
     const r=await fetch('/api/coop/campaigns/'+location.pathname.split('/').at(-1)+'/sight/'+actor+'?epoch='+x.epoch+'&generation='+gen+'&revision='+rev,{headers:{'X-SourCream-Account':id,'X-SourCream-Sync':'1'}});
     return {status:r.status,body:r.status===200?await r.json():null};
    },{actor,rev,gen});
    assert(await button.isVisible()&&await button.isEnabled());
    assert.equal((await query(peer.profile,s.state.rev,s.generation)).status,409);
    assert.equal((await query(s.selectedProfile,s.state.rev,s.generation+1)).status,409);
    assert.equal((await query(s.selectedProfile,s.state.rev+1,s.generation)).status,409);
    let response,deadline=Date.now()+8000;
    do{response=await query(s.selectedProfile,s.state.rev,s.generation);if(response.status===202)await new Promise(r=>setTimeout(r,150));}while(response.status===202&&Date.now()<deadline);
    assert.equal(response.status,200);assert.deepEqual(Object.keys(response.body).sort(),['view','profile','epoch','generation','rev','sector','center','cells'].sort());
    assert.equal(response.body.view,s.view);assert.equal(response.body.profile,s.selectedProfile);
    assert(response.body.cells.length>0&&response.body.cells.every(c=>Object.keys(c).sort().join(',')==='grid,range'));
    await canvas.scrollIntoViewIfNeeded();
    const pos=await page.evaluate(()=>{const v=window.coopReplica.get(),a=v.state.actors.find(x=>x.owner===v.view&&x.id===v.selectedProfile),n=Module._sc13ReplicaV2GridScreen(a.grid),c=Module.canvas,r=c.getBoundingClientRect();return {x:r.left+(n>>>16)*r.width/c.width,y:r.top+(n&65535)*r.height/c.height};});
    await canvas.focus();await page.mouse.move(pos.x,pos.y);await page.keyboard.down('End');
    await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles>0,{},{timeout:12000});
    const shown=await view();assert(shown.lastDraw.sightTiles>0);assert.equal(shown.generation,s.generation);assert.equal(shown.world,s.world);
    assert.equal(await button.getAttribute('aria-pressed'),'true');
    await page.keyboard.press('=');await page.waitForFunction(()=>document.querySelector('#replica-sight-status').textContent.includes('raio 5'));
    const team=page.locator('#replica-team-walk');assert.equal(await team.getAttribute('aria-pressed'),'false');
    const empty=await page.evaluate(cells=>{const v=window.coopReplica.get(),c=Module.canvas,r=c.getBoundingClientRect();for(const t of cells){if(v.state.actors.some(a=>a.grid===t.grid))continue;const n=Module._sc13ReplicaV2GridScreen(t.grid);if(n>=0)return {x:r.left+(n>>>16)*r.width/c.width,y:r.top+(n&65535)*r.height/c.height};}return null;},response.body.cells);
    assert(empty);await page.mouse.click(empty.x,empty.y);assert.equal((await view()).generation,s.generation);
    await page.mouse.move(pos.x,pos.y);

    await page.keyboard.press('-');await page.waitForFunction(()=>document.querySelector('#replica-sight-status').textContent.includes('raio 4'));
    await page.screenshot({path:artifact+'/sight-ui-'+s.view+'.png',fullPage:false});
    await page.keyboard.up('End');await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles===0,{},{timeout:10000});
    assert.equal(await button.getAttribute('aria-pressed'),'false');
    if(i===0){
     await page.locator('#replica-shortcuts summary').click();await page.locator('#shortcut-sight').selectOption('shift+q');await page.locator('#replica-shortcuts summary').click();
     await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox();await canvas.focus();await page.mouse.move(box.x+box.width*.5,box.y+box.height*.32);
     await page.keyboard.down('Shift');await page.keyboard.down('q');await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles>0,{},{timeout:12000});
     // Moving focus to preferences while held must erase the overlay.
     await page.locator('#replica-shortcuts summary').click();await page.locator('#shortcut-sight').focus();
     await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles===0);
     await page.keyboard.up('q');await page.keyboard.up('Shift');
     await page.locator('#replica-shortcut-reset').click();await page.locator('#replica-shortcuts summary').click();
     // A change to an allied observation is an independent, read-only view;
     // no own sight overlay can remain on it.
     const observe=page.locator('#replica-observe');
     if(await observe.isVisible()){
      await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox();await canvas.focus();await page.mouse.move(box.x+box.width*.5,box.y+box.height*.32);await page.keyboard.down('End');
      await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles>0,{},{timeout:12000});
      await observe.selectOption(String(peer.view));await page.waitForFunction(()=>{const v=window.coopReplica.get();return v.observeSlot!==0&&!!v.observedFrame&&v.lastDraw?.observed!==0&&v.lastDraw?.sightTiles===0;},{},{timeout:15000});
      assert(await button.isHidden());await page.keyboard.up('End');await observe.selectOption('0');
      await page.waitForFunction(()=>{const v=window.coopReplica.get();return v.observeSlot===0&&v.lastDraw?.observed===0&&v.lastDraw?.sightTiles===0;},{},{timeout:15000});
     }
    }
    const final=await view();assert.equal(final.generation,s.generation);assert.equal(final.world,s.world);assert(!final.request&&!final.lastCommand);
    assert.deepEqual(final.state.actors,s.state.actors);results.push({view:s.view,profile:s.selectedProfile,rangeCells:response.body.cells.length,shown:shown.lastDraw.sightTiles,rangeBytes:Buffer.byteLength(JSON.stringify(response.body))});
   }
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,world:manifest.world,sightUI:results}));
   console.log('PASS own authenticated range endpoint, foreign/stale refused, original LOS hold/release, radius and remap without game action',JSON.stringify(results));return;
  }
  if(process.env.SC13_VIRTUAL_SIGHT_CASE==='1'){
   // Actual original math in a discarded native copy, on its own currently
   // observed ground. Not the finished privacy-safe remote query.
   const proof=[];
   for(const [i,page] of pages.entries()){
    const s=await page.evaluate(()=>window.coopReplica.get()),path=artifact+'/qa-sight-'+(i+1);
    const deadline=Date.now()+15000;while(!fs.existsSync(path)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,100));
    const [header,...lines]=fs.readFileSync(path,'utf8').trim().split('\n'),[kind,...fields]=header.split(' '),[slot,profile,save,world,x,y,z,center,radius,count,parity,mismatch,micros]=fields.map(Number);
    assert.equal(kind,'qa-sight-1');assert.equal(slot,s.view);assert.equal(profile,s.profile);assert.equal(world,manifest.world);assert.deepEqual([x,y,z],s.state.sector);
    assert.equal(center,s.state.actors.find(a=>a.owner===slot&&a.id===profile).grid);assert.equal(radius,4);
    assert(count>0&&count<=81&&parity>0&&parity<=count&&mismatch===0&&micros>=0);
    const tiles=lines.map(r=>{const [grid,colour,range]=r.split(' ').map(Number);assert(Number.isInteger(range)&&range>=0&&range<=255);return {grid,colour,range};});
    assert.equal(tiles.length,count);
    const result=await page.evaluate(async({tiles,center,radius,profile})=>{
     const {encodeFrame,encodeColourOverlayFrame}=await import('/coop/projection.mjs'),c=window.coopReplica.get(),s=c.state,fs=Module.FS,canvas=Module.canvas;
     let seq=c.lastDraw.seq;
     const base=()=>encodeFrame(s,c.profile,c.view,++seq,c.camera.x,c.camera.y,profile);
     const draw=frame=>{
      fs.writeFile('/sc13-v2-frame',frame);
      if(Module._sc13ReplicaV2Draw()!==1||fs.analyzePath('/sc13-v2-error').exists)throw Error('sight render rejected');
      const [header,...rows]=fs.readFile('/sc13-v2-ack',{encoding:'utf8'}).trim().split('\n');
      return {counts:header.split(' ').map(Number).slice(3),actors:rows.filter(r=>r.startsWith('A ')||r.startsWith('G ')),colours:rows.filter(r=>r.startsWith('C ')).map(r=>r.split(' ').slice(1).map(Number)),picture:canvas.toDataURL('image/png')};
     };
     const normal=draw(base()),context={epoch:c.epoch,generation:c.generation};
     const local=tiles.map(t=>({...t,local:Module._sc13ReplicaV2KnownTileSight(profile,t.grid,t.range)}));
     const foreign=profile===51?52:51,denied=[Module._sc13ReplicaV2KnownTileSight(foreign,center,20),Module._sc13ReplicaV2KnownTileSight(profile,-1,20),Module._sc13ReplicaV2KnownTileSight(profile,center,256)];
     const overlay={...context,view:c.view,profile,rev:s.rev,sector:s.sector,mode:'los',center,radius,tiles:local.filter(t=>t.local).map(t=>({grid:t.grid,colour:t.local}))};
     const shown=draw(encodeColourOverlayFrame(s,c.profile,c.view,++seq,c.camera.x,c.camera.y,profile,context,overlay)),clear=draw(base());
     return {normal,shown,clear,local,denied,generation:c.generation,world:c.world,request:c.request};
    },{tiles,center,radius,profile});
    assert.equal(result.generation,manifest.generation);assert.equal(result.world,manifest.world);assert(!result.request);
    assert.deepEqual(result.normal.counts,result.shown.counts);assert.deepEqual(result.normal.actors,result.shown.actors);
    assert.deepEqual(result.normal.counts,result.clear.counts);assert.deepEqual(result.normal.actors,result.clear.actors);
    assert.deepEqual(result.denied,[0,0,0]);assert.equal(result.shown.colours.length,tiles.length);assert.deepEqual(result.clear.colours,[]);
    const different=result.local.filter(t=>t.colour!==t.local);
    console.log('Virtual sight local parity',slot,'matches',tiles.length-different.length,'of',tiles.length);
    assert.equal(different.length,0,'local authorized geometry differs from original native virtual sight in observed sample');
    assert.notEqual(result.normal.picture,result.shown.picture);assert.equal(result.normal.picture,result.clear.picture);
    fs.writeFileSync(artifact+'/view-'+slot+'-actual-virtual-sight.png',Buffer.from(result.shown.picture.split(',')[1],'base64'));
    proof.push({slot,profile,count,parity,mismatch,micros,localParity:tiles.length-different.length});
   }
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,world:manifest.world,virtualSight:proof}));
   console.log('PASS original native virtual sight on observed ground, empty-cell parity and real original graphics',JSON.stringify(proof));return;
  }
  if(process.env.SC13_OVERLAY_RENDER_CASE==='1'){
   // Synthetic colour classes exercise the original render-only primitive,
   // not a real coverage/LOS calculation. Do not execute a game action.
   const result=[];
   for(const [i,page] of pages.entries()){
    const proof=await page.evaluate(async()=>{
     const {encodeFrame,encodeColourOverlayFrame}=await import('/coop/projection.mjs');
     const c=window.coopReplica.get(),s=c.state,selected=c.selectedProfile??c.profile,actor=s.actors.find(a=>a.owner===c.view&&a.id===selected),canvas=Module.canvas;
     let seq=c.lastDraw.seq;
     const context={epoch:c.epoch,generation:c.generation},fs=Module.FS,base=()=>encodeFrame(s,c.profile,c.view,++seq,c.camera.x,c.camera.y,selected);
     const draw=frame=>{
      fs.writeFile('/sc13-v2-frame',frame);
      if(Module._sc13ReplicaV2Draw()!==1||fs.analyzePath('/sc13-v2-error').exists)throw Error('overlay renderer refused frame');
      const [header,...rows]=fs.readFile('/sc13-v2-ack',{encoding:'utf8'}).trim().split('\n');
      return {counts:header.split(' ').map(Number).slice(3),actors:rows.filter(r=>r.startsWith('A ')||r.startsWith('G ')),colours:rows.filter(r=>r.startsWith('C ')).map(r=>r.split(' ').slice(1).map(Number)),picture:canvas.toDataURL('image/png')};
     };
     const normal=draw(base()),center=actor.grid,tiles=[];
     for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
      if(!dx&&!dy)continue;
      const x=center%160+dx,y=Math.floor(center/160)+dy,g=y*160+x;
      if(x<0||x>=160||y<0||y>=160||s.actors.some(a=>a.grid===g)||Module._sc13ReplicaV2GridScreen(g)<0)continue;
      tiles.push({grid:g,colour:tiles.length%5+1});
     }
     if(tiles.length<5)throw Error('no visible proof tiles');
     const envelope={...context,view:c.view,profile:selected,rev:s.rev,sector:s.sector,mode:'cover',center,radius:4,tiles};
     const cover=draw(encodeColourOverlayFrame(s,c.profile,c.view,++seq,c.camera.x,c.camera.y,selected,context,envelope));
     const los=draw(encodeColourOverlayFrame(s,c.profile,c.view,++seq,c.camera.x,c.camera.y,selected,context,{...envelope,mode:'los',tiles:tiles.map(t=>({...t,colour:t.colour===4?5:t.colour}))}));
     const clear=draw(base());
     return {view:c.view,profile:selected,generation:c.generation,world:c.world,request:c.request,normal,cover,los,clear};
    });
    for(const frame of [proof.cover,proof.los,proof.clear]){assert.deepEqual(frame.counts,proof.normal.counts);assert.deepEqual(frame.actors,proof.normal.actors);}
    assert.equal(proof.generation,manifest.generation);assert.equal(proof.world,manifest.world);assert(!proof.request);
    assert.deepEqual(proof.normal.colours,[]);assert.deepEqual(proof.clear.colours,[]);
    assert.deepEqual([...new Set(proof.cover.colours.map(r=>r[1]))].sort(),[1,2,3,4,5]);
    assert.deepEqual([...new Set(proof.los.colours.map(r=>r[1]))].sort(),[1,2,3,5]);
    assert.notEqual(proof.cover.picture,proof.normal.picture);assert.notEqual(proof.los.picture,proof.normal.picture);assert.equal(proof.clear.picture,proof.normal.picture);
    for(const [name,frame] of Object.entries({normal:proof.normal,cover:proof.cover,los:proof.los,clear:proof.clear}))fs.writeFileSync(artifact+'/view-'+(i+1)+'-'+name+'.png',Buffer.from(frame.picture.split(',')[1],'base64'));
    result.push({view:proof.view,profile:proof.profile,coverageTiles:proof.cover.colours.length,losTiles:proof.los.colours.length});
   }
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,world:manifest.world,overlayRender:result}));
   console.log('PASS original isolated cover/LOS colour rendering, clear restores pixels, no actor/clock change',JSON.stringify(result));return;
  }
  if(process.env.SC13_SHORTCUTS_CASE==='1'){
   const [a,b]=pages,view=p=>p.evaluate(()=>window.coopReplica.get()),initial=await Promise.all(pages.map(view));
   assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&!s.round&&!s.error));
   const aTeam=a.locator('#replica-team-walk'),bTeam=b.locator('#replica-team-walk');
   assert.equal(await aTeam.getAttribute('aria-keyshortcuts'),'Shift+Q');assert.equal(await bTeam.getAttribute('aria-keyshortcuts'),'=');
   assert(await aTeam.isEnabled());assert(await bTeam.isEnabled());
   await a.locator('#canvas').focus();await a.keyboard.press('=');assert.equal(await aTeam.getAttribute('aria-pressed'),'false');
   await a.keyboard.press('Shift+Q');assert.equal(await aTeam.getAttribute('aria-pressed'),'true');assert.equal(await bTeam.getAttribute('aria-pressed'),'false');
   const own=initial[0].state.privates.map(p=>p.profile);
   assert.equal(await a.locator('#replica-squad-cards .replica-merc-card[aria-pressed=true]').count(),own.filter(id=>initial[0].state.privates.some(p=>p.profile===id&&p.life>=15&&p.condition.available&&!p.condition.collapsed&&!p.condition.servicing)).length);
   await a.locator('#replica-team-cancel').click();
   await a.locator('#replica-shortcuts summary').click();await a.locator('#shortcut-team').focus();await a.keyboard.press('Shift+Q');
   assert.equal(await aTeam.getAttribute('aria-pressed'),'false');
   await a.locator('#replica-shortcut-reset').click();assert.equal(await aTeam.getAttribute('aria-keyshortcuts'),'=');
   await a.locator('#replica-shortcuts summary').click();await a.locator('#canvas').focus();
   await a.keyboard.down('Delete');await a.keyboard.press('=');assert.equal(await aTeam.getAttribute('aria-pressed'),'false');await a.keyboard.up('Delete');
   await a.keyboard.down('End');await a.keyboard.press('=');assert.equal(await aTeam.getAttribute('aria-pressed'),'false');await a.keyboard.up('End');
   await a.keyboard.down('Shift');await a.keyboard.down('Delete');await a.keyboard.up('Shift');await a.keyboard.press('=');assert.equal(await aTeam.getAttribute('aria-pressed'),'false');await a.keyboard.up('Delete');
   await a.keyboard.down('Shift');await a.keyboard.down('End');await a.keyboard.up('Shift');await a.keyboard.press('=');assert.equal(await aTeam.getAttribute('aria-pressed'),'false');await a.keyboard.up('End');
   await a.keyboard.press('=');assert.equal(await aTeam.getAttribute('aria-pressed'),'true');await a.locator('#replica-team-cancel').click();
   await b.locator('#canvas').focus();await b.keyboard.press('=');assert.equal(await bTeam.getAttribute('aria-pressed'),'true');await b.locator('#replica-team-cancel').click();
   const final=await Promise.all(pages.map(view));assert(final.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&!s.request&&!s.lastCommand));
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,world:manifest.world,shortcuts:true}));
   console.log('PASS original configurable keyboard selection, conflict rejection, reload persistence, per-player isolation, overlay key reservation and no game state change');
   return;
  }
  await pages[1].setViewportSize({width:390,height:844});
  const touch=await pages[1].context().newCDPSession(pages[1]);
  await touch.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
  const view=p=>p.evaluate(()=>window.coopReplica.get());
  const initial=await Promise.all(pages.map(view));assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&s.round&&s.hostile&&!s.error));
  const result=[];
  for(const [i,page] of pages.entries()){
   const s=initial[i],owned=s.state.privates.map(p=>p.profile).sort((a,b)=>a-b),cards=page.locator('#replica-squad-cards .replica-merc-card');
   assert.deepEqual((await cards.evaluateAll(xs=>xs.map(e=>Number(e.dataset.profile)))).sort((a,b)=>a-b),owned);
   assert.equal(await cards.count(),2);
   assert.equal(await page.locator('#replica-squad-cards .replica-merc-card[aria-pressed=true]').count(),1);
   const other=owned.find(id=>id!==s.selectedProfile);assert.notEqual(other,undefined);
   const card=cards.filter({hasText:Buffer.from(s.state.actors.find(x=>x.owner===s.view&&x.id===other).name,'hex').toString('utf8')});
   if(i===1){await card.scrollIntoViewIfNeeded();const box=await card.boundingBox();assert(box);const point={x:box.x+box.width/2,y:box.y+box.height/2};await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}else await card.click();
   await page.waitForFunction(id=>{const x=window.coopReplica.get();return x.selectedProfile===id&&x.lastDraw&&x.state&&x.lastDraw.rev===x.state.rev;},other,{timeout:15000});
   assert.equal(await card.getAttribute('aria-pressed'),'true');
   const layout=await page.evaluate(()=>{
    const map=document.querySelector('#replica-map-panel').getBoundingClientRect(),side=document.querySelector('#replica-action-panel').getBoundingClientRect(),stage=document.querySelector('#replica-stage').getBoundingClientRect();
    return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,map:{left:map.left,right:map.right,top:map.top,bottom:map.bottom,width:map.width},side:{left:side.left,right:side.right,top:side.top,bottom:side.bottom,width:side.width},stage:{width:stage.width,height:stage.height}};
   });
   assert(layout.scrollWidth<=layout.width+1,JSON.stringify(layout));
   if(i===0)assert(layout.side.left>=layout.map.right-1&&layout.stage.width>650,JSON.stringify(layout));
   else assert(layout.side.top>=layout.map.bottom-1&&layout.stage.width<=layout.width,JSON.stringify(layout));
   assert((await view(page)).generation===manifest.generation);
   result.push({view:s.view,owned,layout,selected:other});
   await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:artifact+(i===0?'/desktop.png':'/mobile.png'),fullPage:true});
  }
  const bCamera=(await view(pages[1])).camera,beforePan=await view(pages[0]);
  await pages[0].locator('#pan-right').click();
  await pages[0].waitForFunction(seq=>window.coopReplica.get().lastDraw.seq>seq,beforePan.lastDraw.seq,{timeout:15000});
  assert.deepEqual((await view(pages[1])).camera,bCamera);
  // Observing a peer must hide every own private card and inventory row,
  // then restore only the original own team on return.
  const a=pages[0];await a.locator('#replica-observe').selectOption('2');
  await a.waitForFunction(()=>{const s=window.coopReplica.get();return s.observeSlot===2&&!!s.observedFrame;},{},{timeout:15000});
  assert(await a.locator('#replica-squad-cards').isHidden());assert.equal(await a.locator('#replica-squad-cards .replica-merc-card').count(),0);assert.equal(await a.locator('#replica-inventory').textContent(),'');
  await a.locator('#replica-observe').selectOption('0');
  await a.waitForFunction(()=>{const s=window.coopReplica.get();return s.observeSlot===0&&document.querySelectorAll('#replica-squad-cards .replica-merc-card').length===2;},{},{timeout:15000});
  const final=await Promise.all(pages.map(view));assert(final.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&!s.request&&!s.lastCommand));
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,world:manifest.world,layouts:result}));
  console.log('PASS desktop/narrow responsive tactical layout and emulated touch, own team selection, independent camera, observation privacy, no original state change',JSON.stringify(result));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
