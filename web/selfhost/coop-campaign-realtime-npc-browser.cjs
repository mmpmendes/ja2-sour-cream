const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const dist=(a,b)=>Math.abs(a%160-b%160)+Math.abs(Math.floor(a/160)-Math.floor(b/160));
const decode=h=>Buffer.from(h==='-'?'':h,'hex').toString('utf8');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=await Promise.all(['owner','Alice'].map(async username=>{
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
   const p=await ctx.newPage();await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await p.locator('#replica-folder').waitFor({timeout:30000});await p.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await p.locator('#replica-folder').setInputFiles(data,{timeout:120000});await p.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await p.locator('#replica-start').click();await p.waitForFunction(()=>{const s=window.coopReplica?.get();return s?.error||s?.engineReady&&s.epoch>0;},{},{timeout:150000});await p.getByText(/Ligados: 2\/2/).waitFor({timeout:60000});return p;
  }));
  const view=p=>p.evaluate(()=>window.coopReplica.get());
  await Promise.all(pages.map(p=>p.waitForFunction(m=>{const s=window.coopReplica.get();return s.generation===m.generation&&s.world===m.world&&s.hostile&&!s.round&&s.lastDraw&&s.realtimeNpcEnabled&&!s.error;},manifest,{timeout:45000})));
  const initial=await Promise.all(pages.map(view));
  assert(initial.every(s=>s.state.privates.every(p=>p.life>=15&&p.condition.bleeding===0)));
  const npcName=process.env.SOURCREAM_COOP_INTEGRATED_REALTIME_NPC_TARGET??'Pacos',giveLetter=process.env.SOURCREAM_COOP_INTEGRATED_REALTIME_NPC_LETTER==='1';
  const contact=s=>s.state?.actors.find(a=>a.owner===0&&a.team===4&&decode(a.name)===npcName);
  const start=initial.find(s=>contact(s));assert(start,'Original named NPC not visible in authenticated view');
  const p=pages[start.view-1],peer=pages[2-start.view];
  const target0=contact(start),actors=start.state.actors.filter(a=>a.owner===start.view&&a.team===0).sort((a,b)=>dist(a.grid,target0.grid)-dist(b.grid,target0.grid));
  const actorId=giveLetter?start.state.privates.find(p=>p.inventory.some(i=>i.item===227&&i.count===1))?.profile:actors[0].id;
  assert(actors.some(a=>a.id===actorId),'No owned actor with the original quest item in the visible view');
  const actions=[],dialogue=[],visited=new Set();let talked=false,delivered=null;
  await p.locator('#replica-squad-cards [data-profile="'+actorId+'"]').click();await p.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,actorId,{timeout:15000});
  const own=s=>s.state?.actors.find(a=>a.owner===s.view&&a.id===actorId);
  async function result(before,label,dispatch){
   const old=before.lastCommand?.requestId??null;await dispatch();
   try{await p.waitForFunction(k=>{const s=window.coopReplica.get();return s.request||s.lastCommand?.requestId&&s.lastCommand.requestId!==k;},old,{timeout:5000});}catch(e){if(e.name==='TimeoutError')return null;throw e;}
   await p.waitForFunction(k=>{const s=window.coopReplica.get();return s.lastCommand?.requestId&&s.lastCommand.requestId!==k;},old,{timeout:125000});
   const after=await view(p);assert.equal(after.world,manifest.world);assert(after.generation>=before.generation);
   actions.push({label,actor:actorId,result:after.lastCommand.result,generation:after.generation});console.log('Original realtime NPC',label,after.lastCommand.result,after.generation);
   await peer.waitForFunction(g=>window.coopReplica.get().generation===g,after.generation,{timeout:30000});return after;
  }
  for(let n=0;n<12;n++){
   const s=await view(p),a=own(s),t=contact(s);if(!a||!t||s.round||!s.hostile||s.state.privates.find(x=>x.profile===actorId)?.condition.bleeding>0)break;
   visited.add(a.grid);console.log('Visible NPC',decode(t.name),t.grid,'own',a.grid);
   if(dist(a.grid,t.grid)===1){
    const button=giveLetter?'#replica-npc-letter':'#replica-npc-talk';await p.waitForFunction(b=>!document.querySelector(b).disabled,button,{timeout:20000});assert(await p.locator(button).isEnabled());assert(await p.locator('#replica-npc-wait').isDisabled());assert(await p.locator('#replica-idle-wait').isDisabled());
    await p.locator('#replica-npc').selectOption(String(t.id));const old=s.lastCommand?.requestId??null;await p.locator(button).click();
    const until=Date.now()+140000, choices=giveLetter?[7]:[1,7];let seenRev=-1;
    while(Date.now()<until){const v=await view(p),other=await view(peer);assert.equal(v.world,manifest.world);assert(!other.npcView,'Opponent account received private NPC conversation');
     if(v.npcView?.active&&v.npcView.revision!==seenRev){if(v.npcView.subtitle){dialogue.push(v.npcView.subtitle);console.log('Original visible dialogue',v.npcView.subtitle);}const next=v.npcView.talking?'8':v.npcView.ready?String(choices[0]??7):null;if(next!==null){const btn=p.locator('[data-npc-choice="'+next+'"]');if(await btn.isEnabled()){seenRev=v.npcView.revision;await btn.click();if(next!=='8')choices.shift();}}}
     if(v.lastCommand?.requestId&&v.lastCommand.requestId!==old){actions.push({label:'original talk',actor:actorId,result:v.lastCommand.result,generation:v.generation});console.log('Original realtime NPC talk receipt',v.lastCommand.result,v.generation);talked=v.lastCommand.result==='applied'&&dialogue.length>0;if(giveLetter&&v.lastCommand.result==='applied'&&!v.state?.privates?.find(q=>q.profile===actorId)?.inventory.some(i=>i.item===227))delivered={id:v.lastCommand.requestId,profile:actorId,npc:npcName,generation:v.generation};break;}await p.waitForTimeout(150);
    }
    assert((await view(p)).lastCommand?.requestId!==old&&(await view(p)).lastCommand,'Original NPC command did not settle');
    await peer.waitForFunction(g=>window.coopReplica.get().generation===g,(await view(p)).generation,{timeout:30000});break;
   }
   const candidates=[t.grid-1,t.grid+1,t.grid-160,t.grid+160].filter(g=>g>=0&&g<25600&&dist(g,t.grid)===1&&dist(a.grid,g)<=4).sort((g,h)=>dist(a.grid,g)-dist(a.grid,h));
   const vx=Math.sign(t.grid%160-a.grid%160),vy=Math.sign(Math.floor(t.grid/160)-Math.floor(a.grid/160));
   for(const len of [4,2,1])for(const [dx,dy] of [[vx,vy],[vx,0],[0,vy]]){if(dx||dy)candidates.push(a.grid+dy*160*len+dx*len);}
   let moved=false;
   for(const g of candidates){if(g<0||g>=25600||dist(g,t.grid)>=dist(a.grid,t.grid)||visited.has(g)||s.state.actors.some(x=>x.grid===g))continue;visited.add(g);
    await p.locator('#canvas').scrollIntoViewIfNeeded();
    const pos=await p.evaluate(g=>{const n=Module._sc13ReplicaV2GridScreen(g);if(n<0)return null;const c=document.querySelector('#canvas'),r=c.getBoundingClientRect();const x=r.left+(n>>>16)*r.width/c.width,y=r.top+(n&65535)*r.height/c.height;return document.elementFromPoint(x,y)===c?{x,y}:null;},g);
    if(!pos)continue;const after=await result(await view(p),'approach visible NPC',()=>p.mouse.click(pos.x,pos.y));if(after?.lastCommand.result==='applied'){moved=true;break;}
   }
   if(!moved)break;
   await p.locator('#replica-squad-cards [data-profile="'+actorId+'"]').click();
  }
  const final=await Promise.all(pages.map(view));assert(final.every(s=>s.world===manifest.world&&!s.error));assert(final[0].generation>manifest.generation);
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:final[0].generation,epoch:final[0].epoch,world:manifest.world,talked,delivered,actions,dialogue,states:final}));console.log(talked?'PASS original NPC dialogue in hostile realtime':'PARTIAL original approach to visible NPC',JSON.stringify({generation:final[0].generation,talked,actions:actions.length}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
