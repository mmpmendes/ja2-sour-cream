// M0 loopback-only browser experiment. Uses real renderer frames from one
// explicitly paused QA engine; not gameplay, no network commands to the engine.
const fs=require('node:fs/promises'), path=require('node:path'), http=require('node:http'), crypto=require('node:crypto'), assert=require('node:assert/strict');
const { chromium }=require('playwright');
const { execFile }=require('node:child_process'), {promisify}=require('node:util');
const exec=promisify(execFile);
const dir=process.argv[2]; const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const [coords, initialState]=(await fs.readFile(path.join(dir,'ready'),'utf8')).trim().split('\n'); let state=initialState, stepped=false;
 const [cx,cy]=coords.split(' ').map(Number);
 let seq=Number((await fs.readFile(path.join(dir,'response'),'utf8').catch(()=> '0')).split(' ')[0]);
 let chain=Promise.resolve(); const metrics=[]; let total=0;
 function queue(x,y){const task=chain.then(async()=>{
  const id=++seq,t=performance.now();
  await fs.writeFile(path.join(dir,'request.tmp'),`${id} ${x} ${y}\n`); await fs.rename(path.join(dir,'request.tmp'),path.join(dir,'request'));
  let lines;for(let i=0;i<200;i++){const raw=await fs.readFile(path.join(dir,'response'),'utf8').catch(()=> '');lines=raw.trim().split('\n');if(Number(lines[0].split(' ')[0])===id)break;await wait(5);}
  const [returned,rx,ry,micros,restoredX,restoredY]=lines[0].split(' ').map(Number);
  assert.equal(returned,id);if(stepped){assert.equal(Number(lines[1].split(':')[0]),Number(state.split(':')[0])+1);state=lines[1];stepped=false;}assert.equal(lines[1],state);assert.equal(lines[2],state);assert.equal(restoredX,cx);assert.equal(restoredY,cy);
  const imgPath=path.join(dir,'view.bmp');
  const {stdout:buf}=await exec('python3',['-c','from PIL import Image; import sys; Image.open(sys.argv[1]).save(sys.stdout.buffer,format="PNG")',imgPath],{encoding:'buffer',maxBuffer:2**21});
  total+=buf.length; metrics.push({engineMs:micros/1000,bridgeMs:performance.now()-t,bytes:buf.length});
  return {x:rx,y:ry,hash:crypto.createHash('sha256').update(buf).digest('hex'),frame:buf.toString('base64'),revision:state.split(':')[0]};
 });chain=task.catch(()=>{});return task;}
 const clients=new Map();const tokenA=crypto.randomBytes(16).toString('hex'),tokenB=crypto.randomBytes(16).toString('hex');
 clients.set(tokenA,{label:'Alpha',x:cx,y:cy,selected:'Alpha'});clients.set(tokenB,{label:'Bravo',x:cx+180,y:cy+180,selected:'Bravo'});
 const html=`<!doctype html><meta charset=utf-8><title>Arulco Co-op M0</title><style>body{background:#242820;color:#e9dfbc;font:16px sans-serif}img{max-width:96vw;border:2px solid #6f7250}button{padding:.5em}</style><h2>Arulco Co-op · M0 · <span id=who></span></h2><p>Real paused renderer; independent camera, not gameplay</p><button id=pan>Pan camera</button><button id=select>Change local selection</button><p id=meta></p><img id=frame><script>const token=location.pathname.split('/').pop();let selected=0;async function view(pan=false){let r=await fetch('/view/'+token+'?pan='+(pan?1:0));if(!r.ok)throw Error('view '+r.status);const v=await r.json();document.querySelector('#who').textContent=v.label;document.querySelector('#meta').textContent=JSON.stringify({x:v.x,y:v.y,hash:v.hash,revision:v.revision,selected});document.querySelector('#frame').src='data:image/png;base64,'+v.frame;await document.querySelector('#frame').decode();window.last=v;}document.querySelector('#pan').onclick=()=>view(true);document.querySelector('#select').onclick=()=>{selected++;window.selection=selected};view();</script>`;
 const server=http.createServer(async(req,res)=>{try {const url=new URL(req.url,'http://127.0.0.1'); const token=url.pathname.split('/').pop(),c=clients.get(token);if(!c){res.writeHead(403);return res.end();}if(url.pathname.startsWith('/session/')){res.writeHead(200,{'Content-Type':'text/html'});return res.end(html);}if(url.pathname.startsWith('/view/')&&req.method==='GET'){if(url.searchParams.get('pan')==='1'){c.x+=70;c.y+=55;}const v=await queue(c.x,c.y);res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify({...v,label:c.label}));}res.writeHead(404);res.end();}catch(e){res.writeHead(500);res.end(String(e));}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--mute-audio']});
 try{
 const a=await browser.newContext(),b=await browser.newContext();const pa=await a.newPage(),pb=await b.newPage();
 await Promise.all([pa.goto(base+'/session/'+tokenA),pb.goto(base+'/session/'+tokenB)]);
 await Promise.all([pa.waitForFunction(()=>window.last),pb.waitForFunction(()=>window.last)]);
 const get=p=>p.evaluate(()=>{let {frame,...v}=window.last;return v});
 const va=await get(pa), vb=await get(pb);assert.notEqual(va.hash,vb.hash);assert.equal(va.revision,vb.revision);
 await pa.click('#pan');await pa.waitForFunction(prev=>window.last.hash!==prev,va.hash);const a2=await get(pa);const b2=await get(pb);assert.deepEqual(b2,vb);assert.equal(a2.revision,vb.revision);assert.notEqual(a2.hash,va.hash);
 await pa.click('#select');assert.equal(await pa.evaluate(()=>window.selection),1);assert.equal(await pb.evaluate(()=>window.selection),undefined);
 for(let i=0;i<30;i++){const [x,y]=await Promise.all([queue(cx+(i%3)*45,cy+(i%3)*60),queue(cx+180-(i%3)*30,cy+180-(i%3)*40)]);assert.equal(x.revision,y.revision);assert.notEqual(x.hash,y.hash);}
 // Only the authoritative engine is allowed to step. Rendering a second
 // view must not increment the game cycle again.
 await fs.writeFile(path.join(dir,'step'),'1');stepped=true;
 const [nextA,nextB]=await Promise.all([queue(cx,cy),queue(cx+180,cy+180)]);
 assert.equal(Number(nextA.revision),Number(va.revision)+1);assert.equal(nextA.revision,nextB.revision);
 const stats=key=>{let v=metrics.map(m=>m[key]).sort((a,b)=>a-b);return {median:v[Math.floor(v.length/2)],p95:v[Math.ceil(v.length*.95)-1],min:v[0],max:v.at(-1)}};
 const result={oneEngineOneState:true,revisionAfterSingleStep:nextA.revision,independentCamera:true,independentLocalSelection:true,renderRequests:metrics.length,initial:[va,vb],afterPan:[a2,b2],engineMs:stats('engineMs'),bridgeMs:stats('bridgeMs'),pngBytes:stats('bytes'),averagePngBytes:Math.round(total/metrics.length)};
 console.log(JSON.stringify(result,null,2));await fs.writeFile(path.join(dir,'metrics.json'),JSON.stringify(result,null,2));
 await a.close();await b.close();
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exit(1)});
