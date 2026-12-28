// Experimental SC-13 per-view wire schema. Pure validation/projection logic
// shared by the test bridge and browsers; no authoritative save or game rules.
export const VERSION=1;
export const FIXTURE_PROFILES=[51,52,53,54,55,56,165,166,167,168];
function check(condition,message){if(!condition)throw Error(message);}
const integer=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const number=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
const hex=s=>typeof s==='string'&&(s==='-'||(/^(?:[0-9a-f]{2}){1,64}$/.test(s)));
const keys=(o,list)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===list.slice().sort().join(',');
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const unique=(arr,k)=>new Set(arr.map(x=>x[k])).size===arr.length;
const validSector=s=>Array.isArray(s)&&s.length===3&&s[0]===9&&s[1]===1&&s[2]===0;
const actorsKeys=['id','owner','team','body','grid','x','y','direction','animation','frame','height','level','held','face','name','head','pants','vest','skin'];
const actorValid=a=>keys(a,actorsKeys)&&integer(a.id,0,1200)&&integer(a.owner,0,FIXTURE_PROFILES.length)&&integer(a.team,0,4)&&integer(a.body,0,3)&&
 (a.owner>0?(a.id===FIXTURE_PROFILES[a.owner-1]&&a.team===0):(a.id>=1000&&a.team!==0&&a.face===0))&&integer(a.grid,0,25599)&&number(a.x,0,1599.999)&&number(a.y,0,1599.999)&&integer(a.direction,0,7)&&integer(a.animation,0,999)&&integer(a.frame,0,9999)&&integer(a.height,0,15)&&a.level===0&&integer(a.held,0,65535)&&integer(a.face,0,255)&&[a.name,a.head,a.pants,a.vest,a.skin].every(hex);
const invValid=o=>keys(o,['slot','item','count','condition'])&&integer(o.slot,0,18)&&integer(o.item,1,65535)&&integer(o.count,1,8)&&integer(o.condition,-128,127);
const groundValid=g=>keys(g,['id','grid','level','item','count'])&&integer(g.id,0,100000)&&integer(g.grid,0,25599)&&g.level===0&&integer(g.item,1,65535)&&integer(g.count,1,8);
const privateValid=(p,view)=>keys(p,['profile','life','ap','inventory'])&&p.profile===FIXTURE_PROFILES[view-1]&&integer(p.life,0,100)&&integer(p.ap,-128,127)&&Array.isArray(p.inventory)&&p.inventory.length<=19&&p.inventory.every(invValid)&&unique(p.inventory,'slot');
export function validateState(s,view){
 check(keys(s,['v','kind','view','rev','sector','actors','private','ground']),'invalid snapshot keys');
 check(s.v===VERSION&&s.kind==='snapshot'&&s.view===view&&integer(view,1,FIXTURE_PROFILES.length)&&integer(s.rev,1,Number.MAX_SAFE_INTEGER)&&validSector(s.sector),'invalid snapshot header');
 check(Array.isArray(s.actors)&&s.actors.length>=1&&s.actors.length<=40&&s.actors.every(actorValid)&&unique(s.actors,'id')&&s.actors.some(a=>a.owner===view),'invalid actor projection');
 check(privateValid(s.private,view),'invalid owner projection');
 const own=s.actors.find(a=>a.owner===view);
 check(Array.isArray(s.ground)&&s.ground.length<=64&&s.ground.every(g=>groundValid(g)&&g.grid===own.grid&&g.level===own.level)&&unique(s.ground,'id'),'invalid ground projection');
 return s;
}
export function parseProjection(raw,view){
 check(typeof raw==='string'&&raw.length<65536,'invalid IPC length');
 const lines=raw.trim().split('\n'),h=lines.shift().split(' ').map(Number);
 check(h.length===4,'invalid IPC header');
 const s={v:VERSION,kind:'snapshot',view,rev:h[0],sector:h.slice(1),actors:[],private:null,ground:[]};
 const inventory=[];
 for(const line of lines){
  const [kind,...fields]=line.split(' ');
  if(kind==='A'){
   check(fields.length===19,'invalid IPC actor');
   s.actors.push(Object.fromEntries(actorsKeys.map((k,i)=>[k,i<14?Number(fields[i]):fields[i]])));
  }else if(kind==='P'){
   check(fields.length===3&&!s.private,'invalid IPC private');
   const [profile,life,ap]=fields.map(Number);s.private={profile,life,ap,inventory};
  }else if(kind==='I'){
   check(fields.length===4,'invalid IPC inventory');const [slot,item,count,condition]=fields.map(Number);inventory.push({slot,item,count,condition});
  }else if(kind==='G'){
   check(fields.length===5,'invalid IPC ground');const [id,grid,level,item,count]=fields.map(Number);s.ground.push({id,grid,level,item,count});
  }else throw Error('unknown IPC record');
 }
 return validateState(s,view);
}
function changes(before,after){
 const old=new Map(before.map(a=>[a.id,a])),now=new Map(after.map(a=>[a.id,a]));
 return {upsert:after.filter(a=>!equal(old.get(a.id),a)),remove:before.filter(a=>!now.has(a.id)).map(a=>a.id)};
}
export function makeDelta(before,after){
 validateState(before,before.view);validateState(after,before.view);
 check(after.rev>before.rev&&equal(after.sector,before.sector),'revision or sector mismatch');
 return {v:VERSION,kind:'delta',view:before.view,base:before.rev,rev:after.rev,actors:changes(before.actors,after.actors),private:equal(before.private,after.private)?null:after.private,ground:changes(before.ground,after.ground)};
}
function merge(old,change,validator,max){
 check(keys(change,['upsert','remove'])&&Array.isArray(change.upsert)&&Array.isArray(change.remove)&&change.upsert.length<=max&&change.remove.length<=max&&change.upsert.every(validator)&&unique(change.upsert,'id')&&change.remove.every(x=>integer(x,0,100000))&&new Set(change.remove).size===change.remove.length,'invalid delta fields');
 const m=new Map(old.map(a=>[a.id,a]));
 for(const id of change.remove){check(m.has(id)&&!change.upsert.some(a=>a.id===id),'invalid removal');m.delete(id);}
 for(const a of change.upsert)m.set(a.id,a);
 return [...m.values()].sort((a,b)=>a.id-b.id);
}
export function applyMessage(current,msg,view){
 if(msg.kind==='snapshot'){
  validateState(msg,view);check(!current||msg.rev>=current.rev,'snapshot rollback');
  return structuredClone(msg);
 }
 check(current&&keys(msg,['v','kind','view','base','rev','actors','private','ground'])&&msg.v===VERSION&&msg.kind==='delta'&&msg.view===view,'invalid delta header');
 check(msg.base===current.rev&&integer(msg.rev,msg.base+1,Number.MAX_SAFE_INTEGER),'revision gap');
 const next={...current,rev:msg.rev,actors:merge(current.actors,msg.actors,actorValid,40),private:msg.private===null?current.private:msg.private,ground:merge(current.ground,msg.ground,groundValid,64)};
 return validateState(next,view);
}
export function encodeFrame(s,seq,x,y){
 validateState(s,s.view);
 const p=s.private;
 const h=[seq,x,y,p.profile,p.life,p.ap,s.actors.length,s.ground.length].join(' ');
 return h+'\n'+s.actors.map(a=>actorsKeys.map(k=>a[k]).join(' ')).join('\n')+'\n'+s.ground.map(g=>[g.id,g.grid,g.level,g.item,g.count].join(' ')).join('\n')+'\n';
}
export function decodeHex(s){check(hex(s),'invalid hex');if(s==='-')return '';return new TextDecoder().decode(Uint8Array.from(s.match(/../g),x=>parseInt(x,16)));}
