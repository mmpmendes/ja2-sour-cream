// Isolated two-player proof: authenticated per-view stream, no campaign-save
// endpoint, local game assets, native engine and WASM presentation.
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {parseProjection,makeDelta,VERSION} from './m1a2-wire.mjs';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const [ipc,site,data,enginePidStr]=process.argv.slice(2);
const wait=ms=>new Promise(r=>setTimeout(r,ms)),file=n=>path.join(ipc,n);
const atomic=async(n,s)=>{await fs.writeFile(file(n+'.tmp'),s);await fs.rename(file(n+'.tmp'),file(n));};
const sessions=[1,2].map(view=>({view,profile:50+view,token:crypto.randomBytes(32).toString('hex'),last:0,ledger:new Map(),state:null,res:null,bytes:0,events:0,inflight:0,revoked:false}));
const records=[],transport=[];let cmdSeq=0,chain=Promise.resolve(),base,stopped=false,polling=false;
function authorize(req){const match=/^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization||'');return match?sessions.find(s=>!s.revoked&&crypto.timingSafeEqual(Buffer.from(match[1]),Buffer.from(s.token))):null;}
function send(s,msg){if(!s.res)return;const line=JSON.stringify(msg)+'\n';s.bytes+=Buffer.byteLength(line);s.events++;transport.push({view:s.view,kind:msg.kind,rev:msg.rev,bytes:Buffer.byteLength(line)});if(!s.res.write(line)){s.res.end();s.res=null;}}
async function poll(){
 if(polling)return;polling=true;
 try{for(const s of sessions){const next=parseProjection(await fs.readFile(file('v2-state-'+s.view),'utf8'),s.view);if(s.state&&next.rev<=s.state.rev)continue;const previous=s.state;s.state=next;if(s.res)send(s,previous?makeDelta(previous,next):next);}}finally{polling=false;}
}
const json=(res,status,data)=>{if(!res.headersSent)res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
async function body(req){let b='';for await(const chunk of req){b+=chunk;if(Buffer.byteLength(b)>1024)throw Error('body limit');}return JSON.parse(b);}
function valid(c){return c&&typeof c==='object'&&!Array.isArray(c)&&Object.keys(c).sort().join(',')==='actor,arg,id,op,rev,v'&&c.v===VERSION&&Number.isSafeInteger(c.id)&&c.id>=1&&Number.isInteger(c.actor)&&c.actor>=0&&c.actor<=199&&Number.isInteger(c.arg)&&c.arg>=0&&c.arg<=100000&&Number.isSafeInteger(c.rev)&&c.rev>=1&&['select','walk','crouch','stand','drop','pickup'].includes(c.op);}
async function engine(s,c){
 const id=++cmdSeq,start=performance.now();await atomic('command',id+' '+s.view+' '+c.actor+' '+c.op+' '+c.arg+'\n');
 for(let i=0;i<2000;i++){
  const t=(await fs.readFile(file('command-response'),'utf8').catch(()=> '')).trim().split('\n');
  if(Number(t[0].split(' ')[0])===id){return {status:t[0].split(' ')[1],engineId:id,ms:performance.now()-start};}
  await wait(5);
 }throw Error('engine timeout');
}
async function execute(s,c){
 // All requests, including concurrent sessions, are serialized before reaching
 // the native game. IDs are per session; a replay never reaches the engine.
 const signature=JSON.stringify([c.v,c.id,c.op,c.actor,c.arg,c.rev]);
 const found=s.ledger.get(c.id);
 if(found)return found.signature===signature?{http:found.http,data:{...found.data,replay:true}}:{http:409,data:{status:'id-conflict'}};
 if(s.revoked)return {http:401,data:{status:'unauthorized'}};
 if(c.id<=s.last)return {http:409,data:{status:'stale-id'}};
 s.last=c.id;
 let httpCode=200,data;
 if(c.actor!==s.profile){httpCode=403;data={status:'forbidden'};}
 else if(c.rev>s.state.rev){httpCode=409;data={status:'future-revision'};}
 else {data=await engine(s,c);}
 const ack={...data,id:c.id};s.ledger.set(c.id,{signature,http:httpCode,data:ack});while(s.ledger.size>64)s.ledger.delete(s.ledger.keys().next().value);
 records.push({view:s.view,command:{...c},http:httpCode,result:ack});return {http:httpCode,data:ack};
}
const assets=new Set(['index.html','ja2.js','ja2.wasm','ja2.data','launcher.mjs','i18n.mjs','import.mjs','sync.mjs','backup.mjs','devices.mjs','style.css']);
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.data':'application/octet-stream','.css':'text/css'};
const localDir=path.dirname(new URL(import.meta.url).pathname);
const server=http.createServer({maxHeaderSize:8192},async(req,res)=>{
 try{
  const u=new URL(req.url,'http://127.0.0.1');
  if(req.headers.origin&&req.headers.origin!==base)return json(res,403,{status:'origin'});
  if(u.pathname==='/v2/stream'||u.pathname==='/v2/command'){
   const s=authorize(req);if(!s)return json(res,401,{status:'unauthorized'});
   if(u.search)return json(res,400,{status:'unexpected-query'});
   if(u.pathname==='/v2/stream'&&req.method==='GET'){
    if(s.res)s.res.end();s.res=res;res.writeHead(200,{'Content-Type':'application/x-ndjson','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.on('close',()=>{if(s.res===res)s.res=null;});send(s,s.state);return;
   }
   if(u.pathname==='/v2/command'&&req.method==='POST'){
    if(req.headers['content-type']!=='application/json')return json(res,415,{status:'type'});
    let c;try{c=await body(req);}catch{return json(res,400,{status:'invalid-body'});}
    if(!valid(c))return json(res,400,{status:'invalid-command'});
    if(s.inflight>=4)return json(res,429,{status:'busy'});
    s.inflight++;
    const queued=chain.then(()=>execute(s,c));chain=queued.catch(()=>{});
    try{const r=await queued;return json(res,r.http,r.data);}finally{s.inflight--;}
   }
   return json(res,405,{status:'method'});
  }
  const name=u.pathname==='/'?'index.html':u.pathname.slice(1);
  // No generic static directory access, no fixture or save endpoint.
  if(req.method!=='GET'||(!assets.has(name)&&!['wire.mjs','browser.mjs'].includes(name)))return json(res,404,{status:'not-found'});
  const f=name==='wire.mjs'?path.join(localDir,'m1a2-wire.mjs'):name==='browser.mjs'?path.join(localDir,'m1a2-browser.mjs'):path.join(site,name);
  const bytes=await fs.readFile(f);
  res.writeHead(200,{'Content-Type':mime[path.extname(name)],'Content-Length':bytes.length,'X-Content-Type-Options':'nosniff'});res.end(bytes);
 }catch(e){console.error(e.message);json(res,500,{status:'failure'});}
});
await poll();
const poller=setInterval(()=>poll().catch(e=>{console.error('projection:',e.message);stopped=true;}),20);
await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--mute-audio','--disable-background-timer-throttling','--disable-renderer-backgrounding']});
const pages=[],contexts=[],checks=[];
async function check(name,fn){await fn();checks.push(name);console.log('PASS',name);}
const pageState=p=>p.evaluate(()=>window.coop.get());
async function stateUntil(p,predicate,arg,timeout=10000){await p.waitForFunction(predicate,arg,{timeout});return pageState(p);}
async function boot(i){
 const p=await browser.newPage({viewport:{width:1280,height:900}});pages.push(p);contexts.push(p.context());
 p.on('pageerror',e=>console.error('browser',i+1,e.message));
 p.on('console',m=>{if(m.type()==='error')console.error('browser',i+1,m.text().slice(0,200));});
 await p.context().route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await p.goto(base);
 await p.waitForFunction(()=>!!window.Module?.FS&&!document.querySelector('#game-directory').disabled,{},{timeout:60000});
 await p.locator('#game-directory').setInputFiles(data,{timeout:120000});
 await p.waitForFunction(()=>!document.querySelector('#play').disabled,{},{timeout:180000});
 await p.evaluate(()=>{const FS=Module.FS;FS.mkdirTree('/ja2-profile/SavedGames');if(FS.readdir('/ja2-profile/SavedGames').some(x=>x.endsWith('.sav')))throw Error('unexpected save');FS.writeFile('/sc13-v2-enable','1');});
 await p.locator('#play').click({timeout:30000});
 await p.waitForFunction(()=>Module.FS.analyzePath('/sc13-v2-ready').exists||Module.FS.analyzePath('/sc13-v2-error').exists,{},{timeout:120000});
 await p.evaluate(async({view,token})=>{if(Module.FS.analyzePath('/sc13-v2-error').exists)throw Error(Module.FS.readFile('/sc13-v2-error',{encoding:'utf8'}));const {install}=await import('/browser.mjs');install({view,token});},{view:i+1,token:sessions[i].token});
 try{await stateUntil(p,()=>window.coop?.get().lastDraw!==null||window.coop?.get().fail!==null);const check=await pageState(p);if(!check.lastDraw)throw Error(check.fail||'no first draw');}catch(e){const diagnostic=await p.evaluate(()=>{const FS=Module.FS;const read=n=>FS.analyzePath(n).exists?FS.readFile(n,{encoding:'utf8'}):null;return {coop:window.coop?.get(),err:read('/sc13-v2-error'),ack:read('/sc13-v2-ack'),frame:read('/sc13-v2-frame'),ready:read('/sc13-v2-ready')};});console.error('BOOT DIAGNOSTIC',JSON.stringify(diagnostic));await fs.writeFile(file('v2-boot-diagnostic-'+(i+1)+'.json'),JSON.stringify(diagnostic,null,2));await p.screenshot({path:file('v2-boot-fail-'+(i+1)+'.png')}).catch(()=>{});throw e;}
 return p;
}
async function click(p,id){const old=(await pageState(p)).lastAck?.body?.id||0;await p.locator('#'+id).click();await p.waitForFunction(n=>window.coop.get().lastAck?.body?.id>n,old);return (await pageState(p)).lastAck;}
try{
 await check('no token, fake token, saved campaign path and forged origin rejected',async()=>{
  for(const headers of [{},{Authorization:'Bearer '+'0'.repeat(64)}])assert.equal((await fetch(base+'/v2/stream',{headers})).status,401);
  assert.equal((await fetch(base+'/M0Fixture.sav')).status,404);
  assert.equal((await fetch(base+'/v2/command',{method:'POST',headers:{Authorization:'Bearer '+sessions[0].token,Origin:'https://example.invalid','Content-Type':'application/json'},body:'{}'})).status,403);
 });
 await check('two independent WASM clients boot from local assets without any save',async()=>{
  await boot(0);console.log('READY 1',await pages[0].locator('#coop-name').textContent());
  await boot(1);console.log('READY 2',await pages[1].locator('#coop-name').textContent());
  for(const p of pages){assert.equal(await p.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(x=>x.endsWith('.sav')).length),0);}
 });
 const [a,b]=pages;
 await check('own HUD/inventory and actual hidden entities filtered',async()=>{
  const aa=await pageState(a),bb=await pageState(b);assert.equal(aa.state.private.profile,51);assert.equal(bb.state.private.profile,52);
  assert.match(await a.locator('#coop-name').textContent(),/Alpha/);assert.match(await b.locator('#coop-name').textContent(),/Bravo/);
  const audit=(await fs.readFile(file('v2-audit'),'utf8')).trim().split('\n').map(l=>l.split(' ').map(Number));assert(audit.every(row=>row[1]+row[3]>0),'need actual hidden entities');
  for(const [i,p] of pages.entries()){const s=await pageState(p);assert.equal(s.lastDraw.actors,s.state.actors.length);assert.equal(s.lastDraw.ground,s.state.ground.length);assert.equal(s.state.private.profile,51+i);}
  assert(!aa.state.actors.some(x=>'inventory'in x));assert(!bb.state.actors.some(x=>'inventory'in x));
 });
 await check('local camera does not modify other view or native projection',async()=>{
  const other=await pageState(b),local=await pageState(a),before=sessions.map(s=>s.state.rev);await a.locator('#coop-pan').click();await a.waitForFunction(old=>{const s=window.coop.get();return s.camera===1&&s.lastDraw?.seq>old.seq&&(s.lastDraw.x!==old.x||s.lastDraw.y!==old.y);},local.lastDraw);
  assert.equal((await pageState(b)).camera,other.camera);assert.deepEqual(sessions.map(s=>s.state.rev),before);assert.deepEqual((await pageState(b)).state,other.state);
 });
 await check('server owns actor assignment and rejects forged body fields',async()=>{
  const cross=await a.evaluate(()=>window.coop.command('crouch',52));assert.equal(cross.http,403);assert.equal(cross.data.status,'forbidden');
  const r=await fetch(base+'/v2/command',{method:'POST',headers:{Authorization:'Bearer '+sessions[0].token,'Content-Type':'application/json'},body:JSON.stringify({v:1,id:100,op:'select',actor:51,arg:0,rev:1,view:2})});assert.equal(r.status,400);
  const x=await Promise.all([click(a,'coop-select'),click(b,'coop-select')]);assert(x.every(z=>z.data.status==='selected'));
 });
 await check('simultaneous independent movement commands converge to actual native state',async()=>{
  const choices=[15282,15122];await a.locator('#coop-grid').fill(String(choices[0]));await b.locator('#coop-grid').fill(String(choices[1]));
  const x=await Promise.all([click(a,'coop-walk'),click(b,'coop-walk')]);assert(x.every(z=>z.data.status==='moved'),JSON.stringify(x));
  for(const p of pages)await stateUntil(p,t=>{const s=window.coop.get();return s.state.actors.some(x=>x.owner===1&&x.grid===t[0])&&s.state.actors.some(x=>x.owner===2&&x.grid===t[1])&&s.lastDraw.rev===s.state.rev;},choices);
 });
 await check('actual owner inventory drop changes only permitted ground; pickup restores exact item',async()=>{
  const own=(await pageState(a)).state,other=(await pageState(b)).state.private;
  const item=own.private.inventory.find(x=>x.slot>=7&&x.count===1);assert(item,'no disposable single pocket item');
  const r=await click(a,'drop-'+item.slot);assert.equal(r.data.status,'dropped',JSON.stringify(r));
  const dropped=await stateUntil(a,slot=>{const s=window.coop.get();return !s.state.private.inventory.some(x=>x.slot===slot)&&s.state.ground.length>0&&s.lastDraw.rev===s.state.rev;},item.slot);
  const g=dropped.state.ground.find(x=>x.item===item.item&&x.count===1);assert(g,'native drop not projected');
  assert.deepEqual((await pageState(b)).state.private,other);assert(!(await pageState(b)).state.ground.some(x=>x.id===g.id),'private tile item leaked');
  assert.equal(dropped.lastDraw.ground,dropped.state.ground.length);
  const picked=await click(a,'pick-'+g.id);assert.equal(picked.data.status,'picked',JSON.stringify(picked));
  const restored=await stateUntil(a,({slot,id})=>{const s=window.coop.get();return s.state.private.inventory.some(x=>x.slot===slot)&&!s.state.ground.some(x=>x.id===id)&&s.lastDraw.rev===s.state.rev;},{slot:item.slot,id:g.id});
  assert.deepEqual(restored.state.private.inventory.find(x=>x.slot===item.slot),item);
 });
 await check('disconnect and reconnect full snapshot, no duplicate execution',async()=>{
  const initial=await pageState(a);await a.locator('#coop-disconnect').click();await stateUntil(a,()=>window.coop.get().streamClosed);
  const r=await click(b,'coop-crouch');assert.equal(r.data.status,'applied');
  await stateUntil(b,()=>window.coop.get().state.actors.find(x=>x.owner===2).height===3);
  assert.equal((await pageState(a)).state.rev,initial.state.rev);
  await a.locator('#coop-reconnect').click();const recovered=await stateUntil(a,n=>{const s=window.coop.get();return s.snapshots>n&&!s.streamClosed&&s.state.actors.find(x=>x.owner===2).height===3&&s.lastDraw.rev===s.state.rev;},initial.snapshots);
  assert(recovered.snapshots>initial.snapshots);
  const prevCount=records.length,prevSeq=cmdSeq;const replay=await b.evaluate(body=>window.coop.replay(body),r.body);assert.equal(replay.data.replay,true);assert.equal(replay.data.engineId,r.data.engineId);assert.equal(records.length,prevCount);assert.equal(cmdSeq,prevSeq);
  const conflict=await b.evaluate(body=>window.coop.replay({...body,op:'stand'}),r.body);assert.equal(conflict.http,409);
 });
 await check('deliberately omitted delta triggers automatic full resync',async()=>{
  const before=await pageState(a);await a.evaluate(()=>window.coop.skipDelta());
  const r=await click(b,'coop-stand');assert.equal(r.data.status,'applied');
  await stateUntil(b,()=>window.coop.get().state.actors.find(x=>x.owner===2).height===6);
  await stateUntil(a,n=>window.coop.get().skipped>n,before.skipped);
  const q=await click(b,'coop-crouch');assert.equal(q.data.status,'applied');
  const recovered=await stateUntil(a,n=>{const s=window.coop.get();return s.resyncs>n&&!s.streamClosed&&s.lastDraw.rev===s.state.rev&&s.state.actors.find(x=>x.owner===2).height===3;},before.resyncs);
  assert(recovered.snapshots>before.snapshots);
 });
 await check('actual lost HTTP acknowledgement retried with same id; native action executes once',async()=>{
  let serverAck=null,requestBody=null;const beforeCount=records.length,beforeCmd=cmdSeq;
  const url=base+'/v2/command';
  const intercept=async route=>{requestBody=route.request().postDataJSON();const response=await route.fetch();assert(response.ok());serverAck=await response.json();await route.abort('failed');};
  await b.route(url,intercept);
  try{await assert.rejects(b.evaluate(()=>window.coop.command('stand')));}finally{await b.unroute(url,intercept);}
  assert(serverAck&&serverAck.status==='applied');assert.equal(records.length,beforeCount+1);assert.equal(cmdSeq,beforeCmd+1);
  const local=await pageState(b);assert.deepEqual(local.pendingCommand,requestBody);
  await stateUntil(b,()=>window.coop.get().state.actors.find(x=>x.owner===2).height===6);
  await b.locator('#coop-retry').click();
  const recovered=await stateUntil(b,id=>window.coop.get().lastAck?.body?.id===id&&!window.coop.get().pendingCommand,requestBody.id);
  assert.equal(recovered.lastAck.data.replay,true);assert.equal(recovered.lastAck.data.engineId,serverAck.engineId);
  assert.equal(records.length,beforeCount+1);assert.equal(cmdSeq,beforeCmd+1);
 });
 await check('source projection equals local rendered state; revoked token cannot resume or act',async()=>{
  for(const [i,p] of pages.entries()){
   await poll();await stateUntil(p,rev=>window.coop.get().state.rev===rev&&window.coop.get().lastDraw.rev===rev,sessions[i].state.rev);
   assert.deepEqual((await pageState(p)).state,sessions[i].state);
   await p.screenshot({path:file('v2-client-'+(i+1)+'.png')});
  }
  sessions[1].revoked=true;sessions[1].res?.end();
  assert.equal((await fetch(base+'/v2/stream',{headers:{Authorization:'Bearer '+sessions[1].token}})).status,401);
  const denied=await fetch(base+'/v2/command',{method:'POST',headers:{Authorization:'Bearer '+sessions[1].token,'Content-Type':'application/json'},body:JSON.stringify({v:1,id:99,op:'select',actor:52,arg:0,rev:sessions[1].state.rev})});assert.equal(denied.status,401);
  assert(!stopped);
 });
 const final=await Promise.all(pages.map(pageState));await fs.writeFile(file('v2-results.json'),JSON.stringify({checks,records,transport,final,counts:sessions.map(s=>({view:s.view,bytes:s.bytes,events:s.events})),audit:await fs.readFile(file('v2-audit'),'utf8'),commands:cmdSeq},null,2));
 console.log('PASS ALL',checks.length,'browser checks');
}catch(e){
 await fs.writeFile(file('v2-partial.json'),JSON.stringify({checks,error:String(e),records,transport,states:sessions.map(s=>s.state)},null,2));throw e;
}finally{clearInterval(poller);for(const s of sessions)s.res?.end();await browser.close();await new Promise(r=>server.close(r));}
