import {applyMessage,encodeFrame,decodeHex} from '/wire.mjs';
export function install({view,token}){
 const FS=Module.FS, ready=FS.readFile('/sc13-v2-ready',{encoding:'utf8'}).split(' ').map(Number);
 let state=null,source=null,desired=true,running=false,streamClosed=false,nextRequest=0,frameSeq=0,camera=0,frames=0,skipped=0,skipNext=false,resyncs=0,events=0,snapshots=0,fail=null;
 const panel=document.createElement('section');panel.id='coop-panel';
 Object.assign(panel.style,{position:'fixed',left:'0',right:'0',bottom:'0',background:'#25271f',color:'#f0e2b9',padding:'8px',zIndex:'10000',font:'14px sans-serif',borderTop:'3px solid #82784a'});
 const make=(tag,id,parent=panel)=>{const e=document.createElement(tag);e.id=id;parent.append(e);return e;};
 const name=make('strong','coop-name'), status=make('span','coop-status');status.style.marginLeft='1em';
 const inv=make('div','coop-inventory'),ground=make('div','coop-ground');
 const controls=make('div','coop-controls');
 const button=(id,label,fn,parent=controls)=>{const b=make('button',id,parent);b.textContent=label;b.onclick=()=>fn().catch(e=>{fail=String(e);status.textContent=fail});return b;};
 const grid=make('input','coop-grid',controls);grid.type='number';grid.placeholder='Grid';grid.style.width='7em';
 const own=()=>state.private.profile;
 let lastAck=null,pendingCommand=null;
 async function submit(body){
  const r=await fetch('/v2/command',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'});
  const data=await r.json();lastAck={http:r.status,body,data};pendingCommand=null;return lastAck;
 }
 async function command(op,actor=own(),arg=0){
  if(pendingCommand)throw Error('pedido anterior sem confirmação; repetir primeiro');
  pendingCommand={v:1,id:++nextRequest,op,actor,arg,rev:state.rev};
  return submit(pendingCommand);
 }
 async function retryPending(){
  if(!pendingCommand)throw Error('nenhum pedido por confirmar');
  return submit(pendingCommand);
 }
 button('coop-select','Selecionar',()=>command('select'));
 button('coop-walk','Mover',()=>command('walk',own(),Number(grid.value)));
 button('coop-crouch','Agachar',()=>command('crouch'));
 button('coop-stand','Levantar',()=>command('stand'));
 button('coop-pan','Câmara →',async()=>{camera=(camera+1)%5;await render();});
 button('coop-disconnect','Desligar',async()=>disconnect());
 button('coop-reconnect','Ligar',async()=>connect());
 button('coop-retry','Repetir pedido',async()=>retryPending());
 document.body.append(panel);
 // The original lower HUD has not been separated in the native renderer.
 // Hide it in the experimental browser shell; render the owner's own panel.
 const canvas=document.querySelector('#canvas');canvas.style.clipPath='inset(0 0 25% 0)';
 function ui(){
  if(!state)return;
  const a=state.actors.find(a=>a.owner===view);name.textContent=decodeHex(a.name)+' • Vida '+state.private.life+' • AP '+state.private.ap;
  status.textContent=(streamClosed?'Desligado':'Ligado')+' · revisão '+state.rev;
  inv.replaceChildren(document.createTextNode('Inventário próprio: '));
  for(const item of state.private.inventory){const b=button('drop-'+item.slot,'#'+item.item+' ×'+item.count,()=>command('drop',own(),item.slot),inv);b.disabled=item.slot<7||item.count!==1;}
  ground.replaceChildren(document.createTextNode('Visível neste ladrilho: '));
  for(const item of state.ground)button('pick-'+item.id,'#'+item.item+' ×'+item.count,()=>command('pickup',own(),item.id),ground);
 }
 function drawNow(){
  if(!state)return null;
  const a=state.actors.find(a=>a.owner===view),s=++frameSeq;const x=Math.round(a.x+(view===1?-12:12)+camera*8),y=Math.round(a.y+(view===1?-8:8)+camera*5);
  FS.writeFile('/sc13-v2-frame',encodeFrame(state,s,x,y));
  if(Module._sc13ReplicaV2Draw()!==1)throw Error('renderer unavailable');
  if(FS.analyzePath('/sc13-v2-error').exists)throw Error(FS.readFile('/sc13-v2-error',{encoding:'utf8'}));
  const l=FS.readFile('/sc13-v2-ack',{encoding:'utf8'}).trim().split('\n'),m=l.shift().split(' ').map(Number);
  if(m[0]!==s||m[3]!==ready[2]||m[4]!==ready[3]||m[5]!==state.actors.length||m[6]!==state.ground.length)throw Error('replica state/count/clock mismatch '+JSON.stringify(m));
  const actors=l.filter(x=>x.startsWith('A ')).map(x=>x.split(' ').slice(1).map(Number));
  for(const a of state.actors){const row=actors.find(x=>x[0]===a.id),exp=[a.id,a.grid,a.x,a.y,a.direction,a.animation,a.frame];if(!row||row.some((v,i)=>Math.abs(v-exp[i])>.005))throw Error('actor mismatch '+JSON.stringify({row,exp}));}
  const objects=l.filter(x=>x.startsWith('G ')).map(x=>x.split(' ').slice(1).map(Number));
  for(const g of state.ground){const row=objects.find(x=>x[0]===g.id);if(!row||JSON.stringify(row)!==JSON.stringify([g.id,g.grid,g.item,g.count]))throw Error('ground mismatch');}
  frames++;return {seq:s,rev:state.rev,x:m[1],y:m[2],actors:m[5],ground:m[6],clock:m[4],cycle:m[3]};
 }
 let scheduled=null,lastDraw=null;
 function render(){if(!scheduled)scheduled=new Promise((resolve,reject)=>requestAnimationFrame(()=>{try{lastDraw=drawNow();resolve(lastDraw)}catch(e){fail=String(e);reject(e)}finally{scheduled=null}}));return scheduled;}
 async function stream(){
  const local=new AbortController();source=local;
  const response=await fetch('/v2/stream',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:local.signal});
  if(!response.ok)throw Error('stream '+response.status);
  streamClosed=false;let rest='';const decoder=new TextDecoder(), reader=response.body.getReader();
  try{
   while(desired&&!local.signal.aborted){
    const {value,done}=await reader.read();if(done)break;
    rest+=decoder.decode(value,{stream:true});if(rest.length>262144)throw Error('stream buffer limit');
    let i;while((i=rest.indexOf('\n'))!==-1){
     const line=rest.slice(0,i);rest=rest.slice(i+1);if(!line)continue;
     const msg=JSON.parse(line);
     if(skipNext&&msg.kind==='delta'){skipNext=false;skipped++;continue;}
     try{state=applyMessage(state,msg,view);}catch(e){if(String(e).includes('revision gap')){resyncs++;local.abort();return;}throw e;}
     events++;if(msg.kind==='snapshot')snapshots++;
     ui();await render();
    }
   }
  }finally{reader.cancel().catch(()=>{});}
 }
 async function loop(){
  if(running)return;running=true;
  try{
   while(desired){
    try{await stream();}catch(e){if(!desired||source?.signal.aborted){}else{fail=String(e);if(fail.includes('401')){desired=false;break;}}}
    streamClosed=true;ui();if(desired)await new Promise(r=>setTimeout(r,80));
   }
  }finally{running=false;source=null;}
 }
 async function connect(){desired=true;fail=null;void loop();}
 async function disconnect(){desired=false;source?.abort();while(running)await new Promise(r=>setTimeout(r,10));streamClosed=true;ui();}
 window.coop={get:()=>({state:structuredClone(state),camera,frames,events,snapshots,resyncs,skipped,streamClosed,fail,lastAck,pendingCommand:structuredClone(pendingCommand),lastDraw,ready}),command,retryPending,connect,disconnect,render,skipDelta:()=>{skipNext=true;},replay:async(body)=>{const r=await fetch('/v2/command',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});return {http:r.status,data:await r.json()};}};
 connect();
}
