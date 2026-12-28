// Four-player renderer/ownership benchmark. Local loopback, actual engine, not production.
const fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),{chromium}=require('playwright');
const dir=process.argv[2],wait=ms=>new Promise(r=>setTimeout(r,ms));
const file=n=>path.join(dir,n);
const atomic=async(n,s)=>{await fs.writeFile(file(n+'.tmp'),s);await fs.rename(file(n+'.tmp'),file(n));};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function state(lines){const [revision,...selected]=lines[0].split(' ').map(Number);return {revision,selected:selected.slice(0,-1),globalSelection:selected.at(-1),units:lines.slice(1).map(l=>{const [profile,present,grid,final,animation,height,ap,life]=l.split(' ').map(Number);return {profile,present,grid,final,animation,height,ap,life};})}}
const encoder=spawn('python3',['-u','-c',`import sys,struct,io
from PIL import Image
for line in sys.stdin:
    codec,path=line.rstrip('\\n').split(' ',1)
    with Image.open(path) as im:
        out=io.BytesIO()
        if codec=='JPEG': im.convert('RGB').save(out,format='JPEG',quality=85)
        else: im.save(out,format='PNG')
    b=out.getvalue();sys.stdout.buffer.write(struct.pack('>I',len(b))+b);sys.stdout.buffer.flush()
`],{stdio:['pipe','pipe','inherit']});
const iterator=encoder.stdout[Symbol.asyncIterator]();let buffered=Buffer.alloc(0);
async function bytes(n){while(buffered.length<n){const {value,done}=await iterator.next();if(done)throw Error('encoder stopped');buffered=Buffer.concat([buffered,value]);}const v=buffered.subarray(0,n);buffered=buffered.subarray(n);return v;}
async function encode(codec){encoder.stdin.write(codec+' '+file('view.bmp')+'\n');return bytes((await bytes(4)).readUInt32BE(0))}
(async()=>{
 const initialText=(await fs.readFile(file('control-state'),'utf8')).trim().split('\n');
 let current=state(initialText);
 let commandSeq=0,renderSeq=Number((await fs.readFile(file('response'),'utf8').catch(()=> '0')).split(' ')[0]);
 const prev=await fs.readFile(file('command-response'),'utf8').catch(()=>null);
 if(prev){const l=prev.trim().split('\n');commandSeq=Number(l[0].split(' ')[0]);current=state(l.slice(1));}
 assert(current.units.every(u=>u.present===1));assert.equal(new Set(current.units.map(u=>u.grid)).size,4);
 const initial=structuredClone(current), metrics=[],actions=[],paints=[]; assert.deepEqual(initial.selected,[200,200,200,200],'start from clean four-IMP fixture'); assert.equal(initial.revision,0);
 const clients=new Map();const token=()=>crypto.randomBytes(24).toString('hex');
 function connect(i){const t=token(),u=current.units[i-1];const x=(u.grid%160)*10+5+[-60,60,-95,95][i-1],y=Math.floor(u.grid/160)*10+5+[-40,40,65,-65][i-1];clients.set(t,{i,x,y,baseX:x,baseY:y,pan:0,last:0,ack:new Map(),active:true});return t;}
 const tokens=[1,2,3,4].map(connect);let chain=Promise.resolve();
 function enqueue(fn){const t=chain.then(fn);chain=t.catch(()=>{});return t;}
 async function response(name,id){for(let j=0;j<1800;j++){const v=(await fs.readFile(file(name),'utf8').catch(()=> '')).trim().split('\n');if(Number(v[0].split(' ')[0])===id)return v;await wait(5);}throw Error('timeout '+name+' '+id);}
 async function command(c,requestId,target,action,grid){
  if(!c.active)return {status:'disconnected'};
  if(c.ack.has(requestId))return {...c.ack.get(requestId),replay:true};
  if(requestId<=c.last)return {status:'stale'};
  c.last=requestId;
  const previous=structuredClone(current),id=++commandSeq,t=performance.now();
  await atomic('command',id+' '+c.i+' '+target+' '+action+' '+grid+'\n');
  const r=await response('command-response',id);current=state(r.slice(1));const status=r[0].split(' ')[1];
  if(status==='forbidden'||status==='invalid-destination'||status==='stale')assert.deepEqual(current,previous);
  const a={status,id,state:structuredClone(current),engineCommandMs:performance.now()-t};
  actions.push({client:c.i,target,action,grid,...a});
  c.ack.set(requestId,a);return a;
 }
 async function view(c,codec='JPEG'){
  const t=performance.now(),id=++renderSeq;
  await atomic('request',id+' '+c.x+' '+c.y+' '+c.i+'\n');
  const lines=await response('response',id);assert.equal(lines[1],lines[2],'render must not change observed world state');
  const [returned,x,y,micro]=lines[0].split(' ').map(Number);assert.equal(returned,id);
  const encStart=performance.now(),buf=await encode(codec);
  const m={codec,client:c.i,x,y,engineMs:micro/1000,encodeMs:performance.now()-encStart,bridgeMs:performance.now()-t,bytes:buf.length,hash:hash(buf),revision:current.revision,selected:current.selected[c.i-1]};
  metrics.push(m);return {m,buf};
 }
 const html=`<!doctype html><meta charset=utf-8><title>Arulco Co-op M1a</title><style>body{background:#242820;color:#e9dfbc;font:16px sans-serif}img{max-width:96vw;border:2px solid #6f7250}button,input,select{padding:.5em}</style><h2>Arulco Co-op · M1a</h2><p>Real experimental engine · independent camera and control</p><label>Profile <select id="target"><option>51</option><option>52</option><option>53</option><option>54</option></select></label><button id="select">Select</button><button id="crouch">Crouch</button><button id="stand">Stand</button><input id="grid" type="number" placeholder="Grid"><button id="walk">Walk</button><button id="pan">Pan</button><button id="refresh">Refresh</button><p id="meta"></p><img id="frame"><script>
 const t=location.pathname.split('/').pop();let seq=0, busy=false;let objectUrl;window.last=null;window.lastAction=null;window.error=null;
 async function frame(pan=false){const r=await fetch('/view/'+t+'?pan='+(pan?1:0));if(!r.ok)throw Error('view '+r.status);const m=JSON.parse(r.headers.get('x-meta'));const b=await r.blob();const u=URL.createObjectURL(b);const im=document.querySelector('#frame');im.src=u;await im.decode();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=u;window.last=m;document.querySelector('#meta').textContent=JSON.stringify(m);}
 async function run(action){if(busy)return;busy=true;const start=performance.now();try{if(action==='pan'||action==='refresh'){await frame(action==='pan');window.lastAction={action,paintMs:performance.now()-start};return;}const target=+document.querySelector('#target').value,grid=+document.querySelector('#grid').value,id=++seq;const r=await fetch('/command/'+t+'?id='+id+'&target='+target+'&action='+action+'&grid='+grid,{method:'POST'});const ack=await r.json();await frame();window.lastAction={...ack,requestId:id,action,paintMs:performance.now()-start};}catch(e){window.error=String(e)}finally{busy=false;}}
 for(const a of ['select','crouch','stand','walk','pan','refresh'])document.querySelector('#'+a).onclick=()=>run(a);
 window.runLoad=async(duration,fps)=>{const start=performance.now(),samples=[];let next=start;
 while(performance.now()-start<duration){const t=performance.now();await frame(true);samples.push({latencyMs:performance.now()-t,bytes:window.last.bytes,hash:window.last.hash,revision:window.last.revision});next+=1000/fps;const lag=next-performance.now();if(lag>0)await new Promise(r=>setTimeout(r,lag));else next=performance.now();}return {elapsedMs:performance.now()-start,samples};};
 frame().catch(e=>window.error=String(e));
 </script>`;
 const server=http.createServer(async(req,res)=>{try{
  const url=new URL(req.url,'http://127.0.0.1'),t=url.pathname.split('/').pop(),c=clients.get(t);
  if(!c||!c.active){res.writeHead(403);return res.end();}
  if(url.pathname.startsWith('/session/')&&req.method==='GET'){res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});return res.end(html);}
  if(url.pathname.startsWith('/command/')&&req.method==='POST'){
   const id=Number(url.searchParams.get('id')),target=Number(url.searchParams.get('target')),action=url.searchParams.get('action'),grid=Number(url.searchParams.get('grid'));
   if(!Number.isSafeInteger(id)||id<1||!Number.isInteger(target)||!Number.isInteger(grid)||!['select','crouch','stand','walk'].includes(action)){res.writeHead(400);return res.end();}
   const a=await enqueue(()=>command(c,id,target,action,grid));res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify(a));
  }
  if(url.pathname.startsWith('/view/')&&req.method==='GET'){
   if(c.viewing){res.writeHead(409);return res.end();}c.viewing=true;const done=()=>{c.viewing=false;};res.once('finish',done);res.once('close',done);
   const v=await enqueue(async()=>{if(url.searchParams.get('pan')==='1'){c.pan=(c.pan+1)%5;c.x=c.baseX+(c.pan-2)*18;c.y=c.baseY+(c.pan-2)*15;}return view(c);});
   res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':v.buf.length,'Cache-Control':'no-store','X-Meta':JSON.stringify(v.m)});return res.end(v.buf);
  }
  res.writeHead(404);res.end();
 }catch(e){console.error(e);if(!res.headersSent)res.writeHead(500);res.end(String(e));}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;

 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--mute-audio','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
 const {execFileSync}=require('node:child_process'),hz=Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}).trim());
 const enginePid=Number(process.argv[3]);
 async function proc(pid){const data=(await fs.readFile('/proc/'+pid+'/stat','utf8')).split(') ')[1].split(' '), status=await fs.readFile('/proc/'+pid+'/status','utf8');return {ticks:Number(data[11])+Number(data[12]),rssKiB:Number(status.match(/VmRSS:\s+(\d+)/)[1])}}
 async function resources(){return {engine:await proc(enginePid),encoder:await proc(encoder.pid),bridge:await proc(process.pid)}}
 function stats(rows,key){const x=rows.map(r=>r[key]).sort((a,b)=>a-b);return {count:x.length,p50:x[Math.floor(x.length/2)],p95:x[Math.ceil(x.length*.95)-1],min:x[0],max:x.at(-1),mean:x.reduce((a,b)=>a+b,0)/x.length}}
 try{
  const contexts=await Promise.all(tokens.map(()=>browser.newContext())),pages=await Promise.all(contexts.map(c=>c.newPage()));
  async function open(p,t){await p.goto(base+'/session/'+t);await p.waitForFunction(()=>window.last||window.error);assert.equal(await p.evaluate(()=>window.error),null);}
  await Promise.all(pages.map((p,i)=>open(p,tokens[i])));
  assert.equal(new Set(await Promise.all(pages.map(p=>p.evaluate(()=>window.last.hash)))).size,4);
  async function click(i,action,target,grid=0){const p=pages[i];await p.selectOption('#target',String(target));await p.fill('#grid',String(grid));await p.evaluate(()=>window.lastAction=null);await p.click('#'+action);await p.waitForFunction(()=>window.lastAction||window.error);assert.equal(await p.evaluate(()=>window.error),null);const r=await p.evaluate(()=>window.lastAction);paints.push({action,client:i+1,paintMs:r.paintMs});return r;}
  for(let i=0;i<4;i++){const r=await click(i,'select',51+i);assert.equal(r.status,'selected');}
  assert.deepEqual(current.selected,[51,52,53,54]);
  for(let i=0;i<4;i++){const other=(i+1)%4;for(const action of ['select','walk','crouch']){const before=structuredClone(current),r=await click(i,action,51+other,before.units[other].grid);assert.equal(r.status,'forbidden');assert.deepEqual(r.state,before);}}
  const sameView=await pages[1].evaluate(()=>window.last);await click(0,'pan',51,0);assert.deepEqual(await pages[1].evaluate(()=>window.last),sameView);
  // Four actual moves, using existing engine-validated adjacent destinations.
  for(let i=0;i<4;i++){const before=structuredClone(current),grid=before.units[i].grid;let moved=false;for(const delta of [1,-1,160,-160,161,-161,159,-159]){if(before.units.some(u=>u.grid===grid+delta))continue;const r=await click(i,'walk',51+i,grid+delta);if(r.status==='invalid-destination'){assert.deepEqual(r.state,before);continue;}assert.equal(r.status,'moved');assert.equal(r.state.units[i].grid,grid+delta);assert.equal(r.state.revision,before.revision+1);for(let j=0;j<4;j++)if(j!==i)assert.equal(r.state.units[j].grid,before.units[j].grid);moved=true;break;}assert(moved,'no legal adjacent tile in fixture');}
  // Real engine crouch test per player; control state independently tracked.
  for(let i=0;i<4;i++){const before=structuredClone(current),r=await click(i,'crouch',51+i);assert.equal(r.status,'applied');assert.equal(r.state.units[i].height,3);for(let j=0;j<4;j++)if(j!==i)assert.equal(r.state.units[j].height,before.units[j].height);}
  assert.deepEqual(current.selected,[51,52,53,54]);
  const phases=[];
  async function phase(name,n,duration=12000,fps=15){
   const startIndex=metrics.length,initialResources=await resources(),t=performance.now(),revision=current.revision;
   const rows=await Promise.all(pages.slice(0,n).map(p=>p.evaluate(([d,f])=>window.runLoad(d,f),[duration,fps])));
   const elapsedMs=performance.now()-t,endResources=await resources(),frames=metrics.slice(startIndex);
   assert(rows.every(r=>r.samples.length>0&&r.samples.every(s=>s.revision===revision)));
   const perClient=rows.map((r,i)=>({client:i+1,frames:r.samples.length,fps:r.samples.length*1000/r.elapsedMs,bytes:r.samples.reduce((a,b)=>a+b.bytes,0),mbps:r.samples.reduce((a,b)=>a+b.bytes,0)*8/1000/r.elapsedMs,paintMs:stats(r.samples,'latencyMs'),uniqueHashes:new Set(r.samples.map(s=>s.hash)).size}));
   const res={};for(const k of Object.keys(initialResources))res[k]={cpuPctOneCore:(endResources[k].ticks-initialResources[k].ticks)/hz*100000/elapsedMs,rssBeforeKiB:initialResources[k].rssKiB,rssAfterKiB:endResources[k].rssKiB};
   const result={name,clients:n,targetFpsPerClient:fps,elapsedMs,frameCount:frames.length,aggregateFps:frames.length*1000/elapsedMs,aggregateMbps:frames.reduce((a,b)=>a+b.bytes,0)*8/1000/elapsedMs,perClient,engineMs:stats(frames,'engineMs'),bridgeMs:stats(frames,'bridgeMs'),encodeMs:stats(frames,'encodeMs'),bytes:stats(frames,'bytes'),resources:res};
   phases.push(result);console.log(JSON.stringify(result,null,2));return result;
  }
  await phase('two-baseline',2);
  await phase('four-unshaped',4);
  const cdp=await contexts[3].newCDPSession(pages[3]);await cdp.send('Network.enable');await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:80,downloadThroughput:625000,uploadThroughput:625000});
  await phase('four-last-shaped',4);
  await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await phase('two-repeat',2);
  const final={initial,finalState:current,actions,paintSamples:paints,phases,allFourOwnMoves:true,allCrossOwnershipRejected:true,independentCameras:true};
  await fs.writeFile(file('scale4-measurements.json'),JSON.stringify(final,null,2));console.log('PASS: four full ownership tests and 4 load phases');
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>encoder.kill());
