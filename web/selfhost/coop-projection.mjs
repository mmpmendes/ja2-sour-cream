// Presentation-only contract. Profile identity comes from the authenticated
// session, never a hard-coded QA profile list or an authoritative save.
export const VERSION=1;
const check=(ok,message)=>{if(!ok)throw Error(message);};
const int=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const number=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
const keys=(o,list)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===list.slice().sort().join(',');
const hex=s=>typeof s==='string'&&(s==='-'||/^(?:[0-9a-f]{2}){1,64}$/.test(s));
const unique=(arr,k)=>new Set(arr.map(x=>x[k])).size===arr.length;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const AK=['id','owner','team','body','grid','x','y','direction','animation','frame','height','level','held','face','name','head','pants','vest','skin'];
const rebelNames=new Set(["466174696d61","4d696775656c","4361726c6f73","44696d69747269","497261","5061636f73","446576696e","48616d6f7573","536c6179","44796e616d6f","5368616e6b","49676779","56696e6365","436f6e726164","4d6164646f67"]);
const actorValid=(a,namedNpc=false,roof=false)=>keys(a,AK)&&int(a.id,0,1200)&&int(a.owner,0,2)&&int(a.team,0,4)&&(int(a.body,0,3)||a.owner===0&&a.team===4&&int(a.body,11,17))&&
 (a.owner>0?(a.id<200&&a.team===0):(a.id>=1000&&a.team!==0&&a.face===0&&(a.name==='436f6e74616374'||namedNpc===true&&a.team===4&&rebelNames.has(a.name))))&&int(a.grid,0,25599)&&number(a.x,0,1599.999)&&number(a.y,0,1599.999)&&int(a.direction,0,7)&&int(a.animation,0,999)&&int(a.frame,0,9999)&&int(a.height,0,15)&&(a.level===0||roof===true&&a.level===1&&int(a.body,0,3))&&int(a.held,0,65535)&&int(a.face,0,255)&&[a.name,a.head,a.pants,a.vest,a.skin].every(hex);
const invValid=o=>keys(o,['slot','item','count','condition'])&&int(o.slot,0,18)&&int(o.item,1,65535)&&int(o.count,1,8)&&int(o.condition,-128,127);
const doorValid=d=>keys(d,['id','open'])&&int(d.id,0,25599)&&typeof d.open==='boolean';
const roomsValid=r=>Array.isArray(r)&&r.length<=249&&r.every(x=>int(x,1,249))&&new Set(r).size===r.length;
const groundValid=g=>keys(g,['id','grid','level','item','count'])&&int(g.id,0,100000)&&int(g.grid,0,25599)&&g.level===0&&int(g.item,1,65535)&&int(g.count,1,8);
const containerItemValid=o=>keys(o,['id','grid','item','count'])&&int(o.id,0,100000)&&int(o.grid,0,25599)&&int(o.item,1,65535)&&o.count===1;
const conditionKeys=['bleeding','breath','collapsed','aidCost','aidKit','available','servicing','gameRounds','reloadPocket','reloadCost'];
const conditionValid=c=>c&&typeof c==='object'&&(keys(c,[...conditionKeys,...('pausedMove' in c?['pausedMove']:[]),...('stealth' in c?['stealth']:[]),...('roofGrid' in c?['roofGrid']:[]),...('roofCost' in c?['roofCost']:[])])&&(!('pausedMove' in c)||typeof c.pausedMove==='boolean'&&(!c.pausedMove||!c.available&&!c.collapsed&&!c.servicing))&&(!('stealth' in c)||typeof c.stealth==='boolean'))&&int(c.bleeding,0,100)&&int(c.breath,0,100)&&typeof c.collapsed==='boolean'&&int(c.aidCost,1,127)&&typeof c.aidKit==='boolean'&&typeof c.available==='boolean'&&typeof c.servicing==='boolean'&&int(c.gameRounds,-1,255)&&int(c.reloadPocket,-1,18)&&int(c.reloadCost,0,127)&&(('roofGrid' in c)===('roofCost' in c))&&(!('roofGrid' in c)||int(c.roofGrid,-1,25599)&&int(c.roofCost,0,127)&&(c.roofGrid===-1?c.roofCost===0:c.roofCost>0&&c.available&&!c.collapsed&&!c.servicing));
const noiseHex=s=>typeof s==='string'&&/^(?:[0-9a-f]{2}){1,256}$/.test(s);
const privateValid=(p,profile,condition=false)=>p&&keys(p,['profile','life','ap','inventory',...(condition&&'condition' in p?['condition']:[]),...(condition&&'noise' in p?['noise']:[])])&&(!('condition' in p)||condition&&conditionValid(p.condition))&&(!('noise' in p)||condition&&noiseHex(p.noise))&&p.profile===profile&&int(p.life,0,100)&&int(p.ap,-128,127)&&Array.isArray(p.inventory)&&p.inventory.length<=19&&p.inventory.every(invValid)&&unique(p.inventory,'slot');
function validateMulti(s,profile,view){
 check(keys(s,['v','kind','view','rev','sector','actors','privates','ground',...('doors' in s?['doors']:[]),...('containers' in s?['containers']:[]),...('containerItems' in s?['containerItems']:[]),...('rooms' in s?['rooms']:[]),...('remoteGround' in s?['remoteGround']:[])]),'invalid multi snapshot keys');
 check(s.v===2&&s.kind==='snapshot'&&s.view===view&&int(view,1,2)&&int(profile,0,199)&&int(s.rev,1,Number.MAX_SAFE_INTEGER)&&Array.isArray(s.sector)&&s.sector.length===3&&int(s.sector[0],1,16)&&int(s.sector[1],1,16)&&int(s.sector[2],0,3),'invalid multi snapshot header');
 check(Array.isArray(s.actors)&&s.actors.length>=1&&s.actors.length<=40&&s.actors.every(a=>actorValid(a,true,true))&&unique(s.actors,'id'),'invalid multi actors');
 const own=s.actors.filter(a=>a.owner===view);
 check(own.length>=1&&own.length<=18&&Array.isArray(s.privates)&&s.privates.length===own.length&&unique(s.privates,'profile')&&
   s.privates.every(p=>privateValid(p,p.profile,true)&&own.some(a=>a.id===p.profile)),'invalid multi owner projection');
 const roof=s.privates.every(p=>p.condition&&'roofGrid' in p.condition&&'roofCost' in p.condition);
 check(s.actors.every(a=>a.level===0||roof&&s.sector[2]===0),'unnegotiated roof projection');
 check(s.privates.every(p=>{const c=p.condition,a=own.find(a=>a.id===p.profile);return !c||!('roofGrid' in c)||c.roofGrid===-1||s.sector[2]===0&&Math.abs(c.roofGrid%160-a.grid%160)+Math.abs(Math.floor(c.roofGrid/160)-Math.floor(a.grid/160))===1;}),'invalid adjacent roof offer');
 check(Array.isArray(s.ground)&&s.ground.length<=64&&s.ground.every(g=>groundValid(g)&&(s.remoteGround===true||own.some(a=>a.grid===g.grid&&a.level===g.level)))&&unique(s.ground,'id'),'invalid multi ground');
 if('doors' in s)check(Array.isArray(s.doors)&&s.doors.length<=64&&s.doors.every(doorValid)&&unique(s.doors,'id'),'invalid visible door state');
 if('rooms' in s)check(s.sector[2]===0&&('doors' in s)&&roomsValid(s.rooms),'invalid visible rooms');
 if('remoteGround' in s)check(s.remoteGround===true&&('rooms' in s)&&s.sector[2]===0,'invalid remote visible ground');
 // Containers are current owner observation only, never persistent client memory.
 if('containers' in s)check(s.remoteGround===true&&Array.isArray(s.containers)&&s.containers.length<=64&&s.containers.every(c=>doorValid(c)&&!s.doors?.some(d=>d.id===c.id))&&unique(s.containers,'id'),'invalid visible container state');
 if('containerItems' in s)check(Array.isArray(s.containers)&&Array.isArray(s.containerItems)&&s.containerItems.length<=64&&s.containerItems.every(i=>containerItemValid(i)&&s.containers.some(b=>b.id===i.grid&&b.open)&&!s.ground.some(g=>g.id===i.id))&&unique(s.containerItems,'id')&&unique(s.containerItems,'grid'),'invalid visible container contents');
 return s;
}
export function validateState(s,profile,view){
 if(s?.v===2)return validateMulti(s,profile,view);
 check(keys(s,['v','kind','view','rev','sector','actors','private','ground']),'invalid snapshot keys');
 check(s.v===1&&s.kind==='snapshot'&&s.view===view&&int(view,1,2)&&int(profile,0,199)&&int(s.rev,1,Number.MAX_SAFE_INTEGER)&&same(s.sector,[9,1,0]),'invalid snapshot header');
 check(Array.isArray(s.actors)&&s.actors.length>=1&&s.actors.length<=40&&s.actors.every(actorValid)&&unique(s.actors,'id'),'invalid actors');
 const own=s.actors.filter(a=>a.owner===view);
 check(own.length===1&&own[0].id===profile&&privateValid(s.private,profile),'invalid owner projection');
 check(Array.isArray(s.ground)&&s.ground.length<=64&&s.ground.every(g=>groundValid(g)&&g.grid===own[0].grid&&g.level===own[0].level)&&unique(s.ground,'id'),'invalid ground');
 return s;
}
function merge(old,change,validator,max){
 check(keys(change,['upsert','remove'])&&Array.isArray(change.upsert)&&Array.isArray(change.remove)&&change.upsert.length<=max&&change.remove.length<=max&&change.upsert.every(validator)&&unique(change.upsert,'id')&&change.remove.every(x=>int(x,0,100000))&&new Set(change.remove).size===change.remove.length,'invalid delta fields');
 const m=new Map(old.map(a=>[a.id,a]));
 for(const id of change.remove){check(m.has(id)&&!change.upsert.some(a=>a.id===id),'invalid removal');m.delete(id);}
 for(const a of change.upsert)m.set(a.id,a);
 return [...m.values()].sort((a,b)=>a.id-b.id);
}
export function applyProjection(state,msg,profile,view,lastRev=0){
 check((msg?.v===1||msg?.v===2)&&msg.view===view&&int(msg.rev,1,Number.MAX_SAFE_INTEGER),'invalid view');
 if(msg.kind==='clear'){
  check(keys(msg,['v','kind','view','rev'])&&msg.rev>=lastRev,'revision rollback');
  return null;
 }
 if(msg.kind==='snapshot'){
  validateState(msg,profile,view);check(msg.rev>=lastRev,'revision rollback');return structuredClone(msg);
 }
 if(msg.v===2){
  check(state?.v===2&&keys(msg,['v','kind','view','base','rev','actors','privates','ground',...('doors' in msg?['doors']:[]),...('containers' in msg?['containers']:[]),...('containerItems' in msg?['containerItems']:[]),...('rooms' in msg?['rooms']:[]),...('remoteGround' in msg?['remoteGround']:[])])&&msg.kind==='delta'&&('doors' in msg)===('doors' in state)&&('containers' in msg)===('containers' in state)&&('containerItems' in msg)===('containerItems' in state)&&('rooms' in msg)===('rooms' in state)&&msg.remoteGround===state.remoteGround,'revision gap');
  check(msg.base===state.rev&&msg.rev>msg.base&&msg.rev>lastRev,'revision gap');
  const next={...state,rev:msg.rev,actors:merge(state.actors,msg.actors,a=>actorValid(a,true,true),40),privates:msg.privates===null?state.privates:msg.privates,ground:merge(state.ground,msg.ground,groundValid,64)};
  if('doors' in msg)next.doors=merge(state.doors,msg.doors,doorValid,64);
  if('containers' in msg)next.containers=merge(state.containers,msg.containers,doorValid,64);
  if('containerItems' in msg)next.containerItems=merge(state.containerItems,msg.containerItems,containerItemValid,64);
  if('rooms' in msg)next.rooms=structuredClone(msg.rooms);
  return validateMulti(next,profile,view);
 }
 check(state&&keys(msg,['v','kind','view','base','rev','actors','private','ground'])&&msg.kind==='delta','revision gap');
 check(msg.base===state.rev&&msg.rev>msg.base&&msg.rev>lastRev,'revision gap');
 const next={...state,rev:msg.rev,actors:merge(state.actors,msg.actors,actorValid,40),private:msg.private===null?state.private:msg.private,ground:merge(state.ground,msg.ground,groundValid,64)};
 return validateState(next,profile,view);
}
export function encodeFrame(s,profile,view,seq,x,y,selected=profile,knownDoors=s.doors??[],knownRooms=s.rooms??null){
 validateState(s,profile,view);
 const own=s.v===2?s.privates.find(p=>p.profile===selected):s.private;
 check(!!own&&s.actors.some(a=>a.owner===view&&a.id===own.profile),'invalid local selection');
 check(Array.isArray(knownDoors)&&knownDoors.length<=256&&knownDoors.every(doorValid)&&unique(knownDoors,'id'),'invalid authorized door memory');
 check(!(s.containers??[]).some(c=>knownDoors.some(d=>d.id===c.id)),'conflicting authorized structure memory');
 check(knownRooms===null&&!('rooms' in s)||('rooms' in s)&&roomsValid(knownRooms),'invalid authorized room memory');
 return [seq,x,y,own.profile,own.life,own.ap,s.actors.length,s.ground.length].join(' ')+'\n'+
 s.actors.map(a=>AK.map(k=>a[k]).join(' ')).join('\n')+'\n'+s.ground.map(g=>[g.id,g.grid,g.level,g.item,g.count].join(' ')).join('\n')+'\n'+knownDoors.map(d=>['D',d.id,Number(d.open)].join(' ')).join('\n')+'\n'+(s.containers??[]).map(c=>['B',c.id,Number(c.open)].join(' ')+'\n').join('')+(knownRooms===null?'':['R 0',...knownRooms.map(r=>'R '+r)].join('\n')+'\n');
}
// Authenticated range-only reply. No native opponent, occupancy, geometry
// or colour enters this envelope. Only own currently observed ground cells.
export function validateSightRanges(s,view,selected,context,reply){
 check(s?.v===2&&s.sector?.[2]===0&&context&&int(context.epoch,1,Number.MAX_SAFE_INTEGER)&&int(context.generation,0,Number.MAX_SAFE_INTEGER),'invalid sight context');
 const actor=s.actors.find(a=>a.owner===view&&a.id===selected);
 check(actor&&s.privates.some(p=>p.profile===selected)&&keys(reply,['view','profile','epoch','generation','rev','sector','center','cells'])&&
   reply.view===view&&reply.profile===selected&&reply.epoch===context.epoch&&reply.generation===context.generation&&reply.rev===s.rev&&same(reply.sector,s.sector)&&
   reply.center===actor.grid&&Array.isArray(reply.cells)&&reply.cells.length<=961&&unique(reply.cells,'grid'),'invalid sight reply');
 const x=reply.center%160,y=Math.floor(reply.center/160);
 check(reply.cells.every(c=>keys(c,['grid','range'])&&int(c.grid,0,25599)&&int(c.range,0,255)&&Math.abs(c.grid%160-x)<=15&&Math.abs(Math.floor(c.grid/160)-y)<=15),'invalid sight cell');
 return reply;
}
// Presentation primitive, not a visibility calculation or game command.
// The future query response must be authenticated and tied to the exact
// scene revision. Only bounded colour classes enter the local renderer.
// Preview only routes entirely contained in fresh, admitted ground and
// locally visible geometry. No partial paths or hidden-detour hints.
export function localPathTiles(origin,target,radius,path,cells,visible){
 if(!int(origin,0,25599)||!int(target,0,25599)||!int(radius,4,11)||!Array.isArray(path)||path.length<1||path.length>32||
    path.at(-1)!==target||new Set([origin,...path]).size!==path.length+1)return [];
 const ranges=new Map(cells.map(c=>[c.grid,c.range])),x=origin%160,y=Math.floor(origin/160);
 let prev=origin;
 for(const grid of path){
  if(!int(grid,0,25599)||Math.abs(grid%160-prev%160)>1||Math.abs(Math.floor(grid/160)-Math.floor(prev/160))>1||
     Math.abs(grid%160-x)>radius||Math.abs(Math.floor(grid/160)-y)>radius||!ranges.has(grid)||![2,3,5].includes(visible(grid,ranges.get(grid))))return [];
  prev=grid;
 }
 return path.map((grid,i)=>({grid,colour:i===path.length-1?3:5}));
}
export function encodeColourOverlayFrame(s,profile,view,seq,x,y,selected,context,overlay,knownDoors=s.doors??[],knownRooms=s.rooms??null){
 const base=encodeFrame(s,profile,view,seq,x,y,selected,knownDoors,knownRooms);
 check(s.v===2&&s.sector[2]===0&&context&&int(context.epoch,1,Number.MAX_SAFE_INTEGER)&&int(context.generation,0,Number.MAX_SAFE_INTEGER),'invalid overlay context');
 check(keys(overlay,['view','profile','epoch','generation','rev','sector','mode','center','radius','tiles'])&&
   overlay.view===view&&overlay.profile===selected&&overlay.epoch===context.epoch&&overlay.generation===context.generation&&
   overlay.rev===s.rev&&same(overlay.sector,s.sector)&&['cover','los'].includes(overlay.mode)&&
   int(overlay.center,0,25599)&&int(overlay.radius,4,11)&&Array.isArray(overlay.tiles)&&overlay.tiles.length<=(2*overlay.radius+1)**2&&
   unique(overlay.tiles,'grid'),'invalid overlay envelope');
 const cx=overlay.center%160,cy=Math.floor(overlay.center/160);
 check(overlay.tiles.every(t=>keys(t,['grid','colour'])&&int(t.grid,0,25599)&&int(t.colour,1,5)&&
   (overlay.mode!=='los'||t.colour!==4)&&Math.abs(t.grid%160-cx)<=overlay.radius&&Math.abs(Math.floor(t.grid/160)-cy)<=overlay.radius),'invalid overlay tile');
 return base+'O '+(overlay.mode==='cover'?1:2)+' '+overlay.center+' '+overlay.radius+'\n'+overlay.tiles.map(t=>'C '+t.grid+' '+t.colour).join('\n')+'\n';
}
export function decodeNoise(s){check(noiseHex(s),'invalid noise');return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(s.match(/../g),x=>parseInt(x,16)));}
export function decodeHex(s){check(hex(s),'invalid hex');if(s==='-')return '';return new TextDecoder().decode(Uint8Array.from(s.match(/../g),x=>parseInt(x,16)));}

// Separate spectator contract: no private records, no ground inventory,
// and no selected mercenary in the original local renderer.
export function validateObservation(s,slot){
 check(s?.v===3&&s.view===slot&&int(slot,1,2)&&int(s.epoch,1,Number.MAX_SAFE_INTEGER)&&int(s.generation,0,Number.MAX_SAFE_INTEGER),'invalid observation header');
 if(s.kind==='clear'){check(keys(s,['v','kind','view','rev','epoch','generation'])&&s.rev===0,'invalid observation clear');return null;}
 check(keys(s,['v','kind','view','rev','epoch','generation','sector','actors'])&&s.kind==='snapshot'&&int(s.rev,1,Number.MAX_SAFE_INTEGER)&&Array.isArray(s.sector)&&s.sector.length===3&&int(s.sector[0],1,16)&&int(s.sector[1],1,16)&&int(s.sector[2],0,3),'invalid observation snapshot');
 check(Array.isArray(s.actors)&&s.actors.length>=1&&s.actors.length<=40&&s.actors.every(a=>actorValid(a,true,true))&&unique(s.actors,'id')&&s.actors.some(a=>a.owner===slot),'invalid observation actors');return s;
}
export function encodeObservationFrame(s,slot,seq,x,y,roomMode=false){
 check(validateObservation(s,slot)!==null,'observation absent');
 return [seq,x,y,-1,0,0,s.actors.length,0].join(' ')+'\n'+s.actors.map(a=>AK.map(k=>a[k]).join(' ')).join('\n')+'\n'+(roomMode&&s.sector[2]===0?'R 0\n':'');
}

// Translate a compact, explicitly owned surface formation to a clicked
// destination. These are only proposed normal walk requests: the motor still
// decides whether every path is legal; no map or foreign private data needed.
export function planTeamWalk(frame,owner,anchor,grid,selection=null){
 if(frame?.v!==2||frame.view!==owner||frame.sector?.[2]!==0||
    !Number.isInteger(grid)||grid<0||grid>=25600)return null;
 const owned=frame.actors.filter(a=>a.owner===owner),priv=frame.privates;
 const ids=selection??owned.map(a=>a.id);
 if(!Array.isArray(ids)||ids.length<2||new Set(ids).size!==ids.length||ids.some(id=>!owned.some(a=>a.id===id))||owned.length!==priv.length)return null;
 const own=owned.filter(a=>ids.includes(a.id)),lead=own.find(a=>a.id===anchor);
 if(!lead||own.length<2||
    own.some(a=>a.level!==0||!priv.some(p=>p.profile===a.id&&p.life>=15&&p.condition?.available&&!p.condition.servicing&&!p.condition.collapsed)))return null;
 const x=grid%160,y=Math.floor(grid/160),lx=lead.grid%160,ly=Math.floor(lead.grid/160);
 const ordered=[lead,...own.filter(a=>a!==lead).sort((a,b)=>a.id-b.id)];
 const moves=[];
 for(const a of ordered){
  const dx=a.grid%160-lx,dy=Math.floor(a.grid/160)-ly;
  if(Math.abs(dx)>4||Math.abs(dy)>4||x+dx<0||x+dx>=160||y+dy<0||y+dy>=160)return null;
  const target=(y+dy)*160+x+dx;
  if(target===a.grid||frame.actors.some(b=>b.grid===target)||moves.some(m=>m.grid===target))return null;
  const p=priv.find(p=>p.profile===a.id);
  moves.push({actor:a.id,grid:target,from:a.grid,life:p.life,bleeding:p.condition.bleeding});
 }
 return moves;
}


// Direction-only peaceful look: convert the player's clicked canvas tile to
// the adjacent tile encoding that direction, never inspect target terrain.
export function peacefulLookGrid(from,to){
 if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||from>=25600||to<0||to>=25600||to===from)return null;
 const x=from%160+Math.sign(to%160-from%160),y=Math.floor(from/160)+Math.sign(Math.floor(to/160)-Math.floor(from/160));
 return x>=0&&x<160&&y>=0&&y<160?y*160+x:null;
}
