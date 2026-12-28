const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=[];for(const username of ['owner','Alice']){
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   await ctx.addInitScript(()=>{const send=WebSocket.prototype.send;WebSocket.prototype.send=function(data){try{const m=JSON.parse(data);if(m.account&&m.op){window.qaCoopSocket=this;window.qaCoopAccount=m.account;}}catch{}return send.call(this,data);};const add=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,callback,...opts){if(type!=='message'||typeof callback!=='function')return add.call(this,type,callback,...opts);return add.call(this,type,function(e){try{const d=JSON.parse(e.data);if(d.projection)window.qaLastOwnProjection=d.projection;}catch{}return callback.call(this,e);},...opts);};});
   pages.push(await ctx.newPage());
  }
  await Promise.all(pages.map(async page=>{await page.goto(base+'/coop');await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(()=>{const s=window.coopReplica?.get();return !!s&&(!!s.error||!!s.engineReady&&s.epoch>0);},{},{timeout:150000});}));
  await Promise.all(pages.map(p=>p.getByText(/Ligados: 2\/2/).waitFor({timeout:60000})));
  const allowRealtime=process.env.SOURCREAM_COOP_INTEGRATED_REALTIME_EXPLORE==='1',careful=process.env.SOURCREAM_COOP_INTEGRATED_CAREFUL_GAMEPLAY==='1';
  const keepInterruptAP=process.env.SOURCREAM_COOP_INTEGRATED_KEEP_INTERRUPT_AP==='1';
  const peacefulExplore=process.env.SOURCREAM_COOP_INTEGRATED_PEACEFUL_EXPLORE==='1';if(peacefulExplore)assert(allowRealtime&&careful);
  try{await Promise.all(pages.map(p=>p.waitForFunction(m=>{const s=window.coopReplica.get();return s.generation===m.generation&&s.world===m.world&&(m.allowRealtime||s.round)&&s.hostile!==m.peacefulExplore&&(!s.state||!!s.lastDraw)&&!s.error;},{...manifest,allowRealtime,peacefulExplore},{timeout:30000})));}catch(e){const views=await Promise.all(pages.map(p=>p.evaluate(()=>{const s=window.coopReplica.get();return {view:s.view,epoch:s.epoch,generation:s.generation,world:s.world,round:s.round,hostile:s.hostile,sector:s.localSector,draw:!!s.lastDraw,actors:s.state?.privates?.map(x=>x.profile),error:s.error,busy:s.commandBusy};})));console.log('Public restart combat diagnostics',JSON.stringify(views));throw e;}
  const view=p=>p.evaluate(()=>window.coopReplica.get());
  const initial=await Promise.all(pages.map(view));assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&(allowRealtime||s.round)&&s.hostile!==peacefulExplore&&(!s.state||s.lastDraw)&&!s.error)&&initial.some(s=>s.state&&s.lastDraw));
  assert.deepEqual(initial[0].round,initial[1].round);
  if(process.env.SOURCREAM_COOP_INTEGRATED_BATTLE_OBSERVE_ONLY==='1'){
   for(const [i,page] of pages.entries())if(initial[i].state&&initial[i].lastDraw)await page.locator('#canvas').screenshot({path:artifact+'/player-'+(i+1)+'-view.png'});
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:initial[0].generation,epoch:initial[0].epoch,world:manifest.world,observeOnly:true,turns:0,steps:0,reloads:0,states:initial}));console.log('PASS original battle observations without game action',JSON.stringify({generation:initial[0].generation,round:initial[0].round}));return;
  }
  const own=(s,id)=>s.state?.actors.find(a=>a.owner===s.view&&a.id===id);
  const initialLife=new Map(initial.flatMap(s=>(s.state?.privates??[]).map(p=>[s.view+':'+p.profile,p.life])));
  const rescue=process.env.SOURCREAM_COOP_INTEGRATED_HELP_MANEUVER==='1';
  const aidThreshold=Number(process.env.SOURCREAM_COOP_INTEGRATED_AID_THRESHOLD??10);assert(Number.isInteger(aidThreshold)&&aidThreshold>=1&&aidThreshold<=10);
  let reportedHelp=null;
  if(rescue){
   for(const ownView of initial){
    const casualty=ownView.state?.privates?.filter(p=>p.life>0&&p.condition?.bleeding>=10).sort((a,b)=>b.condition.bleeding-a.condition.bleeding)[0];
    if(!casualty)continue;const actor=own(ownView,casualty.profile);if(!actor)continue;
    const sender=pages[ownView.view-1],peer=pages[2-ownView.view],msg='Preciso de assistência, mercenário '+casualty.profile+', posição '+actor.grid+', hemorragia '+casualty.condition.bleeding+'.';
    await sender.locator('#replica-comms').click();await sender.locator('#chat-input').fill(msg);await sender.locator('#chat-send').click();
    await sender.locator('#chat-log').getByText(msg,{exact:true}).waitFor();await sender.locator('.chat-close').click();
    await peer.locator('#replica-comms').click();const received=peer.locator('#chat-log').getByText(msg,{exact:true});await received.waitFor({timeout:15000});
    const match=(await received.textContent()).match(/mercenário (\d+), posição (\d+)/);assert(match);reportedHelp={owner:ownView.view,profile:Number(match[1]),grid:Number(match[2])};
    await peer.locator('.chat-close').click();console.log('Own urgent help request delivered through original multiplayer chat');break;
   }
  }
  const scanTarget=view=>{const x=Number(process.env['SOURCREAM_COOP_INTEGRATED_EXPLORE_TARGET_X_'+view]??process.env.SOURCREAM_COOP_INTEGRATED_EXPLORE_TARGET_X??80),y=Number(process.env['SOURCREAM_COOP_INTEGRATED_EXPLORE_TARGET_Y_'+view]??process.env.SOURCREAM_COOP_INTEGRATED_EXPLORE_TARGET_Y??80);assert(Number.isInteger(x)&&Number.isInteger(y)&&x>0&&x<159&&y>0&&y<159);return {x,y};};
  const personal=(s,id)=>s.state?.privates?.find(p=>p.profile===id);
  const key=r=>r?`${r.encounter}:${r.round}:${r.index}:${r.owner}:${r.interrupt}`:null;
  const dist=(x,y)=>Math.abs(x%160-y%160)+Math.abs(Math.floor(x/160)-Math.floor(y/160));
  const actions=[];let turns=0,steps=0,aids=0,reloads=0,contacts=0,walks=0,equips=0;let surrenderRefusals=0;let surrenderAccepts=0;
  // The player's own previously displayed inventory may be remembered
  // across a development run; no other player's view or hidden state is
  // used to choose equipment. The game still validates each swap.
  const remembered=new Map();
  if(process.env.SOURCREAM_COOP_INTEGRATED_GAME_EQUIP_MEMORY){
   const old=JSON.parse(fs.readFileSync(process.env.SOURCREAM_COOP_INTEGRATED_GAME_EQUIP_MEMORY,'utf8'));
   for(const ownView of old.states??[])for(const p of ownView.state?.privates??[]){
    if(p.condition?.gameRounds>=0){const held=p.inventory.find(x=>x.slot===5);if(held)remembered.set(ownView.view+':'+p.profile,held.item);}
   }
  }

  async function synchronized(){
   const until=Date.now()+60000;while(Date.now()<until){const s=await Promise.all(pages.map(view));if(s.some(x=>x.error)){const diag=await Promise.all(pages.map(async(p,i)=>({view:s[i].view,generation:s[i].generation,error:s[i].error,mismatch:s[i].renderMismatch,state:s[i].state,projection:await p.evaluate(()=>window.qaLastOwnProjection??null),ack:await p.evaluate(()=>Module.FS.analyzePath('/sc13-v2-ack').exists?Module.FS.readFile('/sc13-v2-ack',{encoding:'utf8'}):null)})));fs.writeFileSync(artifact+'/integrated-public-view-error.json',JSON.stringify(diag));console.log('Public client error',JSON.stringify(diag.map(x=>({view:x.view,generation:x.generation,error:x.error,mismatch:x.mismatch}))));throw Error('Original game view error');}if(s[0].generation===s[1].generation&&key(s[0].round)===key(s[1].round)&&s.every(x=>!x.request&&!x.commandBusy)&&(!process.env.SOURCREAM_COOP_INTEGRATED_RENDER_SETTLED||s.every(x=>!x.state||x.lastDraw?.rev===x.state.rev)))return s;await sleep(100);}
   throw Error('Game views did not converge');
  }
  async function act(page,label,before,fn,maybeNoDispatch=false){
   const req=before.lastCommand?.requestId??null;await fn();
   if(maybeNoDispatch){try{await page.waitForFunction(prev=>{const s=window.coopReplica.get();return s.request||s.lastCommand&&s.lastCommand.requestId!==prev;},req,{timeout:4000});}
    catch(e){if(e.name!=='TimeoutError')throw e;return null;}}
   const acceptSurrender=process.env.SOURCREAM_COOP_INTEGRATED_ACCEPT_SURRENDER==='1',mayRespond=acceptSurrender||process.env.SOURCREAM_COOP_INTEGRATED_REFUSE_SURRENDER==='1';
   await page.waitForFunction(({prev,mayRespond})=>{const s=window.coopReplica.get(),c=s.lastCommand;return c&&c.requestId!==prev||mayRespond&&s.surrenderView?.canVote;},{prev:req,mayRespond},{timeout:120000});
   const pending=await view(page);
   if(mayRespond&&pending.surrenderView?.canVote){
    const peer=pages.find(x=>x!==page),other=await view(peer);
    const owners=pending.surrenderView.owners,ownBit=1<<(pending.view-1),peerBit=1<<(other.view-1);
    assert(owners&ownBit);
    if(owners&peerBit){
     await peer.waitForFunction(()=>window.coopReplica.get().surrenderView?.canVote,{},{timeout:20000});
     assert.equal((await view(peer)).surrenderView.owners,owners);
     // A sole yes must not submit the native decision. A second player's
     // refusal vetoes surrender; acceptance means both explicitly agree.
     await page.locator('[data-surrender-choice="9"]').click();
     await Promise.all(pages.map(p=>p.waitForFunction(bit=>{const s=window.coopReplica.get();return s.surrenderView?.yes===bit&&s.surrenderView.no===0&&s.commandBusy;},ownBit,{timeout:20000})));
     assert(await page.locator('[data-surrender-choice="9"]').isDisabled());
     assert((await view(page)).lastCommand===null||(await view(page)).lastCommand?.requestId===req);
     await peer.locator(`[data-surrender-choice="${acceptSurrender?9:10}"]`).click();
     console.log('PASS joint original surrender waited for both votes; second player '+(acceptSurrender?'accepted':'vetoed'));
    }else{
    assert.equal(owners,ownBit);assert(!other.surrenderView?.canVote);
    assert(await peer.locator('[data-surrender-choice="9"]').isDisabled());
    assert(await peer.locator('[data-surrender-choice="10"]').isDisabled());
    if(process.env.SOURCREAM_COOP_INTEGRATED_SURRENDER_AUTH_PROBE==='1'){
     const forged=await peer.evaluate(({epoch,operation,revision})=>new Promise((resolve,reject)=>{
      const ws=window.qaCoopSocket,account=window.qaCoopAccount,requestId=crypto.randomUUID().replaceAll('-','');
      if(!ws||!account)return reject(Error('test peer socket not ready'));
      const timer=setTimeout(()=>{ws.removeEventListener('message',onMessage);reject(Error('missing unauthorized vote reply'));},15000);
      function onMessage(e){const data=JSON.parse(e.data);if(data.npcChoice?.requestId===requestId){clearTimeout(timer);ws.removeEventListener('message',onMessage);resolve(data.npcChoice.result);}}
      ws.addEventListener('message',onMessage);ws.send(JSON.stringify({account,op:'npc-choice',npcChoice:{epoch,operation,revision,requestId,choice:9}}));
     }),{epoch:pending.epoch,operation:pending.surrenderView.operation,revision:pending.surrenderView.revision});
     assert.equal(forged,'forbidden');console.log('PASS authenticated nonparticipant forged surrender vote rejected');
    }
    await page.locator(`[data-surrender-choice="${acceptSurrender?9:10}"]`).click();
    console.log('Original surrender offer explicitly '+(acceptSurrender?'accepted':'refused')+' by sole affected player');
    }
    if(acceptSurrender)surrenderAccepts++;else surrenderRefusals++;
    await page.waitForFunction(prev=>{const c=window.coopReplica.get().lastCommand;return c&&c.requestId!==prev;},req,{timeout:120000});
   }

   const after=await view(page);assert.equal(after.world,manifest.world);assert(after.generation>=before.generation);
   const r=after.lastCommand;actions.push({player:after.view,actor:before.selectedProfile,kind:label,before:before.generation,after:after.generation,result:r.result,outcome:r.outcome??null});
   if(r.result==='applied')steps++;
   fs.writeFileSync(artifact+'/integrated-team-actions.json',JSON.stringify(actions));console.log('Original game action',after.view,before.selectedProfile,label,r.result,r.outcome??'',after.generation);return after;
  }
  async function chooseActor(page,id,turnKey){
   const before=await view(page);
   if(key(before.round)!==turnKey||!own(before,id)||!personal(before,id))return false;
   // The camera is intentionally independent; reselect the visible own
   // card to centre it on the moving character rather than endlessly
   // moving back at the edge of the previous viewport.
   const changed=before.selectedProfile!==id||careful&&turnKey===null;
   if(careful&&turnKey===null)await page.locator('#replica-squad-cards [data-profile="'+id+'"]').click();
   else if(changed)await page.locator('#replica-actor').selectOption(String(id));
   await page.locator('#canvas').scrollIntoViewIfNeeded();
   try{
    await page.waitForFunction(({id,prior,changed,turnKey})=>{
     const s=window.coopReplica.get(),r=s.round,k=r?`${r.encounter}:${r.round}:${r.index}:${r.owner}:${r.interrupt}`:null;
     if(k!==turnKey||!s.state?.privates?.some(p=>p.profile===id))return true;
     return s.selectedProfile===id&&s.lastDraw&&s.state&&s.lastDraw.rev===s.state.rev&&(!changed||s.lastDraw.seq>prior)&&!s.request&&!s.commandBusy;
    },{id,prior:before.lastDraw?.seq??0,changed,turnKey},{timeout:15000});
   }catch(e){
    if(e.name!=='TimeoutError')throw e;
    const s=await view(page);fs.writeFileSync(artifact+'/integrated-team-selection-diagnostic.json',JSON.stringify({view:s.view,selected:s.selectedProfile,expected:id,round:s.round,revision:s.state?.rev,draw:s.lastDraw,camera:s.camera,busy:s.commandBusy,request:!!s.request,own:s.state?.privates?.map(p=>p.profile)}));
    return false;
   }
   const s=await view(page);return key(s.round)===turnKey&&s.selectedProfile===id&&!!own(s,id)&&!!personal(s,id);
  }
  async function walkVisible(page,s,grid){
   if(s.state.actors.some(x=>x.grid===grid))return null;
   await page.locator('#canvas').scrollIntoViewIfNeeded();
   const pos=await page.evaluate(g=>{const n=Module._sc13ReplicaV2GridScreen(g);if(n<0)return null;const c=document.querySelector('#canvas'),r=c.getBoundingClientRect();const x=r.left+(n>>>16)*r.width/c.width,y=r.top+(n&65535)*r.height/c.height;return document.elementFromPoint(x,y)===c?{x,y}:null;},grid);
   if(!pos)return null;return act(page,'original walk',s,()=>page.mouse.click(pos.x,pos.y),true);
  }
  let realtimeMoves=0,realtimeWaits=0,doorActions=0,lookActions=0;
  const guided=process.env.SOURCREAM_COOP_INTEGRATED_GUIDED_SCREEN==='1';
  const guidedCombat=process.env.SOURCREAM_COOP_INTEGRATED_GUIDED_COMBAT==='1';let guidedCombatMoves=0;
  const roomMotion=process.env.SOURCREAM_COOP_INTEGRATED_ROOM_MOTION_CASE==='1';
  const seenRooms=[new Set(),new Set()],roomTransitions=[];
  async function checkRoomMotion(states){
   if(!roomMotion)return;
   assert(states.every(v=>Array.isArray(v.state?.rooms)));
   for(const v of states){
    const i=v.view-1,page=pages[i];
    for(const room of v.state.rooms){
     assert.equal(await page.evaluate(r=>Module._sc13ReplicaV2RoomState(r),room),1);
     if(!seenRooms[i].has(room)){
      seenRooms[i].add(room);
      const peer=states[1-i],peerPage=pages[1-i],exclusive=!peer.state.rooms.includes(room)&&!seenRooms[1-i].has(room);
      const peerHidden=exclusive&&await peerPage.evaluate(r=>Module._sc13ReplicaV2RoomState(r),room)===0;
      roomTransitions.push({view:v.view,room,generation:v.generation,exclusive:peerHidden});
     }
    }
   }
   fs.writeFileSync(artifact+'/guided-room-transitions.json',JSON.stringify(roomTransitions));
  }
  if(guidedCombat){
   // A local test player makes ordinary screen choices on the active
   // player's actual authenticated view. Never offer foreign units or
   // issue the other player's action, and never advance turns implicitly.
   assert(careful&&initial[0].round);
   const max=Number(process.env.SOURCREAM_COOP_INTEGRATED_GUIDED_STEPS??4);assert(Number.isInteger(max)&&max>=1&&max<=12);
   for(let i=0;i<max;i++){
    const ss=await synchronized(),turn=ss[0].round;
    if(!turn||!turn.owner||!ss[0].hostile)break;
    const player=ss[turn.owner-1],page=pages[turn.owner-1],turnKey=key(turn),available=[];
    for(const p of (player.state?.privates??[]).filter(p=>p.life>=15&&p.condition?.available!==false&&!p.condition?.servicing)){
     if(!await chooseActor(page,p.profile,turnKey))continue;
     // The original turn receipt can precede the settled snapshot by a
     // fraction of a second. Only wait for normal available UI controls.
     await page.waitForFunction(()=>!document.querySelector('#replica-end-turn').disabled,{},{timeout:5000}).catch(e=>{if(e.name!=='TimeoutError')throw e;});
     const v=await view(page),canvas=page.locator('#canvas'),name='guided-'+i+'-'+player.view+'-'+p.profile+'.png';
     await canvas.screenshot({path:artifact+'/'+name});
     const box=await canvas.boundingBox();
     if(process.env.SOURCREAM_COOP_INTEGRATED_GUIDED_SIGHT==='1'){
      const pos=await page.evaluate(g=>{const n=Module._sc13ReplicaV2GridScreen(g),c=Module.canvas,r=c.getBoundingClientRect();return n<0?null:{x:r.left+(n>>>16)*r.width/c.width,y:r.top+(n&65535)*r.height/c.height};},own(v,p.profile).grid);
      if(pos)for(const [button,key,mode] of [['#replica-sight','End','los'],['#replica-cover','Delete','cover']]){
       if(!await page.locator(button).isVisible()||!await page.locator(button).isEnabled())continue;
       await canvas.focus();await page.mouse.move(pos.x,pos.y);await page.keyboard.down(key);
       try{
        await page.waitForFunction(m=>{const s=window.coopReplica.get(),t=document.querySelector('#replica-sight-status').textContent;return s.lastDraw?.overlayMode===m&&(s.lastDraw?.sightTiles>0||m==='cover'&&t.includes('sem contactos conhecidos'));},mode,{timeout:5000});
        await canvas.screenshot({path:artifact+'/'+name.replace('.png',mode==='los'?'-sight.png':'-cover.png')});
       }catch(e){if(e.name!=='TimeoutError')throw e;}
       finally{await page.keyboard.up(key);await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles===0,{},{timeout:10000});}
       const unchanged=await view(page);assert.equal(unchanged.generation,v.generation);assert.equal(unchanged.world,v.world);
      }
     }
     if(process.env.SOURCREAM_COOP_INTEGRATED_GUIDED_SIGHT==='1'&&v.state.actors.some(a=>a.owner===0&&(a.team===1||a.team===2))){
      const seq=(await view(page)).lastDraw?.seq??0;
      await canvas.focus();await page.keyboard.press('e');
      await page.waitForFunction(n=>window.coopReplica.get().lastDraw?.seq>n,seq,{timeout:5000});
      await canvas.screenshot({path:artifact+'/'+name.replace('.png','-contact.png')});
      const beforeReturn=(await view(page)).lastDraw?.seq??0;await page.keyboard.press('/');
      await page.waitForFunction(n=>window.coopReplica.get().lastDraw?.seq>n,beforeReturn,{timeout:5000});
      const unchanged=await view(page);assert.equal(unchanged.generation,v.generation);assert.equal(unchanged.world,v.world);
     }
     available.push({view:player.view,profile:p.profile,filename:name,width:box.width,height:box.height,grid:own(v,p.profile).grid,ap:personal(v,p.profile).ap,stance:own(v,p.profile).height,lookEnabled:await page.locator('#replica-look').isVisible()&&await page.locator('#replica-look').isEnabled(),endTurnEnabled:await page.locator('#replica-end-turn').isEnabled(),contacts:await page.locator('#replica-contact-label').isVisible()?await page.locator('#replica-contact option').evaluateAll(options=>options.map(o=>({id:Number(o.value),label:o.textContent}))):[]});
    }
    fs.writeFileSync(artifact+'/guided-'+i+'-ready.json',JSON.stringify({generation:ss[0].generation,round:turn,available}));
    const choicePath=artifact+'/guided-'+i+'-choice.json',until=Date.now()+150000;
    while(!fs.existsSync(choicePath)&&Date.now()<until)await sleep(250);
    if(!fs.existsSync(choicePath))break;
    const c=JSON.parse(fs.readFileSync(choicePath,'utf8'));if(c.stop===true)break;
    const offered=available.find(x=>x.view===c.view&&x.profile===c.profile);assert(offered&&c.view===turn.owner);
    if(!await chooseActor(page,c.profile,turnKey))break;
    const v=await view(page);assert.equal(v.generation,ss[0].generation);assert.equal(key(v.round),turnKey);
    let result=null;
    if(c.kind==='end-turn'){
     assert(offered.endTurnEnabled&&await page.locator('#replica-end-turn').isEnabled());
     result=await act(page,'original guided player end-turn',v,()=>page.locator('#replica-end-turn').click());if(result?.lastCommand.result==='applied')turns++;
    }else if(c.kind==='look'){
     assert(offered.lookEnabled&&await page.locator('#replica-look').isEnabled());
     assert(Number.isFinite(c.x)&&Number.isFinite(c.y)&&c.x>=0&&c.x<1&&c.y>=0&&c.y<1);
     const box=await page.locator('#canvas').boundingBox();
     result=await act(page,'original guided look direction',v,async()=>{await page.locator('#canvas').focus();await page.keyboard.press('l');assert.equal(await page.locator('#replica-look').getAttribute('aria-pressed'),'true');await page.mouse.click(box.x+c.x*box.width,box.y+c.y*box.height);},true);
     if(result?.lastCommand.result==='applied')lookActions++;
    }else if(c.kind==='contact'){
     assert(Number.isInteger(c.contact)&&offered.contacts.some(t=>t.id===c.contact)&&await page.locator('#replica-contact-use').isEnabled());
     await page.locator('#replica-contact').selectOption(String(c.contact));
     const aim=Number(c.aim??0);assert(Number.isInteger(aim)&&aim>=0&&aim<=4);
     if(v.gameAimEnabled)await page.locator('#replica-game-aim').selectOption(String(aim));
     result=await act(page,'original guided visible game contact',v,()=>page.locator('#replica-contact-use').click());if(result?.lastCommand.result==='applied')contacts++;
    }else{
     assert(Number.isFinite(c.x)&&Number.isFinite(c.y)&&c.x>=0&&c.x<1&&c.y>=0&&c.y<1);
     const box=await page.locator('#canvas').boundingBox();
     result=await act(page,'original guided combat walk',v,()=>page.mouse.click(box.x+c.x*box.width,box.y+c.y*box.height),true);
     if(result?.lastCommand.result==='applied'){guidedCombatMoves++;walks++;}
    }
    fs.writeFileSync(artifact+'/guided-'+i+'-result.json',JSON.stringify({generation:result?.generation??v.generation,result:result?.lastCommand??null}));
   }
  }else if(guided){
   // Development gameplay through genuine visible UI, not a save editor.
   // Snapshot each own actor's centred view; an external player selects a
   // visible pixel in THAT view. Native receives only the ordinary click.
   assert(allowRealtime&&careful&&!initial[0].round);
   const max=Number(process.env.SOURCREAM_COOP_INTEGRATED_GUIDED_STEPS??4);assert(Number.isInteger(max)&&max>=1&&max<=12);
   const stableGuided=process.env.SOURCREAM_COOP_INTEGRATED_KEEP_STABLE_WOUNDED==='1';
   const visibleAuto=process.env.SOURCREAM_COOP_INTEGRATED_VISIBLE_EXPLORE==='1';
   if(visibleAuto)assert(stableGuided&&process.env.SOURCREAM_COOP_INTEGRATED_GUIDED_SIGHT==='1'&&process.env.SOURCREAM_COOP_INTEGRATED_GUIDED_PATH==='1');
   const visited=new Map(),covered=new Map(),attempted=new Map(),failedPath=new Map(),lookAttempts=new Map(),dist=(a,b)=>Math.max(Math.abs(a%160-b%160),Math.abs(Math.floor(a/160)-Math.floor(b/160)));
   const seenFor=(m,key)=>{if(!m.has(key))m.set(key,new Set());return m.get(key);};
   if(visibleAuto&&process.env.SOURCREAM_COOP_INTEGRATED_VISIBLE_MEMORY){
    const memory=JSON.parse(fs.readFileSync(process.env.SOURCREAM_COOP_INTEGRATED_VISIBLE_MEMORY,'utf8'));
    assert.equal(memory.generation,manifest.generation);
    for(const [map,entries] of [[visited,memory.visited],[covered,memory.covered??[]]])for(const [key,grids] of entries){assert(/^\d:[0-9,]+$/.test(key)&&Array.isArray(grids)&&grids.length<=25600&&grids.every(g=>Number.isInteger(g)&&g>=0&&g<25600));map.set(key,new Set(grids));}
   }
   const guidedLife=new Map(initial.flatMap(v=>v.state.privates.map(p=>[v.view+':'+p.profile,p.life])));
   for(let i=0;i<max;i++){
    const ss=await synchronized();await checkRoomMotion(ss);
    if(roomMotion&&roomTransitions.some(r=>r.generation>manifest.generation&&r.exclusive))break;
    if(ss[0].round||!ss[0].hostile||ss.some(v=>v.state.privates.some(p=>p.condition?.bleeding>0||(!stableGuided&&p.life<55)||stableGuided&&(p.life<15||p.life<(guidedLife.get(v.view+':'+p.profile)??p.life)||p.noise))||stableGuided&&v.state.actors.some(t=>t.owner===0&&(t.team===1||t.team===2))))break;
    // Development player helper, not a game rule: rest any healthy own actor
    // before exhausting their breath. Only the authenticated private panels
    // participate; the already available original Aguardar button is used.
    if(visibleAuto&&ss.some(v=>v.state.privates.some(p=>p.life>=55&&Number.isInteger(p.condition?.breath)&&p.condition.breath<45))){
     const candidates=ss.flatMap(v=>v.state.privates.filter(p=>p.life>=55&&p.condition?.available&&!p.condition.servicing&&!p.condition.collapsed).map(p=>({v,p}))).sort((a,b)=>Number(b.p.condition.breath>=45)-Number(a.p.condition.breath>=45)||b.p.condition.breath-a.p.condition.breath||a.v.view-b.v.view||a.p.profile-b.p.profile);
     let waited=false;
     for(const {v,p} of candidates){
      const page=pages[v.view-1];if(!await chooseActor(page,p.profile,null))continue;
      const button=page.locator('#replica-battle-wait');
      try{await page.waitForFunction(()=>{const s=window.coopReplica.get(),el=document.querySelector('#replica-battle-wait');return s.round||!s.hostile||el&&!el.hidden&&!el.disabled;},{},{timeout:10000});}
      catch(e){if(e.name!=='TimeoutError')throw e;continue;}
      const before=await view(page);
      if(before.round||!before.hostile||before.generation!==ss[0].generation)break;
      if(!await button.isVisible()||!await button.isEnabled())continue;
      const result=await act(page,'original bounded fatigue recovery wait',before,()=>button.click(),true);
      if(!result)continue;
      if(result.lastCommand.result!=='applied')break;
      realtimeWaits++;waited=true;
      const after=await synchronized();
      console.log('Original authorized breath after wait',JSON.stringify(after.flatMap(v=>v.state.privates.map(p=>[v.view,p.profile,p.condition?.breath]))));
      break;
     }
     if(!waited)break;
     continue;
    }
    const available=[];
    for(const s of ss){
     const page=pages[s.view-1];
     for(const p of s.state.privates.filter(p=>p.life>=55&&p.condition?.available!==false&&!p.condition?.servicing)){
      if(!await chooseActor(page,p.profile,null))continue;
      const v=await view(page);const canvas=page.locator('#canvas');
      const name='guided-'+i+'-'+s.view+'-'+p.profile+'.png';
      await canvas.screenshot({path:artifact+'/'+name});
      const box=await canvas.boundingBox();let observedTiles=[],lookCentre=null;
      if(process.env.SOURCREAM_COOP_INTEGRATED_GUIDED_SIGHT==='1'&&await page.locator('#replica-sight').isVisible()){
       // A command receipt and the next fully settled snapshot can arrive
       // separately. Wait briefly for the read-only UI before choosing;
       // never force an unavailable original action.
       await page.waitForFunction(()=>!document.querySelector('#replica-sight').disabled,{},{timeout:5000}).catch(e=>{if(e.name!=='TimeoutError')throw e;});
       const pos=await page.locator('#replica-sight').isEnabled()?await page.evaluate(g=>{const n=Module._sc13ReplicaV2GridScreen(g),c=Module.canvas,r=c.getBoundingClientRect();return n<0?null:{x:r.left+(n>>>16)*r.width/c.width,y:r.top+(n&65535)*r.height/c.height};},own(v,p.profile).grid):null;
       if(pos){lookCentre={x:(pos.x-box.x)/box.width,y:(pos.y-box.y)/box.height};await canvas.focus();await page.mouse.move(pos.x,pos.y);await page.keyboard.down('End');
        try{
         await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles>0,{},{timeout:5000});
         const wanted=Number(process.env.SOURCREAM_COOP_INTEGRATED_GUIDED_SIGHT_RADIUS||4);
         assert(Number.isInteger(wanted)&&wanted>=4&&wanted<=11);
         let radius=Number((await page.locator('#replica-sight-status').textContent()).match(/raio (\d+)/)?.[1]);
         assert(Number.isInteger(radius)&&radius>=4&&radius<=11);
         while(radius!==wanted){const next=radius+(radius<wanted?1:-1);await page.keyboard.press(radius<wanted?'=':'-');await page.waitForFunction(n=>document.querySelector('#replica-sight-status').textContent.includes('raio '+n),next);radius=next;}
         await canvas.screenshot({path:artifact+'/'+name.replace('.png','-sight.png')});
         // These are only the exact cells painted by the player's current End
         // overlay. No map query, hidden opponent or authoritative path used.
         if(visibleAuto)observedTiles=await page.evaluate(()=>{
          const v=window.coopReplica.get(),c=Module.canvas;
          return Module.FS.readFile('/sc13-v2-ack',{encoding:'utf8'}).split('\n').filter(r=>r.startsWith('C ')).map(r=>{
           const [grid,colour]=r.split(' ').slice(1).map(Number);
           if(colour!==5||v.state.actors.some(a=>a.grid===grid))return null;
           const n=Module._sc13ReplicaV2GridScreen(grid);return n<0?null:{grid,x:(n>>>16)/c.width,y:(n&65535)/c.height};
          }).filter(Boolean);
         });
        }
        catch(e){if(e.name!=='TimeoutError')throw e;}
        finally{await page.keyboard.up('End');await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles===0,{},{timeout:10000});}
        const unchanged=await view(page);assert.equal(unchanged.generation,v.generation);assert.equal(unchanged.world,v.world);
       }
      }
      // Only the ordinary local door selector offers interactions. The
      // external player cannot invent a grid or inspect hidden locks.
      const doors=await page.locator('#replica-door-label').isVisible()?await page.locator('#replica-door option').evaluateAll(options=>options.map(o=>({id:Number(o.value),label:o.textContent}))):[];
      const visibleGround=await page.evaluate(()=>{const s=window.coopReplica.get(),c=document.querySelector('#canvas');return (s.state.ground??[]).map(g=>{const n=Module._sc13ReplicaV2GridScreen(g.grid);return n<0?null:{...g,x:(n>>>16)/c.width,y:(n&65535)/c.height};}).filter(Boolean);});
      available.push({view:s.view,profile:p.profile,filename:name,width:box.width,height:box.height,grid:own(v,p.profile).grid,doors,...(visibleAuto?{observedTiles,lookCentre,sector:v.state.sector.join(',')}:{}),lookEnabled:await page.locator('#replica-look').isVisible()&&await page.locator('#replica-look').isEnabled(),doorButton:doors.length?{text:await page.locator('#replica-door-use').textContent(),enabled:await page.locator('#replica-door-use').isEnabled()}:null,visibleGround,teamEnabled:await page.locator("#replica-team-walk").isVisible()&&await page.locator("#replica-team-walk").isEnabled(),waitEnabled:await page.locator("#replica-battle-wait").isVisible()&&await page.locator("#replica-battle-wait").isEnabled()});
     }
    }
    fs.writeFileSync(artifact+'/guided-'+i+'-ready.json',JSON.stringify({generation:ss[0].generation,available}));
    const choicePath=artifact+'/guided-'+i+'-choice.json',until=Date.now()+150000;
    if(visibleAuto){
     const choices=[];
     // Record only fully visible green cells observed on each one's local
     // original End overlay, independently per account/sector.
     for(const a of available){
      const key=a.view+':'+a.sector,known=seenFor(covered,key);
      known.add(a.grid);for(const cell of a.observedTiles)known.add(cell.grid);
     }
     for(const a of available){
      const key=a.view+':'+a.sector,seen=seenFor(visited,key),tried=seenFor(attempted,key),known=seenFor(covered,key);seen.add(a.grid);
      for(const cell of a.observedTiles){
       const step=dist(a.grid,cell.grid);
       if(step<2||step>6||tried.has(cell.grid)||seen.has(cell.grid)||cell.x<0||cell.x>=1||cell.y<0||cell.y>=1)continue;
       // Use only prior own observed positions, never the map or enemies.
       const novelty=Math.min(...[...seen].map(g=>dist(g,cell.grid)));
       // A geometric frontier score only measures unexplored coordinates;
       // it does not inspect terrain, enemies or anything outside own views.
       // The candidate itself must already be fully visible and still pass
       // the actual read-only route preview before a normal movement click.
       let unknown=0;const cx=cell.grid%160,cy=Math.floor(cell.grid/160);
       for(let y=Math.max(0,cy-4);y<=Math.min(159,cy+4);y++)for(let x=Math.max(0,cx-4);x<=Math.min(159,cx+4);x++)
        if(!known.has(y*160+x))unknown++;
       choices.push({a,cell,key,score:novelty*10+step+unknown});
      }
     }
     // Alternate the two authorised views when possible. Within each view
     // prioritise the player's own healthy IMP, not their medical support.
     // Fall back only to another eligible own actor if the IMP cannot explore.
     const nextView=(i%2)+1,imp=new Map(ss.map(v=>[v.view,v.profile]));
     choices.sort((a,b)=>Number(b.a.view===nextView)-Number(a.a.view===nextView)||
      Number(b.a.profile===imp.get(b.a.view))-Number(a.a.profile===imp.get(a.a.view))||
      b.score-a.score||a.a.view-b.a.view||a.a.profile-b.a.profile||a.cell.grid-b.cell.grid);
     // If the original local preview repeatedly refuses a path, use the
     // game's ordinary look action instead of blindly trying other movement.
     // Relative screen quadrants are just cursor directions, not map data.
     const candidates=available.filter(a=>a.view===nextView&&a.lookEnabled&&a.lookCentre)
      .sort((a,b)=>Number(b.profile===imp.get(b.view))-Number(a.profile===imp.get(a.view))||a.profile-b.profile);
     const preferred=candidates[0],playerChoices=choices.filter(x=>x.a.view===nextView);
     const preferLook=preferred&&((failedPath.get(nextView)??0)>=2||!playerChoices.some(x=>x.a.profile===preferred.profile));
     let looking=null;
     if(preferLook){
      const key=preferred.view+':'+preferred.profile;
      const used=lookAttempts.get(key)??0,offsets=[[.18,0],[0,.18],[-.18,0],[0,-.18]];
      for(let j=0;j<offsets.length;j++){
       const [dx,dy]=offsets[(used+j)%offsets.length],x=preferred.lookCentre.x+dx,y=preferred.lookCentre.y+dy;
       if(x>=.02&&x<.98&&y>=.02&&y<.72){looking={kind:'look',view:preferred.view,profile:preferred.profile,x,y};lookAttempts.set(key,used+j+1);break;}
      }
      failedPath.set(nextView,0);
     }
     if(looking)fs.writeFileSync(choicePath,JSON.stringify(looking));
     else{
      if(!choices.length)break;
      const pick=choices[0];seenFor(attempted,pick.key).add(pick.cell.grid);
      fs.writeFileSync(choicePath,JSON.stringify({view:pick.a.view,profile:pick.a.profile,x:pick.cell.x,y:pick.cell.y,visibleGrid:pick.cell.grid}));
     }
    }
    while(!fs.existsSync(choicePath)&&Date.now()<until)await sleep(250);
    if(!fs.existsSync(choicePath))break;
    const c=JSON.parse(fs.readFileSync(choicePath,'utf8'));if(c.stop===true)break;
    const offered=available.find(x=>x.view===c.view&&x.profile===c.profile);assert(offered);
    if(stableGuided)assert(c.kind==null||c.kind==='door'||c.kind==='look'||c.kind==='wait','stable-wounded guided mode is individual movement/door/look or bounded original wait only');
    const page=pages[c.view-1];if(!await chooseActor(page,c.profile,null))break;
    const v=await view(page);assert.equal(v.generation,ss[0].generation);
    let result=null;
    if(c.kind==='door'){
     assert(Number.isInteger(c.door)&&offered.doors.some(d=>d.id===c.door));
     const select=page.locator('#replica-door'),button=page.locator('#replica-door-use');
     await select.selectOption(String(c.door));
     const door=v.state.doors?.find(d=>d.id===c.door);
     if(door&&await button.isEnabled()){
      const approach=(await button.textContent())==='Aproximar';
      result=await act(page,approach?'original door approach walk':door.open?'original door close':'original door open',v,()=>button.click(),true);
      if(result?.lastCommand.result==='applied'){if(approach)walks++;else doorActions++;}
     }
    }else if(c.kind==='look'){
     assert(offered.lookEnabled&&await page.locator('#replica-look').isEnabled());
     assert(Number.isFinite(c.x)&&Number.isFinite(c.y)&&c.x>=0&&c.x<1&&c.y>=0&&c.y<1);
     const box=await page.locator('#canvas').boundingBox();
     result=await act(page,'original guided realtime look direction',v,async()=>{await page.locator('#canvas').focus();await page.keyboard.press('l');assert.equal(await page.locator('#replica-look').getAttribute('aria-pressed'),'true');await page.mouse.click(box.x+c.x*box.width,box.y+c.y*box.height);},true);
     if(result?.lastCommand.result==='applied')lookActions++;
    }else if(c.kind==='wait'){
     const wait=page.locator('#replica-battle-wait');
     if(offered.waitEnabled&&await wait.isVisible()&&await wait.isEnabled()){
      result=await act(page,'original bounded realtime wait',v,()=>wait.click(),true);
      if(result?.lastCommand.result==='applied')realtimeWaits++;
     }
    }else if(c.kind==='team'){
     assert(offered.teamEnabled&&Number.isFinite(c.x)&&Number.isFinite(c.y)&&c.x>=0&&c.x<1&&c.y>=0&&c.y<1);
     const button=page.locator('#replica-team-walk'),status=page.locator('#replica-team-status');
     const teamControlQA=process.env.SOURCREAM_COOP_INTEGRATED_TEAM_CONTROL_QA;
     if(teamControlQA){
      const foreign=await view(pages[2-c.view]),foreignId=foreign.state.privates[0].profile;
      assert.equal(await page.locator('#replica-actor option[value="'+foreignId+'"]').count(),0);
      assert.equal(await page.locator('#replica-squad-cards [data-profile="'+foreignId+'"]').count(),0);
      const old=v.lastCommand?.requestId??null;
      await page.evaluate(({foreignId,grid})=>window.coopReplica.queueCommand('battle-walk',{actor:foreignId,grid,turnGeneration:window.coopReplica.get().generation}),{foreignId,grid:own(v,c.profile).grid});
      await page.waitForFunction(old=>{const s=window.coopReplica.get();return s.lastCommand&&s.lastCommand.requestId!==old&&!s.request;},old,{timeout:20000});
      const denied=await view(page);assert.equal(denied.lastCommand.result,'forbidden');assert.equal(denied.generation,v.generation);
      console.log('PASS foreign merc absent from selection and forged movement forbidden by server');
     }
     const expected=c.members??v.state.privates.map(p=>p.profile);
     assert(Array.isArray(expected)&&expected.length>=2&&new Set(expected).size===expected.length&&expected.includes(c.profile)&&expected.every(id=>v.state.privates.some(p=>p.profile===id)));
     const canvas=page.locator('#canvas');
     const selectedCards=()=>page.locator('#replica-squad-cards [aria-pressed="true"]').evaluateAll(els=>els.map(e=>Number(e.dataset.profile)).sort((a,b)=>a-b));
     if(c.members){
      // Original Alt+click selects a subset. The = shortcut selects every
      // eligible own merc; tapping cards permits the same subset on touch.
      const second=expected.find(id=>id!==c.profile);
      await page.locator('#replica-squad-cards [data-profile="'+second+'"]').click({modifiers:['Alt']});
      assert.deepEqual(await selectedCards(),[c.profile,second].sort((a,b)=>a-b));
      await canvas.focus();await page.keyboard.press('=');
      assert.deepEqual(await selectedCards(),v.state.privates.map(p=>p.profile).sort((a,b)=>a-b));
      for(const p of v.state.privates.filter(p=>!expected.includes(p.profile)))await page.locator('#replica-squad-cards [data-profile="'+p.profile+'"]').click();
      assert.deepEqual(await selectedCards(),[...expected].sort((a,b)=>a-b));
      const foreign=await view(pages[2-c.view]);
      for(const p of foreign.state.privates)assert.equal(await page.locator('#replica-squad-cards [data-profile="'+p.profile+'"]').count(),0);
     }else await button.click();
     await canvas.scrollIntoViewIfNeeded();
     const box=await canvas.boundingBox();
     await page.mouse.click(box.x+c.x*box.width,box.y+c.y*box.height);
     if(teamControlQA){
      assert(['cancel','disconnect'].includes(teamControlQA));
      await page.waitForFunction(()=>{const s=window.coopReplica.get();return s.request?.action==='battle-walk'&&s.commandBusy;},{},{timeout:15000});
      if(teamControlQA==='cancel')await page.locator('#replica-team-cancel').click();
      else{
       const other=pages[2-c.view];await other.evaluate(()=>window.coopReplica.disconnect());
       await page.waitForFunction(()=>document.querySelector('#replica-team-status').textContent.startsWith('Deslocação restante cancelada'),{},{timeout:30000});
       await other.locator('#replica-reconnect').click();
       await Promise.all(pages.map(p=>p.getByText(/Ligados: 2\/2/).waitFor({timeout:30000})));
      }
      const qaViews=await synchronized(),qa=qaViews[c.view-1];
      console.log('Team control accepted generation',teamControlQA,v.generation,qa.generation);
      assert(qa.generation===v.generation+1||teamControlQA==='disconnect'&&qa.generation===v.generation);assert.equal(qa.world,manifest.world);
      await sleep(1200);assert.equal((await view(page)).generation,qa.generation);
      fs.writeFileSync(artifact+'/team-control-result.json',JSON.stringify({kind:teamControlQA,before:v.generation,after:qa.generation,noRemaining:true}));
     }
     try{await page.waitForFunction(()=>{const s=window.coopReplica.get(),el=document.querySelector('#replica-team-status');return el.textContent==='Equipa deslocada.'||el.textContent.startsWith('Deslocação restante cancelada')||el.textContent.startsWith('Deslocações ainda não enviadas canceladas')||el.textContent.startsWith('Junta a equipa')||s.surrenderView?.canVote||s.round;},{},{timeout:180000});}
     catch(e){if(e.name!=='TimeoutError')throw e;}
     if(await page.locator('#replica-team-cancel').isVisible()){await page.locator('#replica-team-cancel').click();}
     const after=await synchronized(),a=after[c.view-1],peer=after[2-c.view];
     assert.equal(a.world,manifest.world);assert(a.generation>=v.generation);
     const moved=a.state.privates.filter(p=>own(a,p.profile).grid!==own(v,p.profile)?.grid);
     for(const member of ss[2-c.view].state.privates)assert.equal(own(peer,member.profile)?.grid,own(ss[2-c.view],member.profile)?.grid);
     const complete=(await status.textContent())==='Equipa deslocada.';
     assert(moved.every(p=>expected.includes(p.profile)));
     if(complete){assert.equal(moved.length,expected.length);assert.equal(a.generation-v.generation,moved.length);}
     if(c.members&&complete)console.log('PASS original select-all shortcut, Alt subset, touch deselection, other own and foreign mercs unchanged');
     for(const member of moved)actions.push({player:a.view,actor:member.profile,kind:'original team walk',before:v.generation,after:a.generation,result:'applied',outcome:complete?'complete':'partial'});
     steps+=moved.length;walks+=moved.length;realtimeMoves+=moved.length;
     fs.writeFileSync(artifact+'/integrated-team-actions.json',JSON.stringify(actions));console.log('Original group movement',a.view,moved.length,complete?'complete':'partial',a.generation);
     result=a;
    }else{
     assert(Number.isFinite(c.x)&&Number.isFinite(c.y)&&c.x>=0&&c.x<1&&c.y>=0&&c.y<1);
     const canvas=page.locator('#canvas');
     if(process.env.SOURCREAM_COOP_INTEGRATED_GUIDED_PATH==='1'){
      // An actual user-visible, read-only preview is the optional preflight
      // for this manual development playthrough. Never substitute a hidden
      // query for the original normal click or bypass original movement rules.
      const button=page.locator('#replica-path');
      if(await button.isVisible()&&await button.isEnabled()){
       await button.click();await canvas.scrollIntoViewIfNeeded();
       const box=await canvas.boundingBox();await canvas.focus();
       await page.mouse.move(box.x+c.x*box.width,box.y+c.y*box.height);
       try{await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.overlayMode==='path'&&window.coopReplica.get().lastDraw?.sightTiles>0,{},{timeout:2500});}
       catch(e){if(e.name!=='TimeoutError')throw e;}
       const preview=await view(page),cells=preview.lastDraw?.overlayMode==='path'?preview.lastDraw.sightTiles:0;
       assert.equal(preview.generation,v.generation);assert.equal(preview.world,v.world);
       await canvas.screenshot({path:artifact+'/guided-'+i+'-path.png'});
       await page.keyboard.press('Escape');
       await page.waitForFunction(()=>window.coopReplica.get().lastDraw?.sightTiles===0);
       fs.writeFileSync(artifact+'/guided-'+i+'-path.json',JSON.stringify({generation:v.generation,cells}));
       if(!cells){if(visibleAuto)failedPath.set(c.view,(failedPath.get(c.view)??0)+1);console.log('guided original walk deferred: no bounded observed path preview',i);continue;}
      }else{if(visibleAuto)failedPath.set(c.view,(failedPath.get(c.view)??0)+1);console.log('guided original walk deferred: path preview unavailable',i);continue;}
     }
     const box=await canvas.boundingBox();
     result=await act(page,'original walk',v,()=>page.mouse.click(box.x+c.x*box.width,box.y+c.y*box.height),true);
     if(result?.lastCommand.result==='applied'){realtimeMoves++;walks++;}
    }
    fs.writeFileSync(artifact+'/guided-'+i+'-result.json',JSON.stringify({generation:result?.generation??v.generation,result:result?.lastCommand??null}));
    if(visibleAuto&&result?.lastCommand.result==='applied'){seenFor(visited,offered.view+':'+offered.sector).add(own(result,c.profile).grid);if(c.kind!=='look')failedPath.set(c.view,0);}
   }
   if(visibleAuto){
    const ss=await synchronized();
    fs.writeFileSync(artifact+'/guided-visible-memory.json',JSON.stringify({generation:ss[0].generation,visited:[...visited].map(([key,v])=>[key,[...v]]),covered:[...covered].map(([key,v])=>[key,[...v]])}));
   }
  }
  const stealthOnly=process.env.SOURCREAM_COOP_INTEGRATED_STEALTH_ALL_CASE==='1';let stealthChanges=0;
  if(!guided&&allowRealtime&&!initial[0].round&&stealthOnly){
   for(const ownView of initial)for(const original of ownView.state?.privates??[]){
    const ss=await synchronized();
    if(ss[0].round||ss.some(v=>!v.hostile||v.state?.privates.some(p=>p.life<(initialLife.get(v.view+':'+p.profile)??p.life)||p.condition?.bleeding>0||p.noise)||v.state?.actors.some(t=>t.owner===0&&(t.team===1||t.team===2))))break;
    const page=pages[ownView.view-1],s=ss[ownView.view-1],p=personal(s,original.profile);
    if(!p||p.condition?.stealth!==false||!p.condition.available)continue;
    if(!await chooseActor(page,p.profile,null))break;
    const button=page.locator('#replica-stealth');await page.waitForFunction(()=>{const s=window.coopReplica.get(),el=document.querySelector('#replica-stealth');return s.round||!s.hostile||el&&!el.hidden&&!el.disabled;},{},{timeout:20000});
    const before=await view(page);if(before.round||!before.hostile||!await button.isEnabled())break;
    const v=await act(page,'original enable stealth',before,()=>button.click());if(v.lastCommand.result!=='applied')break;
    assert.equal(personal(v,p.profile)?.condition?.stealth,true);stealthChanges++;
   }
  }
  const realtimeEquipOnly=process.env.SOURCREAM_COOP_INTEGRATED_REALTIME_EQUIP_ONLY==='1';
  if(!guided&&allowRealtime&&!initial[0].round&&realtimeEquipOnly){
   assert(careful&&remembered.size>0);
   for(const ownView of initial)for(const original of ownView.state?.privates??[]){
    const ss=await synchronized();
    if(ss[0].round||ss.some(v=>!v.hostile||v.state?.privates.some(p=>p.life<(initialLife.get(v.view+':'+p.profile)??p.life)||p.condition?.bleeding>0||p.noise)||v.state?.actors.some(t=>t.owner===0&&(t.team===1||t.team===2))))break;
    const page=pages[ownView.view-1],s=ss[ownView.view-1],p=personal(s,original.profile);
    const item=remembered.get(ownView.view+':'+original.profile),slot=p?.inventory.find(x=>x.item===item&&x.slot>=6&&x.count===1)?.slot;
    if(!p||p.life<15||p.condition?.gameRounds>=0||!p.condition?.available||p.condition?.servicing||slot==null)continue;
    if(!await chooseActor(page,p.profile,null))break;
    const before=await view(page);if(before.round||!before.hostile||!await page.locator('#replica-equip-use').isEnabled())break;
    await page.locator('#replica-equip').selectOption(String(slot));
    const result=await act(page,'original realtime own game equipment',before,()=>page.locator('#replica-equip-use').click());
    if(result?.lastCommand.result!=='applied')break;
    assert.equal(personal(result,p.profile)?.inventory.find(x=>x.slot===5)?.item,item);equips++;
   }
  }
  const recoveryOnly=process.env.SOURCREAM_COOP_INTEGRATED_REALTIME_RECOVERY==='1';
  if(!guided&&allowRealtime&&!initial[0].round&&recoveryOnly&&!stealthOnly){
   const count=Number(process.env.SOURCREAM_COOP_INTEGRATED_REALTIME_STEPS??4);
   assert(careful&&Number.isInteger(count)&&count>=1&&count<=12);
   for(let i=0;i<count;i++){
    const ss=await synchronized();
    if(ss[0].round||ss.some(v=>!v.hostile||v.state?.privates.some(p=>p.life<(initialLife.get(v.view+':'+p.profile)??p.life)||p.condition?.bleeding>0||p.noise)||v.state?.actors.some(t=>t.owner===0&&(t.team===1||t.team===2))))break;
    const candidates=ss.flatMap(v=>(v.state?.privates??[]).filter(p=>p.life>=55&&p.condition?.available&&!p.condition.servicing&&!p.condition.collapsed).map(p=>({v,p}))).sort((a,b)=>a.p.condition.breath-b.p.condition.breath||a.v.view-b.v.view||a.p.profile-b.p.profile);
    const chosen=candidates[0];if(!chosen||chosen.p.condition.breath>=70)break;
    const page=pages[chosen.v.view-1];if(!await chooseActor(page,chosen.p.profile,null))break;
    const button=page.locator('#replica-battle-wait');
    try{await page.waitForFunction(()=>{const s=window.coopReplica.get(),el=document.querySelector('#replica-battle-wait');return s.round||!s.hostile||el&&!el.hidden&&!el.disabled;},{},{timeout:10000});}
    catch(e){if(e.name!=='TimeoutError')throw e;break;}
    const before=await view(page);
    if(before.round||!before.hostile||!await button.isVisible()||!await button.isEnabled())break;
    const result=await act(page,'original bounded fatigue recovery wait',before,()=>button.click(),true);
    if(result?.lastCommand.result!=='applied')break;
    realtimeWaits++;
    const after=await synchronized();
    console.log('Original authorized breath after wait',JSON.stringify(after.flatMap(v=>(v.state?.privates??[]).map(p=>[v.view,p.profile,p.condition?.breath]))));
    if(result.lastCommand.outcome!=='complete')break;
   }
  }
  if(!guided&&allowRealtime&&!initial[0].round&&!recoveryOnly&&!stealthOnly&&!realtimeEquipOnly){
   const goalRadius=process.env.SOURCREAM_COOP_INTEGRATED_GROUP_GOAL_RADIUS==null?null:Number(process.env.SOURCREAM_COOP_INTEGRATED_GROUP_GOAL_RADIUS);
   if(goalRadius!==null)assert(Number.isInteger(goalRadius)&&goalRadius>=1&&goalRadius<=8&&keepInterruptAP&&careful);
   // Optional QA exploration with an already stabilized party: injured characters
   // remain stationary; any new injury, bleeding, noise or contact still stops.
   const allowStableWounded=process.env.SOURCREAM_COOP_INTEGRATED_KEEP_STABLE_WOUNDED==='1';
   const exploreOwner=process.env.SOURCREAM_COOP_INTEGRATED_EXPLORE_OWNER==null?null:Number(process.env.SOURCREAM_COOP_INTEGRATED_EXPLORE_OWNER);
   assert(exploreOwner===null||[1,2].includes(exploreOwner));
   // Explicit QA-only regrouping of stabilized own characters. The same
   // original movement controls and new-injury/contact guards still apply.
   const regroupStableWounded=process.env.SOURCREAM_COOP_INTEGRATED_REGROUP_STABLE_WOUNDED==='1';
   if(regroupStableWounded)assert(allowStableWounded&&goalRadius!==null&&exploreOwner!==null);
   const attempted=new Set(),blockedScouts=new Set();
   for(let i=0;i<Math.min(24,Math.max(1,Number(process.env.SOURCREAM_COOP_INTEGRATED_REALTIME_STEPS??12)));i++){
    const ss=await synchronized();if(ss[0].round||(peacefulExplore?(ss.some(x=>x.hostile)||ss.some(v=>v.state?.actors.some(t=>t.owner===0&&t.team===4))):!ss.some(x=>x.hostile))||careful&&ss.some(v=>v.state?.privates.some(p=>(!allowStableWounded&&p.life<55)||p.condition?.bleeding>0||p.life<(initialLife.get(v.view+':'+p.profile)??p.life)||!peacefulExplore&&p.noise)||v.state?.actors.some(t=>t.owner===0&&(t.team===1||t.team===2))))break;
    const canExplore=(v,p)=>{
     if((exploreOwner!==null&&v.view!==exploreOwner)||p.life<(careful&&!regroupStableWounded?55:15)||p.condition?.available===false||p.condition?.servicing)return false;
     const a=own(v,p.profile),t=scanTarget(v.view);
     return goalRadius===null||!!a&&dist(a.grid,t.y*160+t.x)>goalRadius;
    };
    const orderedViews=careful&&i%2?[ss[1],ss[0]]:ss;const s=orderedViews.find(v=>!blockedScouts.has(v.view)&&v.state?.privates?.some(p=>canExplore(v,p)));
    if(!s)break;const page=pages[s.view-1],eligible=s.state.privates.filter(p=>canExplore(s,p));
    const chosen=process.env['SOURCREAM_COOP_INTEGRATED_EXPLORE_ACTOR_'+s.view];
    const fixed=chosen==null?null:eligible.find(p=>p.profile===Number(chosen));if(chosen!=null&&!fixed)break;
    // Keep eligible members of a player's own game party together rather
    // than repeatedly selecting only the strongest character. Use only
    // the local authorized coordinates, never the opponent's game state.
    if(keepInterruptAP){
     const {x,y}=scanTarget(s.view),target=y*160+x;
     const ownDistance=p=>{const a=own(s,p.profile);return a?dist(a.grid,target):-1;};
     eligible.sort((a,b)=>ownDistance(b)-ownDistance(a)||b.life-a.life||a.profile-b.profile);
    }else if(careful)eligible.sort((a,b)=>b.life-a.life);
    const id=(fixed??eligible[0]).profile;
    if(!await chooseActor(page,id,null))break;const current=await view(page),actor=own(current,id);if(!actor)break;
    const directions=[[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]],offset=i%directions.length;const towardCenter=process.env.SOURCREAM_COOP_INTEGRATED_REALTIME_ADVANCE==='1'&&(i<6||process.env.SOURCREAM_COOP_INTEGRATED_CONTINUOUS_ADVANCE==='1');const {x:targetX,y:targetY}=scanTarget(s.view);const ordered=towardCenter?[...directions].sort(([x,y],[u,v])=>Math.abs(actor.grid%160+x*6-targetX)+Math.abs(Math.floor(actor.grid/160)+y*6-targetY)-Math.abs(actor.grid%160+u*6-targetX)-Math.abs(Math.floor(actor.grid/160)+v*6-targetY)):[...directions.slice(offset),...directions.slice(0,offset)];
    let moved=false;
    const stride=Number(process.env.SOURCREAM_COOP_INTEGRATED_EXPLORE_STRIDE??(towardCenter&&!keepInterruptAP?8:4));assert([4,6,8].includes(stride));
    for(const len of [8,6,4,2,1].filter(n=>n<=stride)){for(const [dx,dy] of ordered){
     const x=actor.grid%160+dx*len,y=Math.floor(actor.grid/160)+dy*len,g=y*160+x;
     if(x<1||x>=159||y<1||y>=159||attempted.has(g)||current.state.actors.some(t=>t.grid===g)||(fixed||goalRadius!==null)&&towardCenter&&dist(g,targetY*160+targetX)>=dist(actor.grid,targetY*160+targetX))continue;
     attempted.add(g);const result=await walkVisible(page,current,g);if(!result)continue;
     if(result.lastCommand.result==='applied'){realtimeMoves++;walks++;moved=true;break;}
    }if(moved)break;}if(!moved){if(fixed||goalRadius!==null){blockedScouts.add(s.view);continue;}break;}
   }
  }
  const afterRealtime=await synchronized();
  const maxRounds=Number(process.env.SOURCREAM_COOP_INTEGRATED_TEAM_ROUNDS??3),startRound=afterRealtime[0].round?.round??0;
  const visited=new Map(),explored=new Map();let partialReason=null;
  for(let guard=0;guard<maxRounds*6+10;guard++){
   if(guidedCombat||process.env.SOURCREAM_COOP_INTEGRATED_REALTIME_ONLY==='1')break;
   const both=await synchronized(),turn=both[0].round;
   if(!turn||!both.some(x=>x.hostile)||turn.round>=startRound+maxRounds)break;
   if(!turn.owner){await sleep(250);continue;}
   const page=pages[turn.owner-1],turnKey=key(turn);
   // Each decision is read only from the current player's own authorized
   // view. Shared data here is only the public turn and generation.
   const ownRoster=both[turn.owner-1].state?.privates??[];
   const treatmentNeeded=ownRoster.some(p=>p.life>0&&p.condition?.bleeding>=aidThreshold);
   const ownIds=ownRoster.filter(p=>p.life>=15&&p.ap>0&&(p.condition?.available!==false||p.condition?.pausedMove===true)&&!p.condition?.servicing)
     .sort((x,y)=>treatmentNeeded?(Number(y.condition?.bleeding>=aidThreshold&&y.inventory.some(i=>[201,202].includes(i.item)))-Number(x.condition?.bleeding>=aidThreshold&&x.inventory.some(i=>[201,202].includes(i.item)))||Number(y.inventory.some(i=>[201,202].includes(i.item)))-Number(x.inventory.some(i=>[201,202].includes(i.item)))||x.profile-y.profile):x.profile-y.profile).map(p=>p.profile);
   for(const id of (process.env.SOURCREAM_COOP_INTEGRATED_END_TURN_ONLY==='1'?[]:ownIds)){
    let state=await view(page);if(key(state.round)!==turnKey||!state.hostile)break;
    if(!await chooseActor(page,id,turnKey)){
     const selected=await view(page);if(key(selected.round)!==turnKey)break;
     if(!own(selected,id)||!personal(selected,id))continue;
     partialReason='Camera/selection did not settle on an available original actor';break;
    }
    const used=visited.get(turnKey+':'+id)??new Set();visited.set(turnKey+':'+id,used);
    const exploredByActor=explored.get(state.view+':'+id)??new Set();explored.set(state.view+':'+id,exploredByActor);
    const triedContacts=new Set(),triedEquipment=new Set();
    const optionalExploreLimit=Number(process.env.SOURCREAM_COOP_INTEGRATED_COMBAT_EXPLORE_LIMIT??6);
    assert(Number.isInteger(optionalExploreLimit)&&optionalExploreLimit>=0&&optionalExploreLimit<=6);
    let explorationMoves=0;
    for(let n=0;n<6;n++){
     state=await view(page);if(key(state.round)!==turnKey||!state.hostile)break;
     const actor=own(state,id),p=personal(state,id),c=p?.condition;
     if(actor&&p&&c?.pausedMove&&state.pathStopEnabled&&await page.locator('#replica-stop-path').isEnabled()){
      const stopped=await act(page,'original suspended path explicitly cancelled',state,()=>page.locator('#replica-stop-path').click());
      if(stopped?.lastCommand.result==='applied'&&stopped.lastCommand.outcome==='complete')continue;
      break;
     }
     if(!actor||!p||p.life<15||p.ap<3||c?.collapsed||c?.servicing||c?.available===false)break;
     // Original movement preference after an encounter begins during travel.
     // Each player enables stealth only on their own active turn and actor.
     if(process.env.SOURCREAM_COOP_INTEGRATED_COMBAT_STEALTH==='1'&&c?.stealth===false&&await page.locator('#replica-stealth').isEnabled()){
      const v=await act(page,'original combat stealth enabled',state,()=>page.locator('#replica-stealth').click());
      if(v?.lastCommand.result==='applied'){assert.equal(personal(v,id)?.condition?.stealth,true);stealthChanges++;continue;}
      if(v&&key(v.round)!==turnKey)break;
      state=await view(page);
     }
     if(c?.gameRounds>=0){const held=p.inventory.find(x=>x.slot===5);if(held)remembered.set(state.view+':'+id,held.item);}
     // Original game inventory/aid controls, only when presented as
     // available for the selected merc. No synthetic changes.
     const injured=(state.state?.privates??[]).filter(q=>q.life>0&&q.condition?.bleeding>=aidThreshold&&!q.condition?.servicing)
        .sort((x,y)=>y.condition.bleeding-x.condition.bleeding||x.life-y.life)[0];
     if(injured){
      const patient=own(state,injured.profile),kit=p.inventory.find(x=>[201,202].includes(x.item)&&x.count===1&&x.slot!==5);
      if(patient&&(c?.aidKit||kit)){
       if(!c?.aidKit&&kit&&!triedEquipment.has(kit.slot)&&await page.locator('#replica-equip-use').isEnabled()){
        triedEquipment.add(kit.slot);await page.locator('#replica-equip').selectOption(String(kit.slot));const v=await act(page,'original equip medical item',state,()=>page.locator('#replica-equip-use').click());
        if(v?.lastCommand.result==='applied'){equips++;continue;}
       }
       if(c?.aidKit&&(patient.id===id||dist(actor.grid,patient.grid)===1)&&await page.locator('#replica-aid-use').isEnabled()){
        await page.locator('#replica-aid').selectOption(String(patient.id));const v=await act(page,patient.id===id?'original self aid':'original own-team aid',state,()=>page.locator('#replica-aid-use').click());
        if(v?.lastCommand.result==='applied'){aids++;break;}
       }
       if(c?.aidKit&&patient.id!==id&&dist(actor.grid,patient.grid)>1){
        let near=false;
        for(const targetGrid of [patient.grid-1,patient.grid+1,patient.grid-160,patient.grid+160].filter(g=>g>=0&&g<25600&&dist(g,patient.grid)===1&&!used.has(g)).sort((x,y)=>dist(actor.grid,x)-dist(actor.grid,y))){
         used.add(targetGrid);const v=await walkVisible(page,state,targetGrid);
         if(v?.lastCommand.result==='applied'){walks++;near=true;break;}
         if(v)state=await view(page);
        }
        if(near)continue;
        // Approach the player's own known patient using only squares
        // visible in this game view, without changing original AP rules.
        const h=own(state,id),v=own(state,injured.profile);
        if(h&&v){
         const vx=Math.sign(v.grid%160-h.grid%160),vy=Math.sign(Math.floor(v.grid/160)-Math.floor(h.grid/160));
         for(const length of [3,2,1]){
          for(const [dx,dy] of [[vx,vy],[vx,0],[0,vy]]){
           if(!dx&&!dy)continue;const x=h.grid%160+dx*length,y=Math.floor(h.grid/160)+dy*length,g=y*160+x;
           if(x<1||x>=159||y<1||y>=159||used.has(g)||state.state.actors.some(t=>t.grid===g))continue;
           used.add(g);const result=await walkVisible(page,state,g);
           if(result?.lastCommand.result==='applied'){walks++;near=true;break;}
           if(result)state=await view(page);
          }
          if(near||key(state.round)!==turnKey)break;
         }
        }
        if(near)continue;
       }
       if(patient.id===id&&injured.condition.bleeding>=aidThreshold)break;
      }
     }
     // Optional original game posture preference; the engine alone
     // determines whether crouching is available and its AP effect.
     if(process.env.SOURCREAM_COOP_INTEGRATED_COMBAT_CROUCH==='1'&&actor.height===6&&p.ap>=10&&!injured&&await page.locator('#replica-crouch').isEnabled()){
      const v=await act(page,'original combat crouch',state,()=>page.locator('#replica-crouch').click());
      if(v?.lastCommand.result==='applied'){assert.equal(own(v,id)?.height,3);continue;}
      if(v&&key(v.round)!==turnKey)break;
     }
     if(c?.gameRounds===0&&c.reloadPocket>=6&&await page.locator('#replica-reload').isEnabled()){
      const v=await act(page,'original game reload',state,()=>page.locator('#replica-reload').click());
      if(v?.lastCommand.result==='applied'){assert(personal(v,id)?.condition?.gameRounds>0);reloads++;continue;}
     }
     const rememberedItem=remembered.get(state.view+':'+id),availableSlot=p.inventory.find(x=>x.item===rememberedItem&&x.slot>=6&&x.count===1)?.slot??6;
     if(c?.gameRounds<0&&p.inventory.some(x=>x.slot===availableSlot&&x.count===1)&&!triedEquipment.has(availableSlot)&&await page.locator('#replica-equip-use').isEnabled()){
      triedEquipment.add(availableSlot);await page.locator('#replica-equip').selectOption(String(availableSlot));const v=await act(page,'original own game equipment',state,()=>page.locator('#replica-equip-use').click());
      if(v?.lastCommand.result==='applied'){equips++;continue;}
     }
     // This is a conservative test-player preference, not a game rule.
     // Original TeamTurns.cc requires at least 4 AP and may require more
     // for an actual interruption. Leave a margin instead of spending AP
     // on optional actions; still use genuine original interrupt turns.
     if(keepInterruptAP&&!turn.interrupt&&p.ap<=8)break;
     // Optional original game player choice: a wounded unit without a
     // medical kit can move toward its own visible medic rather than
     // repeatedly trying a blocked path from the medic. Still normal
     // original movement, no shared ownership or healing.
     if(process.env.SOURCREAM_COOP_INTEGRATED_WOUNDED_MOVE_TO_MEDIC==='1'&&p.condition?.bleeding>=aidThreshold&&!p.inventory.some(i=>[201,202].includes(i.item))&&p.ap>8&&p.life>=15){
      const medic=state.state.privates.filter(q=>q.profile!==id&&q.life>=15&&q.inventory.some(i=>[201,202].includes(i.item))).map(q=>own(state,q.profile)).filter(Boolean).sort((a,b)=>dist(actor.grid,a.grid)-dist(actor.grid,b.grid))[0];
      if(medic){
       if(dist(actor.grid,medic.grid)<=1)break;
       const x=actor.grid%160,y=Math.floor(actor.grid/160),dx=Math.sign(medic.grid%160-x),dy=Math.sign(Math.floor(medic.grid/160)-y);
       let moved=false;
       for(const len of [2,1]){
        for(const [u,v] of [[dx,dy],[dx,0],[0,dy]]){
         if(!u&&!v)continue;const gx=x+u*len,gy=y+v*len,g=gy*160+gx;
         if(gx<1||gx>=159||gy<1||gy>=159||used.has(g)||dist(g,medic.grid)>=dist(actor.grid,medic.grid)||state.state.actors.some(t=>t.grid===g))continue;
         used.add(g);const result=await walkVisible(page,state,g);if(!result)continue;
         if(result.lastCommand.result==='applied'){walks++;moved=true;break;}
         if(key(result.round)!==turnKey||!result.hostile)break;
        }
        if(moved)break;
       }
       if(moved)continue;
       break;
      }
     }
     const visible=state.state.actors.filter(t=>t.owner===0&&(t.team===1||t.team===2)&&!triedContacts.has(t.id)).sort((x,y)=>dist(actor.grid,x.grid)-dist(actor.grid,y.grid));
	 const helpActor=reportedHelp&&((state.view===reportedHelp.owner&&id!==reportedHelp.profile)||(state.view!==reportedHelp.owner&&(id===6||p.inventory.some(i=>[201,202].includes(i.item)))));
     if(process.env.SOURCREAM_COOP_INTEGRATED_HOLD_IF_NO_CONTACT==='1'&&!visible.length&&!helpActor)break;
     if(visible.length&&p.ap>=5&&await page.locator('#replica-contact-use').isEnabled()){
      const t=visible[0];await page.locator('#replica-contact').selectOption(String(t.id));
      const aimLimit=Number(process.env.SOURCREAM_COOP_INTEGRATED_GAME_AIM_LEVEL??1);assert(Number.isInteger(aimLimit)&&aimLimit>=0&&aimLimit<=4);
      if(state.gameAimEnabled)await page.locator('#replica-game-aim').selectOption(String(p.ap>=15?aimLimit:p.ap>=8?Math.min(1,aimLimit):0));
      let v=await act(page,'original visible game contact',state,()=>page.locator('#replica-contact-use').click());
      if(v?.lastCommand.result==='rejected'&&state.gameAimEnabled&&p.ap>=8&&key(v.round)===turnKey){
       await page.locator('#replica-game-aim').selectOption('0');v=await act(page,'original visible game contact',v,()=>page.locator('#replica-contact-use').click());
      }
      if(v?.lastCommand.result==='applied'){
       contacts++;
       // The test player may consciously confirm the original game UI
       // warning with a new click, never by retrying the request ID.
       if(v.lastCommand.outcome==='confirmation-required'&&key(v.round)===turnKey&&await page.locator('#replica-contact-use').isEnabled()&&v.state.actors.some(x=>x.id===t.id&&x.grid===t.grid)){
        await page.locator('#replica-contact').selectOption(String(t.id));
        const confirm=await act(page,'original game warning explicitly confirmed',v,()=>page.locator('#replica-contact-use').click());
        if(confirm?.lastCommand.result==='applied'){contacts++;if(confirm.lastCommand.outcome==='complete')continue;}
       }
       if(v.lastCommand.outcome==='complete')continue;
      }
      triedContacts.add(t.id);state=await view(page);
      if(key(state.round)!==turnKey||!state.hostile)break;
     }
     if(process.env.SOURCREAM_COOP_INTEGRATED_HOLD_IF_NO_CONTACT==='1'&&!helpActor&&!(process.env.SOURCREAM_COOP_INTEGRATED_VISIBLE_MOVEMENT==='1'&&visible.length))break;
     // Do not lead with seriously wounded game characters. The player
     // may still use the original aid or visible-contact controls above.
     if(careful&&p.life<55)break;
     const source=own(state,id);if(!source)break;
     if(!visible.length&&!helpActor&&explorationMoves>=optionalExploreLimit)break;
     // An ally learns the patient's last position only through the actual
     // delivered text request. First aid itself still requires visible adjacency.
     const choice=visible[0]??(helpActor?state.state.actors.find(a=>a.owner===reportedHelp.owner&&a.id===reportedHelp.profile)??{grid:reportedHelp.grid}:null),vx=choice?Math.sign(choice.grid%160-source.grid%160):0,vy=choice?Math.sign(Math.floor(choice.grid/160)-Math.floor(source.grid/160)):0;
     if(helpActor&&choice&&dist(source.grid,choice.grid)<=1){
      if(state.view!==reportedHelp.owner&&c?.aidKit&&await page.locator('#replica-aid-use').isEnabled()){
       const patientOption=await page.locator('#replica-aid option').evaluateAll((options,id)=>options.some(o=>o.value===String(id)),reportedHelp.profile);
       if(patientOption){await page.locator('#replica-aid').selectOption(String(reportedHelp.profile));const v=await act(page,'original allied aid after communicated request',state,()=>page.locator('#replica-aid-use').click());if(v?.lastCommand.result==='applied'){aids++;break;}}
      }
      break;
     }
     exploredByActor.add(source.grid);
     // Normal game exploration of locally visible coordinates. Rotate the
     // direction when no contact is visible, rather than repeatedly
     // requesting the same strip at the map edge. The native game decides.
     const cardinal=[[0,-1],[-1,0],[1,0],[0,1]],offset=(turn.round+id)%cardinal.length;
     const exploreDirections=[...cardinal.slice(offset),...cardinal.slice(0,offset)];
     if(process.env.SOURCREAM_COOP_INTEGRATED_COMBAT_GROUP_GOAL==='1'){
      const {x:tx,y:ty}=scanTarget(state.view),x=source.grid%160,y=Math.floor(source.grid/160);
      if(!choice&&dist(source.grid,ty*160+tx)<=2)break;
      exploreDirections.sort(([dx,dy],[ex,ey])=>Math.abs(x+dx*3-tx)+Math.abs(y+dy*3-ty)-Math.abs(x+ex*3-tx)-Math.abs(y+ey*3-ty));
     }
     const directions=choice?[[vx,vy],[vx,0],[0,vy],...exploreDirections]:exploreDirections;
     let didMove=false;
     for(const length of (keepInterruptAP&&!turn.interrupt&&p.ap<=12?[1]:[3,2,1])){
      for(const [dx,dy] of directions){
       if(!dx&&!dy)continue;const x=source.grid%160+dx*length,y=Math.floor(source.grid/160)+dy*length,g=y*160+x;
       if(x<1||x>=159||y<1||y>=159||used.has(g)||(!choice&&exploredByActor.has(g))||state.state.actors.some(t=>t.grid===g)||helpActor&&choice&&!visible.length&&dist(g,choice.grid)>=dist(source.grid,choice.grid))continue;used.add(g);
       const result=await walkVisible(page,state,g);if(!result)continue;
       if(result.lastCommand.result==='applied'){walks++;if(!choice)explorationMoves++;didMove=true;const movedActor=own(result,id);if(movedActor)exploredByActor.add(movedActor.grid);break;}
       state=await view(page);if(key(state.round)!==turnKey||!state.hostile)break;
      }
      if(didMove||key(state.round)!==turnKey||!state.hostile||careful&&p.ap<=3)break;
     }
     if(!didMove)break;
    }
   }
   if(partialReason)break;
   const state=await view(page);
   // ONE original end-turn for the whole player's team, never once per merc.
   if(state.hostile&&key(state.round)===turnKey){const v=await act(page,'original player end-turn',state,()=>page.locator('#replica-end-turn').click());assert.equal(v.lastCommand.result,'applied');turns++;}
  }
  const final=await synchronized(),generation=final[0].generation;
  if(process.env.SOURCREAM_COOP_INTEGRATED_REQUIRE_BREATH_RECOVERY==='1'){
   assert(recoveryOnly&&realtimeWaits>0&&!final[0].round&&final.every(v=>v.world===manifest.world));
   const previous=new Map(initial.flatMap(v=>(v.state?.privates??[]).map(p=>[v.view+':'+p.profile,p])));
   const finalOwn=final.flatMap(v=>(v.state?.privates??[]).map(p=>({p,old:previous.get(v.view+':'+p.profile)})));
   assert(finalOwn.length===previous.size&&finalOwn.every(({p,old})=>old&&p.life===old.life&&p.condition?.bleeding===old.condition?.bleeding&&JSON.stringify(p.inventory)===JSON.stringify(old.inventory)));
   assert(finalOwn.some(({p,old})=>p.condition.breath>old.condition.breath),'original tactical breath never recovered');
   console.log('PASS original recovered breath without strategic time, life, inventory or ownership changes');
  }
  assert(generation>manifest.generation&&(turns>0||partialReason||realtimeMoves>0||realtimeWaits>0||doorActions>0||lookActions>0||stealthChanges>0||guidedCombatMoves>0||contacts>0||equips>0)||process.env.SOURCREAM_COOP_INTEGRATED_TEAM_CONTROL_QA==='disconnect'&&generation===manifest.generation);
  if(roomMotion){await checkRoomMotion(final);assert(roomTransitions.some(r=>r.generation>manifest.generation&&r.exclusive),'no new exclusive room revealed during normal movement');console.log('PASS new original room revealed during motion without reconnect, other renderer stays hidden');}
  // Preserve only each authenticated client's rendered game view for
  // development gameplay review; never expose or inspect a hidden map.
  if(process.env.SOURCREAM_COOP_INTEGRATED_VIEW_CAPTURES==='1'){
   for(const [i,page] of pages.entries())if(final[i].state&&final[i].lastDraw){
    await page.locator('#canvas').screenshot({path:artifact+'/player-'+(i+1)+'-view.png'});
   }
  }
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation,epoch:final[0].epoch,world:manifest.world,turns,steps,contacts,walks,equips,aids,reloads,realtimeMoves,realtimeWaits,doorActions,lookActions,stealthChanges,surrenderRefusals,surrenderAccepts,partialReason,actions,states:final}));
  console.log(partialReason?'PARTIAL original game progress preserved; selection needs investigation':'PASS original multi-merc player turns and genuine game progression',JSON.stringify({generation,turns,steps,contacts,walks,equips,aids,reloads,round:final[0].round,hostile:final[0].hostile}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
