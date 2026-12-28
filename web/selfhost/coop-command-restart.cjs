const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,raw,mode='committed',dir]=process.argv.slice(2),request=JSON.parse(raw);
 const targetEpoch=mode==='before-commit'?3:mode==='abandoned'?4:2;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
   const pages=[];
   for(const username of ['owner','Alice']){
     const ctx=await browser.newContext();
     const login=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});
     assert.equal(login.status(),200);const account=(await login.json()).id;
     const page=await ctx.newPage();pages.push(page);await page.goto(base+'/coop');
     await page.evaluate(({account,cid})=>{
       const ws=new WebSocket('ws://'+location.host+'/api/coop/campaigns/'+cid+'/session');
       window.qa={state:null,projection:null,queued:null,result:null,ws};
       const send=(op,command)=>ws.send(JSON.stringify({account,op,...(command?{command}:{})}));
       ws.onopen=()=>send('join');
       ws.onmessage=e=>{
         const d=JSON.parse(e.data);window.qa.state=d;if(d.projection)window.qa.projection=d.projection;
         if(d.command)window.qa.result=d.command;
         const queued=window.qa.queued;window.qa.queued=null;
         if(queued)send('command',queued);else send('heartbeat');
       };
     },{account,cid});
   }
   for(const page of pages)try{await page.waitForFunction(e=>window.qa?.state?.epoch===e&&window.qa.state.phase==='paused'&&window.qa.state.online===2&&window.qa.projection!==null,targetEpoch,{timeout:90000});}
   catch(e){console.error('QA restart state',await page.evaluate(()=>({epoch:window.qa?.state?.epoch,phase:window.qa?.state?.phase,online:window.qa?.state?.online,projection:window.qa?.projection?.kind,ws:window.qa?.ws?.readyState})));throw e;}
   const a=pages[0],b=pages[1];
   const state=page=>page.evaluate(()=>window.qa.state);
   assert.equal((await state(a)).generation,2);assert.equal((await state(b)).generation,2);
   assert.equal((await state(a)).recovered,mode==='abandoned');
   if(mode==='before-commit'){
     const next=await a.evaluate(()=>({epoch:window.qa.state.epoch,rev:window.qa.projection.rev,actor:window.qa.state.profile,action:'crouch',requestId:crypto.randomUUID().replaceAll('-','')}));
     fs.writeFileSync(dir+'/pending-request.json',JSON.stringify(next));
     const until=Date.now()+15000;
     while(!fs.existsSync(dir+'/go')){if(Date.now()>until)throw Error('Missing test coordinator');await new Promise(r=>setTimeout(r,50));}
     await a.evaluate(r=>{window.qa.queued=r;},next);
     await a.waitForFunction(()=>window.qa.ws.readyState===WebSocket.CLOSED,{},{timeout:20000});
     console.log('PASS isolated client observed abrupt pre-commit disconnect');return;
   }
   await a.evaluate(r=>{window.qa.queued=r;},request);
   await a.waitForFunction(expected=>window.qa.result?.result===expected,mode==='abandoned'?'abandoned':'applied');
   const reply=await a.evaluate(()=>window.qa.result);
   assert.deepEqual(reply,{requestId:request.requestId,result:mode==='abandoned'?'abandoned':'applied',generation:2});
   await a.evaluate(r=>{window.qa.result=null;window.qa.queued={...r,requestId:crypto.randomUUID().replaceAll('-','')};},request);
   await a.waitForFunction(()=>window.qa.result?.result==='stale-epoch');
   assert.equal((await state(a)).generation,2);
   console.log('PASS abrupt host restart: '+mode+' result in new epoch, old-epoch new request rejected, unchanged generation');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
