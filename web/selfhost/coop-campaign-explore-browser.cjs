const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,data,artifact,rawManifest]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
 const peers=await Promise.all(['owner','Alice'].map(async(username,index)=>{
  const ctx=await browser.newContext({viewport:{width:1080,height:840}});assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
  const page=await ctx.newPage();await page.goto(base+'/coop');const card=page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})});await card.getByRole('button',{name:'Entrar na sessão'}).click();return {page,card,slot:index+1};
 }));
 for(const p of peers){await p.page.waitForFunction(g=>document.querySelector('#session-checkpoint')?.textContent.includes('revisão '+g)&&document.querySelector('#session-presence')?.textContent.includes('2/2'),manifest.generation,{timeout:40000});await p.page.locator('#own-roster').getByText(/Prisioneiro/).waitFor({timeout:30000});}
 const a=peers[0].page,select=a.getByLabel('Mercenário no sector',{exact:true});await select.selectOption('0');const enter=a.getByRole('button',{name:'Entrar no sector',exact:true});assert(await enter.isEnabled());await enter.click();
 await a.waitForFunction(()=>{const t=document.querySelector('#sector-result')?.textContent;return t&&(t.includes('confirmada.')||t.includes('indisponível')||t.includes('recusada'));},null,{timeout:90000});const notice=await a.locator('#sector-result').textContent();console.log('Original Omerta entry result',notice);
 if(notice!=='Transição de sector confirmada.'){fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation:manifest.generation,world:manifest.world,sectorResult:'unavailable',notice}));return;}
 const generation=manifest.generation+1;for(const p of peers)await p.page.waitForFunction(g=>document.querySelector('#session-checkpoint')?.textContent.includes('revisão '+g),generation,{timeout:30000});
 await Promise.all(peers.map(async p=>{await p.card.getByRole('link',{name:'Vista tática local (prova)'}).click();await p.page.locator('#replica-folder').waitFor({timeout:30000});await p.page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});await p.page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await p.page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});await p.page.locator('#replica-start').click();await p.page.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});}));
 const states=[];for(const p of peers){const d=await p.page.evaluate(()=>window.coopReplica.get());assert(d.lastDraw&&!d.error&&d.generation===generation&&d.world===manifest.world);assert.deepEqual(d.state.sector,[9,1,0]);assert(d.state.privates.every(q=>q.profile===(p.slot===1?0:1)));assert(d.state.actors.some(q=>q.owner===p.slot&&q.id===(p.slot===1?0:1)));assert(!d.state.actors.some(q=>q.id===51||q.id===52));states.push({view:d.view,profile:d.selectedProfile,sector:d.state.sector,contacts:d.state.actors.filter(q=>q.owner===0).map(q=>({id:q.id,team:q.team,name:q.name,grid:q.grid})),hostile:d.hostile,round:d.round});}
 fs.writeFileSync(artifact+'/integrated-resume-final.json',JSON.stringify({generation,world:manifest.world,sectorResult:'applied',states}));console.log('PASS original Omerta sector entry, two rescue mercenary own views',JSON.stringify(states));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
