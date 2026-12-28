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
