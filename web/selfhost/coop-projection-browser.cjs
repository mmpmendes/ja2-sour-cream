const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const [base,password,cid,data,artifacts]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const pages=[],diagnostics=[];
 try{
   for(const username of ['owner','Alice']){
     const ctx=await browser.newContext({viewport:{width:1080,height:840}});
     const login=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});
     assert.equal(login.status(),200);
     const p=await ctx.newPage();pages.push(p);
     p.on('pageerror',e=>diagnostics.push(username+': '+e.message));
     p.on('console',m=>{if(m.type()==='error')console.error(username,m.text().slice(0,200));});
     await p.goto(base+'/coop/replica/'+cid);
     await p.locator('#replica-folder').waitFor({timeout:30000});
     await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});
     await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});
     await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});
     await p.locator('#replica-start').click();
     await p.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});
     const init=await p.evaluate(()=>window.coopReplica.get());assert(init.lastDraw,init.error||JSON.stringify(init));
     assert.equal(await p.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);
   }
   const [a,b]=pages;
   const state=p=>p.evaluate(()=>window.coopReplica.get());
   await a.getByText(/Ligados: 2\/2/).waitFor();await b.getByText(/Ligados: 2\/2/).waitFor();
   const aa=await state(a),bb=await state(b);
   assert.equal(aa.profile,51);assert.equal(bb.profile,52);
   assert.equal(aa.state.private.profile,51);assert.equal(bb.state.private.profile,52);
   assert.equal(aa.state.actors.length,1);assert.equal(bb.state.actors.length,1);
   assert.equal(aa.state.actors[0].id,51);assert.equal(bb.state.actors[0].id,52);
   assert.notDeepEqual(aa.state.private.inventory,bb.state.private.inventory);
   assert.match(await a.locator('#replica-identity').textContent(),/Alpha/);
   assert.match(await b.locator('#replica-identity').textContent(),/Bravo/);
   await a.screenshot({path:artifacts+'/replica-alpha.png'});await b.screenshot({path:artifacts+'/replica-bravo.png'});
   await a.locator('#pan-right').click();
   await a.waitForFunction(n=>window.coopReplica.get().frames>n,aa.frames);
   const moved=await state(a),still=await state(b);
   assert.notEqual(moved.lastDraw.x,aa.lastDraw.x);assert.deepEqual(still.camera,bb.camera);
   assert.equal(moved.lastDraw.clock,aa.lastDraw.clock);assert.equal(still.lastDraw.cycle,bb.lastDraw.cycle);
   await a.evaluate(()=>window.coopReplica.disconnect());
   await a.getByText('Ligação interrompida.').waitFor();
   await b.getByText(/Ligados: 1\/2/).waitFor();
   await a.locator('#replica-reconnect').click();
   await a.waitForFunction(n=>window.coopReplica.get().snapshots>n,moved.snapshots);
   const after=await state(a);assert.equal(after.profile,51);assert.equal(after.epoch,aa.epoch);assert(after.state.rev>=aa.state.rev);
   await b.getByText(/Ligados: 2\/2/).waitFor();
   assert.equal(await a.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);
   if(process.env.SOURCREAM_COOP_COMMAND_PROOF==='1'){
     const result=async(p)=>{await p.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:20000});return (await state(p)).lastCommand;};
     const submit=async(p,action,override={})=>{await p.evaluate(([a,o])=>window.coopReplica.queueCommand(a,o),[action,override]);return result(p);};
     assert.equal((await submit(a,'crouch',{actor:52})).result,'forbidden');
     assert.equal((await submit(a,'crouch',{epoch:0})).result,'invalid');
     assert.equal((await submit(a,'crouch',{epoch:aa.epoch+1})).result,'stale-epoch');
     await b.evaluate(()=>window.coopReplica.disconnect());
     await a.getByText(/Ligados: 1\/2/).waitFor();
     assert.equal((await submit(a,'crouch')).result,'absent');
     await b.locator('#replica-reconnect').click();
     await a.getByText(/Ligados: 2\/2/).waitFor();await b.getByText(/Ligados: 2\/2/).waitFor();
     const beforeAction=await state(a),beforeB=await state(b);
     await a.locator('#replica-crouch').click();
     const applied=await result(a);assert.equal(applied.result,'applied');assert.equal(applied.generation,1);
     await a.waitForFunction(n=>window.coopReplica.get().state.rev>n,beforeAction.state.rev);
     const crouched=await state(a);assert(crouched.deltas>beforeAction.deltas);
     assert.notEqual(crouched.state.actors[0].animation,beforeAction.state.actors[0].animation);
     assert.deepEqual((await state(b)).state.actors,beforeB.state.actors);
     // A real committed reply is deliberately discarded before application
     // handling; close that actual socket, then retry exactly the same ID.
     await a.evaluate(()=>window.coopReplica.dropReply());
     await a.locator('#replica-stand').click();
     await a.getByText('Ligação interrompida.').waitFor({timeout:20000});
     const lost=(await state(a)).request;assert(lost);
     const saved=await a.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-command:')).map(k=>JSON.parse(sessionStorage.getItem(k))));
     assert.deepEqual(saved,[lost]);
     // Also lose the page itself, restoring only the pending command metadata.
     await a.reload();
     await a.waitForFunction(()=>window.coopReplica?.get().request!==null&&window.coopReplica?.get().request!==undefined);
     assert.deepEqual((await state(a)).request,lost);
     await a.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});
     await a.locator('#replica-folder').setInputFiles(data,{timeout:120000});
     await a.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});
     await a.locator('#replica-start').click();
     await a.waitForFunction(()=>window.coopReplica.get().state!==null,{},{timeout:150000});
     await a.getByText(/Ligados: 2\/2/).waitFor();
     await a.locator('#replica-retry').click();
     const replay=await result(a);
     assert.equal(replay.result,'applied');assert.equal(replay.requestId,lost.requestId);assert.equal(replay.generation,2);
     assert.equal(await a.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('sc13-command:')).length),0);
     assert.equal(await a.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);
     const restored=await state(a);assert.equal(restored.generation,2);
     assert.equal((await submit(a,'stand',lost)).generation,2);
     assert.equal((await submit(a,'crouch',{...lost,action:'crouch'})).result,'conflict');
     assert.equal((await state(a)).generation,2);
     console.log(JSON.stringify({applied,replay,rev:crouched.state.rev,otherUnchanged:true,zeroSaveBrowser:true}));
     console.log('PASS actual posture, private delta, absent/wrong-owner/stale rejection, transport loss and cached command replay');
   }
   // Deterministic local-only presentation regression after disconnect.
   // The exact coordinates/grid pair came from an authorized real game
   // projection while a soldier was interpolating. Never send these
   // fixture frames to the server or change an authoritative checkpoint.
   const renderPrior=await state(a);await a.evaluate(()=>window.coopReplica.disconnect());
   await a.getByText('Ligação interrompida.').waitFor();
   const replayGrid=await a.evaluate(async ({snapshot,profile,view,seq,camera})=>{
    const {encodeFrame}=await import('/coop/projection.mjs');const rows=[];
    for(const [i,grid] of [6615,6775].entries()){
     const frame=structuredClone(snapshot),actor=frame.actors.find(x=>x.id===profile);actor.grid=grid;actor.x=559.129;actor.y=421.857;
     Module.FS.writeFile('/sc13-v2-frame',encodeFrame(frame,profile,view,seq+i+1,camera.x,camera.y,profile));
     if(Module._sc13ReplicaV2Draw()!==1)throw Error('Local draw unavailable');
     if(Module.FS.analyzePath('/sc13-v2-error').exists)throw Error(Module.FS.readFile('/sc13-v2-error',{encoding:'utf8'}));
     const ack=Module.FS.readFile('/sc13-v2-ack',{encoding:'utf8'}).trim().split('\n').find(x=>x.startsWith('A '+profile+' '));
     rows.push(ack.split(' ').slice(1).map(Number));
    }return rows;
   },{snapshot:renderPrior.state,profile:renderPrior.profile,view:renderPrior.view,seq:renderPrior.lastDraw.seq,camera:renderPrior.camera});
   assert.deepEqual(replayGrid.map(r=>r[1]),[6615,6775]);
   assert(replayGrid.every(r=>Math.abs(r[2]-559.129)<=.005&&Math.abs(r[3]-421.857)<=.005));
   console.log('PASS local original projected grid is independent from interpolated coordinates, including grid-only change');
   // Disconnected renderer only, choose an original door from the locally
   // installed static map. Never send these fixture door states to server.
   const doorProof=await a.evaluate(async ({snapshot,profile,view,seq,camera})=>{
    const {encodeFrame}=await import('/coop/projection.mjs');let grid=-1,baseline=-1;
    for(let i=0;i<25600;i++){const value=Module._sc13ReplicaV2DoorState(i);if(value===0||value===1){grid=i;baseline=value;break;}}
    if(grid<0)throw Error('Local original map has no door fixture');
    const draw=(doors,n)=>{
     Module.FS.writeFile('/sc13-v2-frame',encodeFrame(snapshot,profile,view,n,camera.x,camera.y,profile,doors));
     if(Module._sc13ReplicaV2Draw()!==1)throw Error('Local draw unavailable');
     if(Module.FS.analyzePath('/sc13-v2-error').exists)throw Error(Module.FS.readFile('/sc13-v2-error',{encoding:'utf8'}));
     return Module.FS.readFile('/sc13-v2-ack',{encoding:'utf8'}).trim().split('\n').filter(x=>x.startsWith('D ')).map(x=>x.split(' ').slice(1).map(Number));
    };
    const changed=draw([{id:grid,open:!baseline}],seq+3);const unchanged=draw([{id:grid,open:!baseline}],seq+4);const reset=draw([],seq+5);
    return {grid,baseline,changed,unchanged,reset,restored:Module._sc13ReplicaV2DoorState(grid)};
   },{snapshot:renderPrior.state,profile:renderPrior.profile,view:renderPrior.view,seq:renderPrior.lastDraw.seq,camera:renderPrior.camera});
   assert.deepEqual(doorProof.changed,[[doorProof.grid,1-doorProof.baseline]]);assert.deepEqual(doorProof.unchanged,doorProof.changed);assert.deepEqual(doorProof.reset,[]);assert.equal(doorProof.restored,doorProof.baseline);
   console.log('PASS local original door geometry exact state, idempotent and restores base when no longer authorized');
   assert.deepEqual(diagnostics,[]);
   console.log(JSON.stringify({alpha:{profile:aa.profile,actors:aa.state.actors.length,inventory:aa.state.private.inventory.length,camera:aa.lastDraw,pan:moved.lastDraw},bravo:{profile:bb.profile,actors:bb.state.actors.length,inventory:bb.state.private.inventory.length,camera:bb.lastDraw},reconnected:{epoch:after.epoch,rev:after.state.rev,snapshots:after.snapshots},zeroSaves:true}));
   console.log('PASS two independent authenticated WASM renderers, private projections, local cameras and reconnect without saves');
 }catch(e){for(let i=0;i<pages.length;i++){const p=pages[i];console.error('DIAGNOSTIC',i,await p.evaluate(()=>({status:document.querySelector('#replica-status')?.textContent,client:window.coopReplica?.get()})).catch(()=>null));await p.screenshot({path:artifacts+'/replica-fail-'+i+'.png'}).catch(()=>{});}throw e;}
 finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
