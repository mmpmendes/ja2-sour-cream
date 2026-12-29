// Disposable browser pair: guarded synthetic P16, original local WASM render,
// actual owner UI action. No real campaign save in the browser.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
(async()=>{
 const [base,cid,root,data,map,mapSha,radar,radarSha,phase,rawWorld,rawGeneration,rawMode,rawTurnOwner,rawAP,rawOtherAP]=process.argv.slice(2);
 const world=Number(rawWorld),generation=Number(rawGeneration),target=16100,other=18515,combat=rawMode==='combat',looking=rawMode==='look',pickup=rawMode==='pickup'||combat;
 const turnOwner=combat?Number(rawTurnOwner):1,wi=turnOwner-1,li=1-wi,actor=51+wi,otherActor=51+li,ap=Number(rawAP),otherAP=Number(rawOtherAP);if(combat)assert([1,2].includes(turnOwner)&&ap>=6);
 const password=process.env.SC13_CONTAINER_QA_EPHEMERAL_PASSWORD;delete process.env.SC13_CONTAINER_QA_EPHEMERAL_PASSWORD;
 assert(password&&/^http:\/\/127\.0\.0\.1:\d+$/.test(base)&&path.basename(root).startsWith('sc13-container-session-qa-'));
 const mapBytes=fs.readFileSync(map),radarBytes=fs.readFileSync(radar);
 const sha=b=>crypto.createHash('sha256').update(b).digest('hex');assert.equal(sha(mapBytes),mapSha);assert.equal(sha(radarBytes),radarSha);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=await Promise.all(['owner','Alice'].map(async username=>{
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});
   assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   const p=await ctx.newPage();await p.goto(base+'/coop/replica/'+cid);
   await p.locator('#replica-folder').waitFor({timeout:30000});
   await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});
   await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});
   await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});
   await p.evaluate(({map,radar})=>{
    // Must be the QA-guarded build before starting, otherwise abort before
    // any original campaign map can be loaded by the local shell.
    if(typeof Module._sc13ReplicaV2FixtureCapable!=='function'||Module._sc13ReplicaV2FixtureCapable()!==1)throw Error('Missing guarded fixture build');
    const f=Module.FS;f.mkdirTree('/ja2-profile/data/maps');f.mkdirTree('/ja2-profile/data/radarmaps');
    f.writeFile('/ja2-profile/data/maps/P16.dat',Uint8Array.from(map));
    f.writeFile('/ja2-profile/data/radarmaps/P16.sti',Uint8Array.from(radar));
    f.writeFile('/sc13-container-fixture-map',Uint8Array.from(map));f.writeFile('/sc13-container-fixture-enable','1');
   },{map:[...mapBytes],radar:[...radarBytes]});
   await p.locator('#replica-start').click();
   await p.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});
   return p;
  }));
  const state=p=>p.evaluate(()=>window.coopReplica.get());
  async function pair(label,g,opened){
   await Promise.all(pages.map(p=>p.waitForFunction(({g,world})=>{const s=window.coopReplica.get();return !!s.error||s.generation===g&&s.world===world&&s.lastDraw?.generation===g&&s.lastDraw?.epoch===s.epoch&&s.lastDraw?.rev===s.state?.rev&&s.state?.sector?.join(',')==='16,16,0'&&Array.isArray(s.state?.containers);},{g,world},{timeout:120000})));
   const result=await Promise.all(pages.map(p=>p.evaluate(()=>{
    const s=window.coopReplica.get();if(s.error)throw Error(s.error);
    const lines=Module.FS.readFile('/sc13-v2-ack',{encoding:'utf8'}).trim().split('\n'),header=lines.shift().split(' ').map(Number);
    if(header[0]!==s.lastDraw.seq)throw Error('ack revision');
    const boxes=lines.filter(l=>l.startsWith('B ')).map(l=>{const [id,open]=l.slice(2).split(' ').map(Number);if(open!==0&&open!==1)throw Error('B bool');return{id,open:!!open};});
    const contents=s.state.containerItems??null,groundIds=lines.filter(l=>l.startsWith('G ')).map(l=>Number(l.split(' ')[1]));
    if(contents&&contents.some(i=>groundIds.includes(i.id)||s.state.ground.some(g=>g.id===i.id)))throw Error('L exposed as ground sprite');
    return{view:s.view,epoch:s.epoch,generation:s.generation,world:s.world,boxes,source:s.state.containers,contents,groundIds,render:s.renderMismatch,round:s.round,hostile:s.hostile,privates:s.state.privates.map(p=>({profile:p.profile,ap:p.ap,inventory:p.inventory})),own:s.state.actors.filter(a=>a.owner===s.view).map(a=>({id:a.id,grid:a.grid,direction:a.direction,height:a.height}))};
   })));
   assert.deepEqual(result.map(x=>x.view),[1,2]);for(const r of result)assert.deepEqual(r.boxes,r.source);
   if(looking){assert(result.every(r=>!r.round&&!r.hostile));if(g===0)assert(result[0].boxes.some(b=>b.id===target&&!b.open));else assert(result[0].boxes.every(b=>b.id!==target||!b.open));}else assert(result[0].boxes.some(b=>b.id===target&&b.open===opened));
   if(combat){assert(result[1].boxes.some(b=>b.id===target&&b.open===opened));assert(result.every(r=>r.hostile&&r.round?.owner===turnOwner&&!r.round.interrupt));assert.deepEqual(result[0].round,result[1].round);assert.equal(result[0].round.round,1);assert.equal(result[0].round.index,0);
    assert.deepEqual(result.map(r=>r.privates.map(p=>p.profile)),[[51],[52]]);
    assert.equal(result[wi].privates[0].ap,ap-3*(g-1));assert.equal(result[li].privates[0].ap,otherAP);
   }else{assert(!result[1].boxes.some(b=>b.id===target));assert(result[1].boxes.some(b=>b.id===other&&b.open));}
   await Promise.all(pages.map((p,i)=>p.locator('#canvas').screenshot({path:path.join(root,label+'-owner'+(i+1)+'.png')})));
   return result;
  }
  await Promise.all(pages.map(p=>p.getByText(/Ligados: 2\/2/).waitFor({timeout:60000})));
  const initial=await pair(phase+'-initial',generation,phase==='reload');const owner=pages[wi],peer=pages[li];
  if(looking){
   const lookGrid=Number(rawTurnOwner),beforeDir=Number(rawAP),afterDir=Number(rawOtherAP);
   const mine=v=>v[0].own.find(a=>a.id===51),sameState=(a,b)=>{assert.equal(mine(a).grid,mine(b).grid);assert.equal(mine(a).height,mine(b).height);assert.deepEqual(a.map(v=>v.privates),b.map(v=>v.privates));assert.deepEqual(a[1].own,b[1].own);assert.deepEqual(a[1].boxes,b[1].boxes);};
   if(phase==='open'){
    assert.equal(mine(initial).direction,beforeDir);const lookButton=owner.locator('#replica-look');assert(await lookButton.isVisible());await lookButton.click();
    const pos=await owner.evaluate(g=>{const n=Module._sc13ReplicaV2GridScreen(g),c=Module.canvas,r=c.getBoundingClientRect();return n<0?null:{x:r.left+(n>>>16)*r.width/c.width,y:r.top+(n&65535)*r.height/c.height};},lookGrid);assert(pos);
    await owner.evaluate(()=>window.coopReplica.dropReply());await owner.mouse.click(pos.x,pos.y);
    const request=(await state(owner)).request;assert(request&&request.action==='look'&&request.grid===lookGrid&&request.actor===51&&request.turnGeneration===generation);
    fs.writeFileSync(path.join(root,'browser-request.json'),JSON.stringify(request),{mode:0o600});
    await owner.locator('#replica-reconnect').waitFor({state:'visible',timeout:60000});await owner.locator('#replica-reconnect').click();await owner.locator('#replica-retry').waitFor({state:'visible',timeout:60000});await owner.locator('#replica-retry').click();
    await owner.waitForFunction(id=>{const s=window.coopReplica.get();return s.lastCommand?.requestId===id&&s.lastCommand.result==='applied'&&s.lastCommand.outcome==='complete';},request.requestId,{timeout:60000});
    const final=await pair('original-look-after-retry',generation+1,false);assert.equal(mine(final).direction,afterDir);sameState(initial,final);
    fs.writeFileSync(path.join(root,'browser-look.json'),JSON.stringify({initial,final,revoked:!final[0].boxes.some(b=>b.id===target),retry:true}));
   }else{
    assert.equal(mine(initial).direction,afterDir);const prior=JSON.parse(fs.readFileSync(path.join(root,'browser-request.json'),'utf8'));
    await owner.evaluate(r=>window.coopReplica.queueCommand(r.action,r),prior);
    await owner.waitForFunction(id=>{const s=window.coopReplica.get();return s.lastCommand?.requestId===id&&s.lastCommand.result==='applied';},prior.requestId,{timeout:60000});
    const final=await pair('look-reload-retry',generation,false);assert.equal(mine(final).direction,afterDir);sameState(initial,final);
    fs.writeFileSync(path.join(root,'browser-look-reload.json'),JSON.stringify({initial,final,retry:true}));
   }
   return;
  }
  if(pickup)assert(initial.every(x=>Array.isArray(x.contents)&&x.contents.length===0));
  const checkInventory=async()=>{const a=await state(owner),b=await state(peer),mine=a.state.privates.find(p=>p.profile===actor).inventory,theirs=b.state.privates.find(p=>p.profile===otherActor).inventory;assert.equal(mine.filter(i=>i.item===243&&i.condition===73).reduce((n,i)=>n+i.count,0),1);assert(!theirs.some(i=>i.item===243));};
  assert.equal(await peer.locator('#replica-container option').evaluateAll((rows,id)=>rows.some(r=>Number(r.value)===id),target),combat);
  if(combat){await peer.locator('#replica-container').selectOption(String(target));assert(await peer.locator('#replica-container-use').isDisabled());assert.equal((await state(peer)).request,null);}
  if(phase==='open'){
   await owner.locator('#replica-container').selectOption(String(target));
   await owner.waitForFunction(()=>!document.querySelector('#replica-container-use').disabled,{},{timeout:30000});
   // Deliberately lose the applied response, then exercise real Retry UI.
   const request=await owner.evaluate(()=>{window.coopReplica.dropReply();document.querySelector('#replica-container-use').click();return window.coopReplica.get().request;});
   assert(request&&request.action===(combat?'combat-container-open':'container-open')&&request.grid===target&&request.actor===actor);
   fs.writeFileSync(path.join(root,'browser-request.json'),JSON.stringify(request),{mode:0o600});
   await owner.locator('#replica-reconnect').waitFor({state:'visible',timeout:60000});
   await owner.locator('#replica-reconnect').click();await owner.locator('#replica-retry').waitFor({state:'visible',timeout:60000});
   await owner.locator('#replica-retry').click();
   await owner.waitForFunction(id=>{const s=window.coopReplica.get();return s.lastCommand?.requestId===id&&s.lastCommand.result==='applied'&&s.lastCommand.outcome==='complete';},request.requestId,{timeout:60000});
   const final=await pair('opened-after-retry',generation+1,true);
   assert.equal((await state(owner)).lastCommand.generation,generation+1);if(combat)assert(request.turnRound===1&&request.turnIndex===0&&request.turnGeneration===generation&&!request.turnInterrupt);
   fs.writeFileSync(path.join(root,'browser-open.json'),JSON.stringify({initial,final,retry:true}));
   if(pickup){
    assert(final[0].contents.length===1&&final[0].contents[0].item===243&&final[0].contents[0].grid===target);if(combat){assert.deepEqual(final[0].contents,final[1].contents);assert.deepEqual(final[0].round,initial[0].round);assert.equal(final[li].privates[0].ap,initial[li].privates[0].ap);}else{assert.equal(final[1].contents.length,0);}
    const item=final[0].contents[0];await owner.locator('#replica-container-item').selectOption(String(item.id));
    await owner.waitForFunction(()=>!document.querySelector('#replica-container-pickup').disabled,{},{timeout:30000});
    if(combat){await peer.locator('#replica-container-item').selectOption(String(item.id));assert(await peer.locator('#replica-container-pickup').isDisabled());assert.equal((await state(peer)).request,null);}else{assert(await peer.locator('#replica-container-item-label').isHidden());}
    const request=await owner.evaluate(()=>{window.coopReplica.dropReply();document.querySelector('#replica-container-pickup').click();return window.coopReplica.get().request;});
    assert(request&&request.action===(combat?'combat-container-pickup':'container-pickup')&&request.groundId===item.id&&request.grid===target&&request.actor===actor);
    if(combat)assert(request.turnRound===1&&request.turnIndex===0&&request.turnGeneration===generation+1&&!request.turnInterrupt);
    fs.renameSync(path.join(root,'browser-request.json'),path.join(root,'browser-open-request.json'));
    fs.writeFileSync(path.join(root,'browser-request.json'),JSON.stringify(request),{mode:0o600});
    await owner.locator('#replica-reconnect').waitFor({state:'visible',timeout:60000});await owner.locator('#replica-reconnect').click();await owner.locator('#replica-retry').waitFor({state:'visible',timeout:60000});await owner.locator('#replica-retry').click();
    await owner.waitForFunction(id=>{const s=window.coopReplica.get();return s.lastCommand?.requestId===id&&s.lastCommand.result==='applied'&&s.lastCommand.outcome==='complete';},request.requestId,{timeout:60000});
    const collected=await pair('picked-after-retry',generation+2,true);assert(collected.every(r=>r.contents.length===0));if(combat){assert.deepEqual(collected[0].round,initial[0].round);assert.equal(collected[li].privates[0].ap,initial[li].privates[0].ap);}await checkInventory();assert.equal((await state(owner)).lastCommand.generation,generation+2);
    fs.writeFileSync(path.join(root,'browser-pickup.json'),JSON.stringify({before:final,after:collected,retry:true}));
   }

  }else{
   await owner.locator('#replica-container').selectOption(String(target));assert(await owner.locator('#replica-container-use').isDisabled());
   const prior=JSON.parse(fs.readFileSync(path.join(root,'browser-request.json'),'utf8'));
   await owner.evaluate(r=>window.coopReplica.queueCommand(r.action,r),prior);
   await owner.waitForFunction(id=>{const s=window.coopReplica.get();return s.lastCommand?.requestId===id&&s.lastCommand.result==='applied';},prior.requestId,{timeout:60000});
   assert.equal((await state(owner)).lastCommand.generation,generation);
   const final=await pair('reload-retry',generation,true);if(pickup){assert(final.every(r=>r.contents.length===0));await checkInventory();assert(await owner.locator('#replica-container-item-label').isHidden());}
   fs.writeFileSync(path.join(root,'browser-reload.json'),JSON.stringify({initial,final,retry:true}));
  }
 }finally{await browser.close()}
})().catch(e=>{console.error('QA browser failed:',e.message);process.exitCode=1});
