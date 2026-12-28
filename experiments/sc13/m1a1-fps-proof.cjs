// SC13 FPS follow-up: actual native engine + actual WASM renderer,
// existing local data and disposable shared fixture. No production networking.
const fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),{execFileSync}=require('node:child_process');
const [ipc,site,fixture,data,enginePidStr]=process.argv.slice(2);
const participants=Number(process.env.SC13_REPLICA_PLAYERS||4);assert([4,10].includes(participants));
const profiles=[51,52,53,54,55,56,165,166,167,168].slice(0,participants);
const enginePid=Number(enginePidStr), wait=ms=>new Promise(r=>setTimeout(r,ms)), file=n=>path.join(ipc,n);
const atomic=async(n,s)=>{await fs.writeFile(file(n+'.tmp'),s);await fs.rename(file(n+'.tmp'),file(n));};
const percentile=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.max(0,Math.ceil(a.length*p)-1)];
const stats=a=>({count:a.length,mean:a.reduce((x,y)=>x+y,0)/a.length,p95:percentile(a,.95),max:Math.max(...a)});
const tokens=Array.from({length:participants},()=>crypto.randomBytes(24).toString('hex'));
const clients=new Map(tokens.map((t,i)=>[t,{i:i+1,sent:0,events:0,requests:0,res:null}]));
let state,cmdSeq=0,commandQueue=Promise.resolve(),matches=0,traffic=[];
async function readState(){
 const l=(await fs.readFile(file('replica-state'),'utf8')).trim().split('\n');
 const seq=Number(l.shift()),units=l.map(x=>x.split(' ').map(Number));assert.equal(units.length,participants); assert.deepEqual(units.map(u=>u[0]),profiles);return {seq,units};
}
function send(c,full,changed){
 if(!c.res)return;const s='data: '+JSON.stringify({seq:state.seq,full,units:changed})+'\n\n';
 if(!c.res.write(s)){c.res.end();c.res=null;return;}c.sent+=Buffer.byteLength(s);c.events++;traffic.push({at:performance.now(),client:c.i,bytes:Buffer.byteLength(s),fields:changed.length,full});
}
async function tick(){
 const next=await readState();if(!state){state=next;return;}
 if(next.seq<=state.seq)return;
 const changed=next.units.filter((u,i)=>JSON.stringify(u)!==JSON.stringify(state.units[i]));
 state=next;for(const c of clients.values())send(c,false,changed);
}
function enqueue(fn){const r=commandQueue.then(fn);commandQueue=r.catch(()=>{});return r;}
async function command(c,u){
 const target=Number(u.searchParams.get('target')),action=u.searchParams.get('action'),grid=Number(u.searchParams.get('grid'));
 assert(['select','walk','crouch','stand'].includes(action));assert(Number.isInteger(grid)&&Number.isInteger(target));
 const id=++cmdSeq,t=performance.now();await atomic('command',id+' '+c.i+' '+target+' '+action+' '+grid+'\n');
 for(let i=0;i<2000;i++){
  const l=(await fs.readFile(file('command-response'),'utf8').catch(()=> '')).trim().split('\n');
  if(Number(l[0].split(' ')[0])===id){return {status:l[0].split(' ')[1],id,elapsed:performance.now()-t};}
  await wait(5);
 }throw Error('engine command timeout');
}
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.data':'application/octet-stream','.css':'text/css'};
const assets=new Set(['index.html','ja2.js','ja2.wasm','ja2.data','launcher.mjs','i18n.mjs','import.mjs','sync.mjs','backup.mjs','devices.mjs','style.css']);
const server=http.createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://127.0.0.1'),[,,token]=u.pathname.split('/'),c=clients.get(token);
 if(u.pathname.startsWith('/state/')){
  if(!c||req.method!=='GET'){res.writeHead(403);return res.end();}
  if(c.res)c.res.end();c.res=res;res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'keep-alive'});send(c,true,state.units);
  res.on('close',()=>{if(c.res===res)c.res=null;});return;
 }
 if(u.pathname.startsWith('/command/')){
  if(!c||req.method!=='POST'){res.writeHead(403);return res.end();}
  const r=await enqueue(()=>command(c,u)),body=JSON.stringify(r);c.sent+=Buffer.byteLength(body);c.requests++;
  res.writeHead(200,{'Content-Type':'application/json'});return res.end(body);
 }
 const name=u.pathname==='/'?'index.html':u.pathname.slice(1);
 if(!assets.has(name)||req.method!=='GET'){res.writeHead(404);return res.end();}
 const b=await fs.readFile(path.join(site,name));res.writeHead(200,{'Content-Type':mime[path.extname(name)],'Content-Length':b.length});res.end(b);
 }catch(e){if(!res.headersSent)res.writeHead(500);res.end(String(e));}});
const boot=async(page,token,index,fixture64)=>{
 await page.goto(base);
 await page.waitForFunction(()=>!!window.Module?.FS && !document.querySelector('#game-directory').disabled,{},{timeout:60000});
 await page.locator('#game-directory').setInputFiles(data,{timeout:120000});
 await page.locator('#play').waitFor({state:'visible'});
 await page.waitForFunction(()=>!document.querySelector('#play').disabled,{},{timeout:180000});
 await page.evaluate(({b,participants})=>{
  const FS=Module.FS;FS.mkdirTree('/ja2-profile/SavedGames');FS.writeFile('/ja2-profile/SavedGames/M0Fixture.sav',Uint8Array.from(atob(b),x=>x.charCodeAt(0)));FS.writeFile('/sc13-replica-enable',String(participants));
 },{b:fixture64,participants});
 await page.locator('#play').click({timeout:30000});
 await page.waitForFunction(()=>Module.FS.analyzePath('/sc13-replica-ready').exists||Module.FS.analyzePath('/sc13-replica-error').exists,{},{timeout:120000});
 await page.evaluate(()=>{
  if(Module.FS.analyzePath('/sc13-replica-error').exists)throw Error(Module.FS.readFile('/sc13-replica-error',{encoding:'utf8'}));
 });
 await page.evaluate(({token,index,profiles})=>{
  const FS=Module.FS, ready=FS.readFile('/sc13-replica-ready',{encoding:'utf8'}).split(' ').map(Number);
  let units=[],sequence=0,sourceSeq=0,eventSource=null,events=0,bytes=0, pending=false, renderCount=0, last;
  const text='/sc13-replica-frame',ack='/sc13-replica-ack';
  window.connectReplica=()=>{
   if(eventSource)eventSource.close();
   eventSource=new EventSource('/state/'+token);
   eventSource.onmessage=e=>{const s=JSON.parse(e.data);if(s.full)units=s.units;else if(s.seq>sourceSeq){for(const u of s.units)units[profiles.indexOf(u[0])]=u;}sourceSeq=s.seq;events++;bytes+=new TextEncoder().encode(e.data).length;};
  };
  window.disconnectReplica=()=>{eventSource?.close();eventSource=null;};
  window.replicaState=()=>({units:structuredClone(units),seq:sourceSeq,events,bytes,renderCount,last,ready});
  window.replicaCommand=async(action,target,grid=0)=>{const r=await fetch('/command/'+token+'?action='+action+'&target='+target+'&grid='+grid,{method:'POST'});return r.json();};
  // Render once synchronously in the browser RAF callback. All network state
  // is already local and camera motion never changes the native engine.
  function draw(pan,timestamp){
   if(pending||units.length!==profiles.length)throw Error('state not ready');pending=true;
   const start=performance.now(),view=units[index-1],s=++sequence,seq=sourceSeq,snapshot=structuredClone(units);
   const x=Math.round(view[2]+[-12,12,-16,16,-24,24,-15,15,-9,9][index-1]+pan*18),y=Math.round(view[3]+[-8,8,12,-12,-12,12,-18,18,-22,22][index-1]+pan*15);
   FS.writeFile(text,[s,x,y,profiles[index-1]].join(' ')+'\n'+snapshot.map(u=>u.join(' ')).join('\n')+'\n');
   try{
    if(Module._sc13ReplicaDraw()!==1)throw Error('renderer did not accept draw');
    const submitted=performance.now();
    if(FS.analyzePath('/sc13-replica-error').exists)throw Error(FS.readFile('/sc13-replica-error',{encoding:'utf8'}));
    const l=FS.readFile(ack,{encoding:'utf8'}).trim().split('\n'),m=l.shift().split(' ').map(Number);
    assertFrame(m[0]===s,'frame sequence mismatch');
    assertFrame(m[3]===ready[2]&&m[4]===ready[3],'replica advanced simulation');
    const actual=l.map(v=>v.split(' ').map(Number));
    for(let i=0;i<profiles.length;i++)for(let j=0;j<10;j++)if(Math.abs(actual[i][j]-snapshot[i][j])>0.005)throw Error('replica mismatch '+JSON.stringify({actual:actual[i],expected:snapshot[i],field:j}));
    renderCount++;last={seq,x:m[1],y:m[2],ms:submitted-start,verifiedMs:performance.now()-start,timestamp};return last;
   }finally{pending=false;}
  }
  function assertFrame(condition,message){if(!condition)throw Error(message);}
  window.replicaRender=(pan=0)=>new Promise((resolve,reject)=>requestAnimationFrame(t=>{try{resolve(draw(pan,t))}catch(e){reject(e)}}));
  window.replicaLoad=(duration,fps)=>new Promise((resolve,reject)=>{
   let first,next,samples=[],rafCount=0;const interval=1000/fps;
   function step(t){
    try{
     if(first===undefined){first=t;next=t;}
     if(t-first>=duration){resolve({elapsed:t-first,samples,rafCount,state:window.replicaState()});return;}
     rafCount++;
     if(t+0.9>=next){
      // Continuous camera motion at identical wall-clock speed regardless of FPS.
      samples.push(draw(2*Math.sin((t-first)/1000*Math.PI),t));
      next+=interval;
      if(next<t-interval)next=t+interval;
     }
     requestAnimationFrame(step);
    }catch(e){reject(e);}
   }
   requestAnimationFrame(step);
  });
  window.connectReplica();
 },{token,index,profiles});
 await page.waitForFunction(n=>window.replicaState().units.length===n,participants,{timeout:30000});
 await page.evaluate(()=>window.replicaRender());
};
let base;
(async()=>{
 state=await readState();const startState=structuredClone(state);let stopped=false;
 const poller=setInterval(()=>tick().catch(e=>{console.error(e);stopped=true;}),20);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--mute-audio','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
 const fixture64=(await fs.readFile(fixture)).toString('base64'),pages=[],contexts=[],phases=[],commands=[];
 const hz=Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}).trim());
 assert.equal((await fs.readFile('/proc/'+enginePid+'/comm','utf8')).trim(),'ja2','must measure actual native engine PID');
 async function proc(pid){const data=(await fs.readFile('/proc/'+pid+'/stat','utf8')).split(') ')[1].split(' '), status=await fs.readFile('/proc/'+pid+'/status','utf8');return {ticks:Number(data[11])+Number(data[12]),rssKiB:Number(status.match(/VmRSS:\s+(\d+)/)[1])};}
 async function resources(){return {engine:await proc(enginePid),bridge:await proc(process.pid)};}
 const browserCdp=await browser.newBrowserCDPSession();
 async function chromeCpu(){const r=await browserCdp.send('SystemInfo.getProcessInfo');return Object.fromEntries(r.processInfo.map(p=>[p.id,{type:p.type,cpuTime:p.cpuTime}]));}
 function chromeDelta(before,after,elapsed){
  const perType={};
  for(const [id,p] of Object.entries(after)){const b=before[id];if(!b)continue;perType[p.type]=(perType[p.type]||0)+(p.cpuTime-b.cpuTime)*100000/elapsed;}
  return {cpuPctOneCore:Object.values(perType).reduce((a,b)=>a+b,0),perType};
 }
 async function openClients(n) {
  while(pages.length<n){
   const i=pages.length;
   const memory=await fs.readFile('/proc/meminfo','utf8');
   const freeKiB=Number(memory.match(/MemAvailable:\s+(\d+)/)[1]);
   assert(freeKiB>=4*1024*1024,'stop before stressing bench memory; only '+freeKiB+' KiB available');
   console.log('OPEN',i+1,'host available MiB',Math.round(freeKiB/1024));
   const context=await browser.newContext({viewport:{width:1280,height:900}});contexts.push(context);const p=await context.newPage();pages.push(p);
   p.on('pageerror',e=>console.error('page',i+1,e.message));
   p.on('console',m=>{if(m.type()==='error')console.error('browser',i+1,m.text().slice(0,300));});
   await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
   await boot(p,tokens[i],i+1,fixture64);console.log('READY',i+1,await p.evaluate(()=>window.replicaState().last));
  }
 }
 async function phase(n,target,duration=8000,live=false){
  assert.equal(pages.length,n);
  const start=performance.now(),send0=[...clients.values()].map(c=>c.sent),events0=[...clients.values()].map(c=>c.events),before=await resources(),chromeBefore=await chromeCpu(),rev=state.seq;
  const loading=Promise.all(pages.map(p=>p.evaluate(([d,f])=>window.replicaLoad(d,f),[duration,target]))).then(rows=>({rows}),error=>({error}));
  if(live){
   for(let i=0;i<n;i++){
    const profile=profiles[i];let moved=false;
    for(const delta of [1,-1,160,-160,161,-161,159,-159]){
     const u=state.units[i],grid=u[1]+delta;if(state.units.some(x=>x[1]===grid))continue;
     const r=await pages[i].evaluate(([profile,grid])=>window.replicaCommand('walk',profile,grid),[profile,grid]);commands.push(r);
     if(r.status==='invalid-destination')continue;assert.equal(r.status,'moved');moved=true;break;
    }assert(moved);
    for(const action of ['crouch','stand']){const r=await pages[i].evaluate(([action,profile])=>window.replicaCommand(action,profile),[action,profile]);commands.push(r);assert.equal(r.status,'applied');}
   }
  }
  const result=await loading;if(result.error)throw result.error;
  const rows=result.rows,elapsed=performance.now()-start,after=await resources(),chromeAfter=await chromeCpu();
  const perClient=rows.map((r,i)=>{
   const intervals=r.samples.slice(1).map((s,j)=>s.timestamp-r.samples[j].timestamp);
   return {client:i+1,frames:r.samples.length,fps:1000*r.samples.length/r.elapsed,rafCount:r.rafCount,distinctCameraPositions:new Set(r.samples.map(s=>s.x+','+s.y)).size,renderSubmitMs:stats(r.samples.map(s=>s.ms)),verifiedMs:stats(r.samples.map(s=>s.verifiedMs)),frameIntervalMs:stats(intervals),payloadBytes:[...clients.values()][i].sent-send0[i],events:[...clients.values()][i].events-events0[i]};
  });
  const payloadBytes=perClient.reduce((a,b)=>a+b.payloadBytes,0);
  assert(!stopped);
  if(!live){assert.equal(state.seq,rev,'camera-only phase must not change server revision');assert.equal(payloadBytes,0,'camera-only phase must not create traffic');}
  for(const p of pages){await p.waitForFunction(s=>window.replicaState().seq===s,state.seq);await p.evaluate(()=>window.replicaRender());assert.deepEqual((await p.evaluate(()=>window.replicaState())).units,state.units);matches++;}
  const report={n,target,live,elapsedMs:elapsed,revisionStart:rev,revisionEnd:state.seq,perClient,payloadBytes,aggregateKbps:payloadBytes*8/elapsed,chrome:chromeDelta(chromeBefore,chromeAfter,elapsed),resources:Object.fromEntries(Object.keys(before).map(k=>[k,{cpuPctOneCore:(after[k].ticks-before[k].ticks)/hz*100000/elapsed,rssKiB:after[k].rssKiB}]))};
  phases.push(report);
  console.log(JSON.stringify({n,target,live,fps:perClient.map(p=>p.fps),maxSubmitP95:Math.max(...perClient.map(p=>p.renderSubmitMs.p95)),maxFrameIntervalP95:Math.max(...perClient.map(p=>p.frameIntervalMs.p95)),aggregateKbps:report.aggregateKbps,chromeCpu:report.chrome.cpuPctOneCore,engineCpu:report.resources.engine.cpuPctOneCore}));
 }
 try{
  for(const n of [1,4,participants].filter((n,i,a)=>n<=participants&&a.indexOf(n)===i)){
   await openClients(n);
   for(const target of [15,30,60])await phase(n,target);
  }
  for(let i=0;i<participants;i++){const r=await pages[i].evaluate(profile=>window.replicaCommand('select',profile),profiles[i]);assert.equal(r.status,'selected');commands.push(r);}
  for(let i=0;i<participants;i++){const other=await pages[i].evaluate(target=>window.replicaCommand('crouch',target),profiles[(i+1)%participants]);assert.equal(other.status,'forbidden');commands.push(other);}
  await phase(participants,60,16000,true);
  for(let i=0;i<participants;i++){await pages[i].evaluate(()=>window.replicaRender());await pages[i].locator('#canvas').screenshot({path:file('fps-final-'+(i+1)+'.png')});}
  await fs.writeFile(file('fps-measurements.json'),JSON.stringify({startState,endState:state,phases,commands,matches,traffic,participants,scope:'local RAF render/submit timing; original WASM renderer; camera-only zero server traffic; live final phase explicitly non-combat; payload only'},null,2));
  console.log('PASS',matches,'final client state checks');
 }catch(e){await fs.writeFile(file("replica-partial.json"),JSON.stringify({error:String(e),state,commands,phases,traffic},null,2));throw e;}finally{clearInterval(poller);for(const c of clients.values())c.res?.end();await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exit(1);});
