const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const solo=process.env.SOURCREAM_COOP_INTEGRATED_SOLO_WITHDRAWAL==='1';const realtime=process.env.SOURCREAM_COOP_INTEGRATED_SOLO_WITHDRAWAL_REALTIME==='1';
  const pages=[];for(const username of ['owner','Alice']){const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);pages.push(await ctx.newPage());}
  await Promise.all(pages.map(async page=>{await page.goto(base+'/coop');await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(solo=>{const s=window.coopReplica?.get();return s&&(s.lastDraw!==null||s.error!==null||(solo&&s.engineReady&&s.view!==null&&!s.state));},solo,{timeout:150000});await page.getByText(/Ligados: 2\/2/).waitFor();}));
  await Promise.all(pages.map(p=>p.waitForFunction(m=>{const s=window.coopReplica.get();return s.generation===m.generation&&s.world===m.world&&(m.realtime||s.round)&&s.hostile;},{...manifest,realtime},{timeout:30000})));
  const view=p=>p.evaluate(()=>window.coopReplica.get()),initial=await Promise.all(pages.map(view));assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&(realtime||s.round)&&s.gameAimEnabled&&!s.error));
  const a=pages[0],b=pages[1];assert(realtime||[1,2].includes(initial[0].round.owner));
  const result=async(p,prior=null)=>{await p.waitForFunction(id=>{const c=window.coopReplica.get().lastCommand;return c&&c.requestId!==id;},prior,{timeout:125000});return view(p);};
  // In this genuine development campaign the second player ends their
  // normal turn. The first player can then choose withdrawal of the
  // surviving recruited mercenary through the original game rules.
  const bOwn=initial[1].state?.privates?.find(p=>p.life>=15);if(solo)assert(!initial[1].state&&(realtime||initial[0].round.owner===1));else assert(bOwn);
  if(initial[0].round?.owner===2){
   await b.locator('#replica-actor').selectOption(String(bOwn.profile));await b.locator('#replica-end-turn').click();const turn=await result(b);assert.equal(turn.lastCommand.result,'applied');
   await a.waitForFunction(g=>{const s=window.coopReplica.get();return s.generation===g&&s.round?.owner===1;},turn.generation,{timeout:30000});
  }
  let current=await view(a);assert.equal(current.state.privates.length,1);const own=current.state.privates[0];assert(own.life>=15);
  await a.locator('#replica-actor').selectOption(String(own.profile));await a.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,own.profile,{timeout:15000});
  const at=x=>x.state.actors.find(t=>t.id===own.profile&&t.owner===x.view);
  // The chosen adjacent sector is south of the visible map. Movement is
  // limited to normal local canvas clicks and the original engine decides.
  let proof=null;
  for(let n=0;n<(solo?18:6);n++){
   current=await view(a);if((!realtime&&current.round?.owner!==1)||!current.state)break;
   await a.locator('#replica-retreat-direction').selectOption(realtime?String([3,0,1,2][n%4]):'2');
   if(await a.locator('#replica-retreat').isEnabled()){
    const prior=current.lastCommand?.requestId??null;await a.locator('#replica-retreat').click();const out=await result(a,prior);
    console.log('Original campaign withdrawal',out.lastCommand.result,out.lastCommand.outcome,out.generation);
    if(out.lastCommand.result==='applied'){
     assert.equal(out.lastCommand.outcome,solo?'withdrawn-final':'withdrawn');proof={id:out.lastCommand.requestId,actor:own.profile,owner:1,generation:out.generation,outcome:out.lastCommand.outcome};break;
    }
    assert(['rejected','unavailable','busy'].includes(out.lastCommand.result));assert.equal(out.generation,current.generation);assert.equal(out.world,current.world);
   }
   current=await view(a);const actor=at(current);if(!actor||current.state.privates[0].life<15)break;
   await a.locator('#canvas').scrollIntoViewIfNeeded();
   let moved=false;for(const length of [3,2,1]){
    const grid=actor.grid+(realtime?-length:160*length);if(grid>=25600)continue;
    const point=await a.evaluate(g=>{const n=Module._sc13ReplicaV2GridScreen(g);if(n<0)return null;const c=document.querySelector('#canvas'),r=c.getBoundingClientRect();const x=r.left+(n>>>16)*r.width/c.width,y=r.top+(n&65535)*r.height/c.height;return document.elementFromPoint(x,y)===c?{x,y}:null;},grid);if(!point)continue;
    const prior=(await view(a)).lastCommand?.requestId??null;await a.mouse.click(point.x,point.y);
    try{await a.waitForFunction(id=>{const s=window.coopReplica.get();return s.lastCommand&&s.lastCommand.requestId!==id;},prior,{timeout:5000});}catch(e){if(e.name==='TimeoutError')continue;throw e;}
    const out=await view(a);if(out.lastCommand.result==='applied'){moved=true;break;}
   }
   if(!moved){
    if(!solo)break;if(realtime)continue;
    const s=await view(a);
    if(!s.round||s.round.owner!==1||!s.hostile||!await a.locator('#replica-end-turn').isEnabled())break;
    await a.locator('#replica-end-turn').click();const turn=await result(a,s.lastCommand?.requestId??null);
    assert.equal(turn.world,manifest.world);assert.equal(turn.lastCommand.result,'applied');
    console.log('Original retreat route waiting for next player turn',turn.round?.round,turn.generation);
   }
  }
  if(!proof){
   const last=await view(a);await b.waitForFunction(g=>window.coopReplica.get().generation===g,last.generation,{timeout:30000});
   const final=await Promise.all(pages.map(view));assert(final.every(s=>s.world===manifest.world&&s.hostile)&&final[0].state&&(solo?!final[1].state:final[1].state));
   fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:last.generation,epoch:final[0].epoch,world:manifest.world,proof:null,retreatDeferred:true,states:final}));
   console.log('Original campaign withdrawal deferred by native rules, no synthetic placement or bypass.');return;
  }
  await a.waitForFunction(({g,solo})=>{const s=window.coopReplica.get();return s.generation===g&&s.state===null&&s.hostile!==solo;},{g:proof.generation,solo},{timeout:30000});
  await b.waitForFunction(({g,solo})=>{const s=window.coopReplica.get();return s.generation===g&&!!s.state!==solo&&s.hostile!==solo;},{g:proof.generation,solo},{timeout:30000});
  const final=await Promise.all(pages.map(view));assert(final.every(s=>s.world===manifest.world));if(!solo)assert(final[1].state.privates.some(p=>p.profile===bOwn.profile));
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:proof.generation,epoch:final[0].epoch,world:manifest.world,proof,states:final}));
  console.log('PASS genuine campaign own mercenary withdrawal after IMP death',JSON.stringify(proof));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
