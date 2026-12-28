const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const pages=[];for(const username of ['owner','Alice']){const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);pages.push(await ctx.newPage());}
  await Promise.all(pages.map(async page=>{await page.goto(base+'/coop');await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(()=>{const s=window.coopReplica?.get();return !!s&&(!!s.error||!!s.engineReady&&s.epoch>0);},{},{timeout:150000});}));
  await Promise.all(pages.map(p=>p.getByText(/Ligados: 2\/2/).waitFor({timeout:60000})));
  const [a,b]=pages,view=p=>p.evaluate(()=>window.coopReplica.get());await b.waitForFunction(()=>!!window.coopReplica.get().lastDraw,{},{timeout:30000});
  await Promise.all(pages.map(p=>p.waitForFunction(m=>{const s=window.coopReplica.get();return s.generation===m.generation&&s.world===m.world&&!s.hostile&&!s.round&&!s.error;},manifest,{timeout:30000})));
  const initial=await Promise.all(pages.map(view));assert.equal(initial[0].state,null);assert(initial[1].state.privates.length===2);
  const candidate=initial[1].state.privates.find(p=>p.inventory.some(i=>i.item===227));assert(candidate);
  await b.locator('#replica-actor').selectOption(String(candidate.profile));await b.waitForFunction(id=>window.coopReplica.get().selectedProfile===id,candidate.profile,{timeout:15000});
  const actions=[],dialogue=[],visited=new Set();let delivered=null;
  const decode=h=>Buffer.from(h==='-'?'':h,'hex').toString('utf8');const distance=(x,y)=>Math.abs(x%160-y%160)+Math.abs(Math.floor(x/160)-Math.floor(y/160));
  const collect=async(before,label)=>{await b.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:125000});const s=await view(b);assert.equal(s.world,manifest.world);if(s.lastCommand.result==='applied')assert.equal(s.generation,before.generation+1);actions.push({kind:label,before:before.generation,after:s.generation,result:s.lastCommand.result});console.log('Original recovered-letter mission',label,s.lastCommand.result,s.generation);return s;};
  const owned=s=>s.state?.actors.find(a=>a.owner===2&&a.id===candidate.profile);
  for(let n=0;n<12;n++){
   let s=await view(b);if(!s.state||s.hostile)break;const actor=owned(s);assert(actor);visited.add(actor.grid);
   const contacts=s.state.actors.filter(t=>t.owner===0&&t.team===4&&['Fatima','Miguel'].includes(decode(t.name))).sort((x,y)=>distance(actor.grid,x.grid)-distance(actor.grid,y.grid));
   const target=contacts[0];
   if(target){console.log('Visible original quest contact',decode(target.name),target.grid,actor.grid);
    if(distance(target.grid,actor.grid)===1){
     await b.locator('#replica-npc').selectOption(String(target.id));await b.waitForFunction(()=>!document.querySelector('#replica-npc-letter').disabled,{},{timeout:20000});const before=await view(b);assert(await b.locator('#replica-npc-letter').isEnabled());await b.locator('#replica-npc-letter').click();
     const until=Date.now()+140000;let revision=-1;
     while(Date.now()<until){const v=await view(b),peer=await view(a);assert.equal(v.world,manifest.world);assert(!peer.npcView,'Foreign dialogue');
      if(v.lastCommand){s=await collect(before,'deliver original quest letter');break;}
      if(v.npcView?.active&&v.npcView.revision!==revision){if(v.npcView.subtitle){dialogue.push(v.npcView.subtitle);console.log('Original visible dialogue',v.npcView.subtitle);}const next=v.npcView.talking?'8':v.npcView.ready?'7':null;if(next!==null){const btn=b.locator(`[data-npc-choice="${next}"]`);if(await btn.isEnabled()){revision=v.npcView.revision;await btn.click();}}}
      await b.waitForTimeout(150);
     }
     const current=await view(b);if(current.lastCommand?.result==='applied'&&!current.state?.privates?.find(p=>p.profile===candidate.profile)?.inventory.some(i=>i.item===227)){
      delivered={id:current.lastCommand.requestId,profile:candidate.profile,npc:decode(target.name),generation:current.generation};break;
     }
     if(!current.lastCommand)throw Error('Original dialogue did not settle');
     if(current.lastCommand.result==='applied')break;
    }
   }
   s=await view(b);const local=owned(s);if(!local||s.hostile)break;
   const lx=local.grid%160,ly=Math.floor(local.grid/160),tx=target?target.grid%160:80,ty=target?Math.floor(target.grid/160):80;
   const vx=Math.sign(tx-lx),vy=Math.sign(ty-ly);let moved=false;
   const candidates=target?[target.grid-1,target.grid+1,target.grid-160,target.grid+160].filter(g=>g>=0&&g<25600&&distance(g,target.grid)===1).sort((x,y)=>distance(local.grid,x)-distance(local.grid,y)):[];
   for(const length of [8,5,3,1])for(const [dx,dy] of [[vx,vy],[vx,0],[0,vy],[-vx,vy],[vx,-vy],[0,-1],[1,0],[-1,0],[0,1]]){if(!dx&&!dy)continue;const x=lx+dx*length,y=ly+dy*length;if(x<1||x>=159||y<1||y>=159)continue;candidates.push(y*160+x);}
   for(const g of candidates){if(visited.has(g)||g===target?.grid||s.state.actors.some(t=>t.grid===g))continue;visited.add(g);await b.locator('#replica-grid').fill(String(g));await b.locator('#replica-walk').click();const after=await collect(s,'original exploration toward visible contact');if(after.lastCommand.result==='applied'){moved=true;break;}s=after;}
   if(!moved)break;
  }
  const finalB=await view(b);await a.waitForFunction(g=>window.coopReplica.get().generation===g,finalB.generation,{timeout:30000});const final=await Promise.all(pages.map(view));assert(final.every(s=>s.world===manifest.world));
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:finalB.generation,epoch:finalB.epoch,world:manifest.world,delivered,actions,dialogue,states:final}));
  console.log(delivered?'PASS recovered original letter accepted by original quest contact':'Original quest exploration preserved; letter not yet delivered',JSON.stringify({generation:finalB.generation,delivered,actions:actions.length}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
