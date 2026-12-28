// Local experimental loopback test. Real game state; no production protocol.
const fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),{chromium}=require('playwright');
const dir=process.argv[2], wait=ms=>new Promise(r=>setTimeout(r,ms));
const file=n=>path.join(dir,n);
const atomic=async(n,s)=>{await fs.writeFile(file(n+'.tmp'),s);await fs.rename(file(n+'.tmp'),file(n));};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function state(lines){const [revision,...selected]=lines[0].split(' ').map(Number);return {revision,selected:selected.slice(0,2),globalSelection:selected[2],units:lines.slice(1,3).map(l=>{const [profile,present,grid,final,animation,height,ap,life]=l.split(' ').map(Number);return {profile,present,grid,final,animation,height,ap,life};})}}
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
 assert(current.units.every(u=>u.present===1));assert.notEqual(current.units[0].grid,current.units[1].grid);
 const initial=structuredClone(current), metrics=[],actions=[],paints=[]; assert.deepEqual(initial.selected,[200,200],'start from clean fixture'); assert.equal(initial.revision,0);
 const clients=new Map();const token=()=>crypto.randomBytes(24).toString('hex');
 function connect(i){const t=token(),u=current.units[i-1];clients.set(t,{i,x:(u.grid%160)*10+5+(i===1?-35:45),y:Math.floor(u.grid/160)*10+5+(i===1?-25:35),last:0,ack:new Map(),active:true});return t;}
 let ta=connect(1),tb=connect(2),chain=Promise.resolve();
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
 const html=`<!doctype html><meta charset=utf-8><title>Arulco Co-op M1a</title><style>body{background:#242820;color:#e9dfbc;font:16px sans-serif}img{max-width:96vw;border:2px solid #6f7250}button,input,select{padding:.5em}</style><h2>Arulco Co-op · M1a</h2><p>Real experimental engine · independent camera and control</p><label>Profile <select id="target"><option>51</option><option>52</option></select></label><button id="select">Select</button><button id="crouch">Crouch</button><button id="stand">Stand</button><input id="grid" type="number" placeholder="Grid"><button id="walk">Walk</button><button id="pan">Pan</button><button id="refresh">Refresh</button><p id="meta"></p><img id="frame"><script>
 const t=location.pathname.split('/').pop();let seq=0, busy=false;let objectUrl;window.last=null;window.lastAction=null;window.error=null;
 async function frame(pan=false){const r=await fetch('/view/'+t+'?pan='+(pan?1:0));if(!r.ok)throw Error('view '+r.status);const m=JSON.parse(r.headers.get('x-meta'));const b=await r.blob();const u=URL.createObjectURL(b);const im=document.querySelector('#frame');im.src=u;await im.decode();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=u;window.last=m;document.querySelector('#meta').textContent=JSON.stringify(m);}
 async function run(action){if(busy)return;busy=true;const start=performance.now();try{if(action==='pan'||action==='refresh'){await frame(action==='pan');window.lastAction={action,paintMs:performance.now()-start};return;}const target=+document.querySelector('#target').value,grid=+document.querySelector('#grid').value,id=++seq;const r=await fetch('/command/'+t+'?id='+id+'&target='+target+'&action='+action+'&grid='+grid,{method:'POST'});const ack=await r.json();await frame();window.lastAction={...ack,requestId:id,action,paintMs:performance.now()-start};}catch(e){window.error=String(e)}finally{busy=false;}}
 for(const a of ['select','crouch','stand','walk','pan','refresh'])document.querySelector('#'+a).onclick=()=>run(a);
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
   const v=await enqueue(async()=>{if(url.searchParams.get('pan')==='1'){c.x+=45;c.y+=55;}return view(c);});
   res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':v.buf.length,'Cache-Control':'no-store','X-Meta':JSON.stringify(v.m)});return res.end(v.buf);
  }
  res.writeHead(404);res.end();
 }catch(e){console.error(e);if(!res.headersSent)res.writeHead(500);res.end(String(e));}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--mute-audio']});
 try{
  const ca=await browser.newContext(),cb=await browser.newContext();const a=await ca.newPage(),b=await cb.newPage();
  const open=async(p,t)=>{await p.goto(base+'/session/'+t);await p.waitForFunction(()=>window.last||window.error);assert.equal(await p.evaluate(()=>window.error),null);};
  await Promise.all([open(a,ta),open(b,tb)]);const va=await a.evaluate(()=>window.last),vb=await b.evaluate(()=>window.last);assert.notEqual(va.hash,vb.hash);assert.equal(va.revision,vb.revision);
  async function click(p,action,target,grid=0){if(target)await p.selectOption('#target',String(target));await p.fill('#grid',String(grid));await p.evaluate(()=>window.lastAction=null);await p.click('#'+action);await p.waitForFunction(()=>window.lastAction||window.error);assert.equal(await p.evaluate(()=>window.error),null);const r=await p.evaluate(()=>window.lastAction);paints.push({action,client:p===a?1:2,paintMs:r.paintMs});return r;}
  const noSelection=await click(a,'walk',51,15282);assert.equal(noSelection.status,'forbidden');assert.deepEqual(noSelection.state,initial);
  const sa=await click(a,'select',51),sb=await click(b,'select',52);assert.equal(sa.status,'selected');assert.equal(sb.status,'selected');assert.deepEqual(sb.state.selected,[51,52]);
  for(const [p,target] of [[a,52],[b,51]]){for(const action of ['select','walk','crouch']){const before=structuredClone(current);const r=await click(p,action,target,initial.units[target===51?0:1].grid);assert.equal(r.status,'forbidden');assert.deepEqual(r.state,before);}}
  const beforePan=await b.evaluate(()=>window.last);await click(a,'pan',51);assert.deepEqual(await b.evaluate(()=>window.last),beforePan);assert.deepEqual(current.selected,[51,52]);
  // Use two known walkable adjacent squares from the validated fixture.
  for(const [p,i,target,dest] of [[a,0,51,15282],[b,1,52,15120],[a,0,51,15281],[b,1,52,15121]]){
   const before=structuredClone(current),r=await click(p,'walk',target,dest);
   assert.equal(r.status,'moved');assert.equal(r.state.units[i].grid,dest);assert.equal(r.state.units[1-i].grid,before.units[1-i].grid);
   assert.equal(r.state.revision,before.revision+1);assert.deepEqual(r.state.selected,[51,52]);
  }
  // An actual stance transition also goes via the engine's existing UI action.
  for(const [p,i,target] of [[a,0,51],[b,1,52]]){const before=structuredClone(current);const r=await click(p,'crouch',target);assert.equal(r.status,'applied');assert.equal(r.state.units[i].height,3);assert.equal(r.state.units[1-i].height,before.units[1-i].height);}
  const prior=structuredClone(current),last=await b.evaluate(()=>window.lastAction);
  const dup=await fetch(base+'/command/'+tb+'?id='+last.requestId+'&target=52&action=crouch&grid=0',{method:'POST'}).then(r=>r.json());assert.equal(dup.replay,true);assert.deepEqual(current,prior);
  // Same renderer and persistent encoder, same viewport; compare changed and unchanged frames.
  for(let i=0;i<8;i++){const c=clients.get(i%2?tb:ta);c.x+=i%2?5:-5;await enqueue(async()=>{await view(c,'PNG');await view(c,'JPEG');});}
  // Shape only Bravo's browser connection and ensure no coupling to Alpha.
  const cdp=await cb.newCDPSession(b);await cdp.send('Network.enable');await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:80,downloadThroughput:625000,uploadThroughput:625000});
  let slowDone=false;const slow=click(b,'refresh',52).then(r=>{slowDone=true;return r;});await wait(30);
  const fast=await click(a,'refresh',51);const fastBeforeSlow=!slowDone;const slowResult=await slow;assert(fastBeforeSlow,'fast viewer finished after shaped viewer');
  assert.equal((await a.evaluate(()=>window.last)).revision,(await b.evaluate(()=>window.last)).revision);
  // Simulate session revocation/reconnection. A stale token cannot replay an action.
  clients.get(tb).active=false;
  const stale=await fetch(base+'/command/'+tb+'?id=999&target=52&action=stand&grid=0',{method:'POST'});assert.equal(stale.status,403);
  const reconnectBefore=structuredClone(current);tb=connect(2);await open(b,tb);assert.equal((await b.evaluate(()=>window.last)).revision,reconnectBefore.revision);assert.deepEqual(current,reconnectBefore);
  assert.deepEqual(current.selected,[51,52]);assert.notEqual(current.units[0].grid,current.units[1].grid);
  const stat=(arr,key)=>{let x=arr.map(m=>m[key]).sort((a,b)=>a-b);return {p50:x[Math.floor(x.length/2)],p95:x[Math.ceil(x.length*.95)-1],min:x[0],max:x.at(-1),mean:x.reduce((a,b)=>a+b,0)/x.length}};
  const result={initial,final:current,actions,paintSamples:paints,frameMetrics:Object.fromEntries(['JPEG','PNG'].map(codec=>{const rows=metrics.filter(m=>m.codec===codec);return [codec,{count:rows.length,...Object.fromEntries(['engineMs','encodeMs','bridgeMs','bytes'].map(k=>[k,stat(rows,k)]))}]})),metrics,slowViewer:{latencyMs:80,downloadBytesPerSec:625000,fastPaintMs:fast.paintMs,slowPaintMs:slowResult.paintMs,fastBeforeSlow},duplicateAcknowledgedWithoutReexecution:true,staleTokenRejected:true,fullFrameReconnect:true};
  await fs.writeFile(file('m1a-metrics.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify({initial,result:result.final,commands:actions.length,frameMetrics:result.frameMetrics,slowViewer:result.slowViewer,paintSamples:paints},null,2));
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>encoder.kill());
