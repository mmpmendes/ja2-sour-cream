const {chromium}=require('playwright');const assert=require('node:assert/strict');const fs=require('node:fs');
(async()=>{
 const [base,password,raw,artifact]=process.argv.slice(2),m=JSON.parse(raw);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const contexts=await Promise.all([browser.newContext(),browser.newContext()]);
  for(const [i,ctx] of contexts.entries()){
   await ctx.addInitScript(()=>{const add=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(t,cb,...opts){if(t!=='message'||typeof cb!=='function')return add.call(this,t,cb,...opts);return add.call(this,t,function(e){const d=JSON.parse(e.data);window.qaState=d;if(d.projection?.kind==='snapshot')window.qaProjection=d.projection;return cb.call(this,e);},...opts);};});
   assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username:i===0?'owner':'Alice',password}})).status(),200);
  }
  const pages=await Promise.all(contexts.map(c=>c.newPage()));
  await Promise.all(pages.map(async p=>{await p.goto(base+'/coop');await p.locator('article').filter({has:p.getByRole('heading',{name:'Tactical projection QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();await p.waitForFunction(()=>window.qaState?.paused&&window.qaState.online===2&&window.qaState.scene===1&&window.qaState.generation===2&&window.qaState.epoch===4&&window.qaState.world===111900,{},{timeout:90000});}));
  let gen=2;
  for(const [i,p] of pages.entries()){
   const [actor,x,y,grid]=m.expected[i];await p.getByLabel('Mercenário no sector').selectOption(String(actor));await p.getByRole('button',{name:'Entrar no sector',exact:true}).click();gen++;
   await p.waitForFunction(({actor,x,y,grid,gen})=>window.qaState?.generation===gen&&window.qaState.scene===2&&window.qaState.sectorView?.[0]===x&&window.qaState.sectorView?.[1]===y&&window.qaProjection?.sector?.[1]===y&&window.qaProjection.actors?.some(v=>v.id===actor&&v.grid===grid),{actor,x,y,grid,gen},{timeout:60000});
   await p.screenshot({path:artifact+'/normal-'+actor+'.png'});await p.getByRole('button',{name:'Voltar ao mapa estratégico',exact:true}).click();gen++;
   await Promise.all(pages.map(q=>q.waitForFunction(g=>window.qaState?.scene===1&&window.qaState.generation===g&&window.qaState.world===111900,gen,{timeout:60000})));
  }
  console.log('PASS two authenticated normal-sector reentries restored exact four-merc handoff grids');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
