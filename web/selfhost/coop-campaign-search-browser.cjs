const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const decode=h=>Buffer.from(h==='-'?'':h,'hex').toString('utf8');
const distance=(a,b)=>Math.abs(a%160-b%160)+Math.abs(Math.floor(a/160)-Math.floor(b/160));
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const actions=[],dialogue=[];
 try{
 const pages=await Promise.all(['owner','Alice'].map(async(username,index)=>{
  const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
  const page=await ctx.newPage();await page.goto(base+'/coop');const card=page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})});await card.getByRole('link',{name:'Vista tática local (prova)'}).click();await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await page.locator('#replica-start').click();await page.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});await page.getByText(/Ligados: 2\/2/).waitFor();return page;
 }));
 const view=p=>p.evaluate(()=>window.coopReplica.get());const initial=await Promise.all(pages.map(view));assert(initial.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&!s.hostile&&s.lastDraw&&s.state.sector.join()==='9,1,0'));assert.deepEqual(initial.map(s=>s.state.privates.map(v=>v.profile)),[[0],[1]]);
 for(const [i,p] of pages.entries())await p.screenshot({path:artifact+`/start-${i+1}.png`});
 if(process.env.SOURCREAM_COOP_INTEGRATED_UI_CASE==='1'){
  let selections=0;const inventories=[];
  for(const [i,p] of pages.entries()){
   const text=await p.locator('#replica-inventory').textContent();
   assert(initial[i].state.privates[0].inventory.length>0&&text.includes(' ×')&&!/#\d+/.test(text),text);inventories.push(text);
   for(const target of initial[i].state.actors.filter(a=>a.owner===0&&a.team===4)){
    const pos=await p.evaluate(grid=>{const n=Module._sc13ReplicaV2GridScreen(grid);if(n<0)return null;const c=document.querySelector('#canvas'),r=c.getBoundingClientRect();return {x:r.left+(n>>>16)*r.width/c.width,y:r.top+(n&65535)*r.height/c.height};},target.grid);
    if(!pos)continue;
    const select=p.locator('#replica-npc'),other=(await select.locator('option').evaluateAll(o=>o.map(x=>x.value))).find(v=>v!==String(target.id));if(other)await select.selectOption(other);
    await p.mouse.click(pos.x,pos.y);assert.equal(await select.inputValue(),String(target.id));assert.equal(await p.locator('#replica-target-hint').textContent(),'Selecionado: '+decode(target.name));assert(await p.locator('#replica-target-hint').isVisible());selections++;break;
   }
  }
  assert(selections>0,'No visible NPC selected on original map');const final=await Promise.all(pages.map(view));assert(final.every(s=>s.generation===manifest.generation&&s.world===manifest.world&&!s.lastCommand&&!s.request));
  fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,world:manifest.world,inventories,selections}));console.log('PASS original own item labels and local map NPC selection without commands',JSON.stringify({selections,inventories}));return;
 }
 const collect=async(p,before,kind)=>{await p.waitForFunction(()=>window.coopReplica.get().lastCommand!==null,{},{timeout:120000});const s=await view(p),r=s.lastCommand;assert.equal(s.world,manifest.world);if(r.result==='applied')assert.equal(r.generation,before.generation+1);actions.push({view:s.view,kind,before:before.generation,after:r.generation,result:r.result,outcome:r.outcome});console.log('Original Omerta action',s.view,kind,r.result,r.outcome??'',r.generation);return s;};
 const owned=(s,id)=>s.state.actors.find(a=>a.owner===s.view&&a.id===id);
 let found=false;const visited=new Map();let moves=0;
 for(let i=0;i<Number(process.env.SOURCREAM_COOP_INTEGRATED_SEARCH_STEPS??8);i++){
  // One original action at a time; each client chooses only from its own
  // visible contacts and own position, never another hidden game state.
  const p=pages[i%2],id=i%2;let s=await view(p);if(!s.state||s.hostile)break;const a=owned(s,id);assert(a);await p.locator('#replica-actor').selectOption(String(id));
  const preferred=process.env.SOURCREAM_COOP_INTEGRATED_SEARCH_NPC;const npcs=s.state.actors.filter(t=>t.owner===0&&t.team===4&&t.name!=='436f6e74616374').sort((x,y)=>(Number(decode(y.name)===preferred)-Number(decode(x.name)===preferred))||distance(x.grid,a.grid)-distance(y.grid,a.grid));
  if(npcs.length){const target=npcs[0];console.log('Visible original contact',s.view,decode(target.name),target.grid,a.grid);if(distance(a.grid,target.grid)===1){
    await p.locator('#replica-npc').selectOption(String(target.id));const start=s;await p.locator('#replica-npc-talk').click();const choices=[6,1,2,7];const until=Date.now()+100000;const lines=new Set();
    while(Date.now()<until){const v=await view(p);assert.equal(v.world,manifest.world);if(v.npcView?.active){const subtitle=v.npcView.subtitle;if(subtitle&&!lines.has(subtitle)){lines.add(subtitle);dialogue.push({player:s.view,npc:decode(target.name),text:subtitle});console.log('Original visible dialogue',subtitle);}if(v.npcView.talking){const next=p.locator('[data-npc-choice="8"]');if(await next.isEnabled())await next.click();}else if(v.npcView.ready){const choice=p.locator(`[data-npc-choice="${choices[0]??7}"]`);if(await choice.isEnabled()){await choice.click();choices.shift();}}}if(v.lastCommand){s=await collect(p,start,'talk');break;}await new Promise(r=>setTimeout(r,150));}
    if(s.lastCommand?.result==='applied'){found=true;break;}if(!s.lastCommand)throw Error('Original dialogue did not settle');
  }}
  const visitedSet=visited.get(id)??new Set();visited.set(id,visitedSet);
  s=await view(p);const actor=owned(s,id);if(!actor||s.hostile)break;const target=npcs[0],split=process.env.SOURCREAM_COOP_INTEGRATED_SEARCH_DIRECTION==='split';const tx=target?target.grid%160:split?(id===0?120:40):80,ty=target?Math.floor(target.grid/160):split?64:80;
  const vx=Math.sign(tx-actor.grid%160),vy=Math.sign(ty-Math.floor(actor.grid/160));let moved=false;
  if(target){const adjacent=[target.grid-1,target.grid+1,target.grid-160,target.grid+160].filter(g=>g>=0&&g<=25599&&distance(g,target.grid)===1&&!visitedSet.has(g)&&!s.state.actors.some(t=>t.grid===g)).sort((x,y)=>distance(actor.grid,x)-distance(actor.grid,y));for(const g of adjacent){visitedSet.add(g);await p.locator('#replica-grid').fill(String(g));await p.locator('#replica-walk').click();const after=await collect(p,s,'approach visible NPC');if(after.lastCommand.result==='applied'){moves++;moved=true;break;}}}
  if(!moved)for(const n of target?[2,1]:[8,5,3,1]){for(const [dx,dy] of [[vx,vy],[vx,0],[0,vy],[-vx,vy],[vx,-vy],[1,0],[0,1],[-1,0],[0,-1]]){if(!dx&&!dy)continue;const x=actor.grid%160+dx*n,y=Math.floor(actor.grid/160)+dy*n,g=y*160+x;if(x<1||x>=159||y<1||y>=159||g===target?.grid||visitedSet.has(g)||s.state.actors.some(t=>t.grid===g))continue;visitedSet.add(g);await p.locator('#replica-grid').fill(String(g));await p.locator('#replica-walk').click();const after=await collect(p,s,'walk');if(after.lastCommand.result==='applied'){moves++;moved=true;break;}}if(moved)break;}
  if(!moved)break;
  const after=await view(p);console.log('Own visible original position',after.view,owned(after,id)?.grid,after.state?.actors.filter(t=>t.owner===0&&t.team===4).map(t=>[decode(t.name),t.grid]));
  const generation=after.generation;await Promise.all(pages.map(x=>x.waitForFunction(g=>window.coopReplica.get().generation===g,generation,{timeout:30000})));
 }
 const final=await Promise.all(pages.map(view)),generation=Math.max(...final.map(s=>s.generation));assert(generation>manifest.generation&&final.every(s=>s.world===manifest.world));for(const [i,p] of pages.entries())await p.screenshot({path:artifact+`/final-${i+1}.png`});fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation,world:manifest.world,moves,found,dialogue,actions,states:final}));console.log('PASS original Omerta exploratory continuation',JSON.stringify({generation,moves,found,lines:dialogue.length}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
