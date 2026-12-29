import test from 'node:test';
import assert from 'node:assert/strict';
import {applyProjection,encodeFrame,encodeColourOverlayFrame,validateSightRanges,localPathTiles,validateState,validateObservation,encodeObservationFrame,planTeamWalk,peacefulLookGrid} from './coop-projection.mjs';
const actor=(id,owner)=>({id,owner,team:0,body:0,grid:15282,x:825,y:955,direction:1,animation:0,frame:1,height:6,level:0,held:1,face:200,name:'41',head:'42',pants:'43',vest:'44',skin:'45'});
const fixture={v:1,kind:'snapshot',view:1,rev:2,sector:[9,1,0],actors:[actor(165,1)],private:{profile:165,life:55,ap:8,inventory:[{slot:7,item:2,count:1,condition:100}]},ground:[]};
test('dynamic authenticated profile, not fixed 51',()=>{assert.equal(validateState(fixture,165,1).private.profile,165);assert.throws(()=>validateState(fixture,51,1));});
test('delta, revision gap and full resync',()=>{
 const next=applyProjection(fixture,{v:1,kind:'delta',view:1,base:2,rev:3,actors:{upsert:[],remove:[]},private:{...fixture.private,life:50},ground:{upsert:[],remove:[]}},165,1,2);
 assert.equal(next.private.life,50);assert.throws(()=>applyProjection(next,{v:1,kind:'delta',view:1,base:2,rev:4,actors:{upsert:[],remove:[]},private:null,ground:{upsert:[],remove:[]}},165,1,3),/revision gap/);
 assert.equal(applyProjection(next,{...fixture,rev:5},165,1,3).rev,5);
});
test('foreign private data, extra hidden fields, invalid ground rejected',()=>{
 assert.throws(()=>validateState({...fixture,private:{...fixture.private,profile:52}},165,1));
 assert.throws(()=>validateState({...fixture,actors:[{...fixture.actors[0],hidden:true}]},165,1));
 assert.throws(()=>validateState({...fixture,ground:[{id:2,grid:1,level:0,item:2,count:1}]},165,1));
});
test('clear and reject rollback across absent view',()=>{
 assert.equal(applyProjection(fixture,{v:1,kind:'clear',view:1,rev:3},165,1,2),null);
 assert.throws(()=>applyProjection(null,fixture,165,1,3),/rollback/);
 const restored=applyProjection(null,{...fixture,rev:4},165,1,3);
 assert.match(encodeFrame(restored,165,1,1,800,900),/^1 800 900 165 55 8 1 0/);
});
const multi={v:2,kind:'snapshot',view:1,rev:2,sector:[9,1,0],actors:[actor(40,1),actor(165,1),actor(52,2)],privates:[{profile:40,life:73,ap:12,inventory:[]},fixture.private],ground:[]};
test('multi own actors, independent selection, no personal data for visible ally',()=>{
 assert.equal(validateState(multi,165,1).privates.length,2);
 assert.match(encodeFrame(multi,165,1,1,800,900,40),/^1 800 900 40 73 12 3 0/);
 assert.throws(()=>encodeFrame(multi,165,1,1,800,900,52),/selection/);
 assert.throws(()=>validateState({...multi,privates:[...multi.privates,{profile:52,life:55,ap:1,inventory:[]}]},165,1));
 assert.throws(()=>validateState({...multi,privates:[multi.privates[0],{...fixture.private,profile:52}]},165,1));
 assert.throws(()=>validateState({...multi,actors:[...multi.actors,actor(41,1)]},165,1));
});
test('multi private delta, removal/ownership change, clear and resync',()=>{
 const next=applyProjection(multi,{v:2,kind:'delta',view:1,base:2,rev:3,actors:{upsert:[actor(40,2)],remove:[]},privates:[fixture.private],ground:{upsert:[],remove:[]}},165,1,2);
 assert.deepEqual(next.privates.map(p=>p.profile),[165]);
 assert.throws(()=>applyProjection(multi,{v:2,kind:'delta',view:1,base:2,rev:3,actors:{upsert:[actor(40,2)],remove:[]},privates:null,ground:{upsert:[],remove:[]}},165,1,2));
 assert.equal(applyProjection(next,{v:2,kind:'clear',view:1,rev:3},165,1,3),null);
 assert.throws(()=>applyProjection(null,multi,165,1,3),/rollback/);
 const deadImp={...multi,rev:4,actors:[actor(40,1)],privates:[multi.privates[0]]};
 assert.match(encodeFrame(applyProjection(null,deadImp,165,1,3),165,1,1,800,900,40),/^1 800 900 40 73 12 1 0/);
});
test('base surface and underground sectors allowed in v2, delta cannot secretly change map',()=>{
 const b13={...multi,sector:[13,2,0]};
 assert.deepEqual(validateState(b13,165,1).sector,[13,2,0]);
 assert.deepEqual(validateState({...b13,sector:[13,2,1]},165,1).sector,[13,2,1]);
 assert.throws(()=>validateState({...b13,sector:[13,2,4]},165,1));
 assert.throws(()=>validateState({...b13,sector:[17,2,0]},165,1));
 assert.throws(()=>validateState({...fixture,sector:[13,2,0]},165,1));
 assert.throws(()=>applyProjection(b13,{v:2,kind:'delta',view:1,base:2,rev:3,sector:[2,2,0],actors:{upsert:[],remove:[]},privates:null,ground:{upsert:[],remove:[]}},165,1,2),/revision gap/);
});

test('observation is a separate strict public render-only contract',()=>{
 const frame={v:3,kind:'snapshot',view:2,rev:3,epoch:1,generation:4,sector:[14,2,0],actors:[actor(166,2)]};
 assert.equal(validateObservation(frame,2),frame);assert.throws(()=>validateObservation(frame,1));
 assert.throws(()=>validateObservation({...frame,privates:[fixture.private]},2));
 assert.throws(()=>validateObservation({...frame,ground:[]},2));
 assert.throws(()=>validateObservation({...frame,actors:[{...frame.actors[0],ap:10}]},2));
 assert.throws(()=>validateState(frame,166,2));
 assert.deepEqual(encodeObservationFrame(frame,2,1,500,500).split('\n')[0].split(' ').map(Number),[1,500,500,-1,0,0,1,0]);
 assert.equal(validateObservation({v:3,kind:'clear',view:2,rev:0,epoch:1,generation:4},2),null);
});

test('original civilian bodies render only as non-owned civilian contacts',()=>{
 const npc={...actor(1117,0),team:4,body:14,face:0,name:'436f6e74616374'};
 const frame={...multi,actors:[...multi.actors,npc]};
 assert.equal(validateState(frame,165,1).actors.at(-1).body,14);
 assert.match(encodeFrame(frame,165,1,1,800,900,165),/1117 0 4 14 /);
 for(const body of [4,10,18,21])assert.throws(()=>validateState({...multi,actors:[...multi.actors,{...npc,body}]},165,1));
 assert.throws(()=>validateState({...multi,actors:[...multi.actors,{...npc,team:1}]},165,1));
 assert.throws(()=>validateState({...multi,actors:[{...multi.actors[0],body:14},...multi.actors.slice(1)]},165,1));
 assert.throws(()=>validateState({...frame,privates:[...frame.privates,{profile:1117,life:55,ap:8,inventory:[]}]},165,1));
});

test('only visible named civilian story contacts in dynamic projections',()=>{
 const npc={...actor(1117,0),team:4,body:14,face:0,name:'466174696d61'};
 const frame={...multi,actors:[...multi.actors,npc]};assert.equal(validateState(frame,165,1).actors.at(-1).name,npc.name);
 assert.throws(()=>validateState({...fixture,actors:[...fixture.actors,npc]},165,1));
 assert.throws(()=>validateState({...multi,actors:[...multi.actors,{...npc,body:0,team:1}]},165,1));
 assert.throws(()=>validateState({...multi,actors:[...multi.actors,{...npc,name:'536563726574'}]},165,1));
 assert.throws(()=>validateState({...multi,actors:[...multi.actors,{...npc,face:1}]},165,1));
 const paid={...npc,name:'436f6e726164'};
 assert.equal(validateState({...multi,actors:[...multi.actors,paid]},165,1).actors.at(-1).name,paid.name);
 assert.throws(()=>validateState({...multi,actors:[...multi.actors,{...paid,body:0,team:1}]},165,1));
 assert.throws(()=>validateState({...fixture,actors:[...fixture.actors,paid]},165,1));
});

 test('original own condition is confined to v2 private rows',()=>{
 const c={bleeding:20,breath:40,collapsed:true,aidCost:7,aidKit:false,available:false,servicing:false,gameRounds:-1,reloadPocket:-1,reloadCost:0};
 const updated={...multi,privates:[{...multi.privates[0],condition:c},multi.privates[1]]};
 assert.deepEqual(validateState(updated,165,1).privates[0].condition,c);
 assert.throws(()=>validateState({...fixture,private:{...fixture.private,condition:c}},165,1));
 assert.throws(()=>validateState({...updated,privates:[{...updated.privates[0],condition:{...c,aidCost:-1}},updated.privates[1]]},165,1));
 assert.throws(()=>validateState({...updated,privates:[{...updated.privates[0],profile:52},updated.privates[1]]},165,1));
 assert.throws(()=>validateState({...updated,actors:[{...multi.actors[0],condition:c},...multi.actors.slice(1)]},165,1));
 const next=applyProjection(updated,{v:2,kind:'delta',view:1,base:2,rev:3,actors:{upsert:[],remove:[]},privates:[{...updated.privates[0],condition:{...c,breath:43}},updated.privates[1]],ground:{upsert:[],remove:[]}},165,1,2);
 assert.equal(next.privates[0].condition.breath,43);
 });

 test('paused original own movement is distinct from an available actor',()=>{
 const c={bleeding:0,breath:100,collapsed:false,aidCost:7,aidKit:false,available:false,servicing:false,gameRounds:3,reloadPocket:-1,reloadCost:0,pausedMove:true};
 const frame={...multi,privates:[{...multi.privates[0],condition:c},multi.privates[1]]};
 assert.equal(validateState(frame,165,1).privates[0].condition.pausedMove,true);
 for(const invalid of [{...c,available:true},{...c,collapsed:true},{...c,servicing:true},{...c,pausedMove:1}])assert.throws(()=>validateState({...frame,privates:[{...frame.privates[0],condition:invalid},frame.privates[1]]},165,1));
 assert.throws(()=>validateState({...frame,actors:[{...frame.actors[0],pausedMove:true},...frame.actors.slice(1)]},165,1));
 });

test('original stealth is a boolean only on an own private condition',()=>{
 const c={bleeding:0,breath:100,collapsed:false,aidCost:7,aidKit:false,available:true,servicing:false,gameRounds:3,reloadPocket:-1,reloadCost:0,pausedMove:false,stealth:true};
 const frame={...multi,privates:[{...multi.privates[0],condition:c},multi.privates[1]]};
 assert.equal(validateState(frame,165,1).privates[0].condition.stealth,true);
 for(const val of [null,1,"true"])assert.throws(()=>validateState({...frame,privates:[{...frame.privates[0],condition:{...c,stealth:val}},frame.privates[1]]},165,1));
 assert.throws(()=>validateState({...frame,actors:[{...frame.actors[0],stealth:true},...frame.actors.slice(1)]},165,1));
});

test('optional original door state is strict, view-local and omitted from observation',()=>{
 const frame={...multi,doors:[{id:865,open:false},{id:866,open:true}]};
 assert.equal(validateState(frame,165,1).doors[1].open,true);
 for(const d of [{id:865,open:1},{id:25600,open:true},{id:865,open:true,locked:false}])assert.throws(()=>validateState({...frame,doors:[d]},165,1));
 assert.throws(()=>validateState({...frame,doors:[{id:865,open:true},{id:865,open:false}]},165,1));
 const delta={v:2,kind:'delta',view:1,base:2,rev:3,actors:{upsert:[],remove:[]},privates:null,ground:{upsert:[],remove:[]},doors:{upsert:[{id:866,open:false}],remove:[865]}};
 const next=applyProjection(frame,delta,165,1,2);assert.deepEqual(next.doors,[{id:866,open:false}]);
 assert.throws(()=>applyProjection(multi,delta,165,1,2));
 assert.match(encodeFrame(next,165,1,1,800,900,165),/D 866 0/);
 assert.throws(()=>encodeFrame(next,165,1,1,800,900,165,[{id:866,open:1}]));
 assert.throws(()=>validateObservation({v:3,kind:'snapshot',view:2,rev:3,epoch:1,generation:4,sector:[9,1,0],actors:[actor(166,2)],doors:frame.doors},2));
});

test('room geometry is optional, bounded, and never an observation record',()=>{
 const frame={...multi,doors:[],rooms:[1,249]};
 assert.equal(validateState(frame,165,1),frame);
 for(const rooms of [[0],[250],[1,1],[1.5],["1"],null])assert.throws(()=>validateState({...frame,rooms},165,1));
 assert.throws(()=>validateState({...frame,sector:[9,1,1]},165,1));
 assert.throws(()=>validateState({...multi,rooms:[1]},165,1));
 const delta={v:2,kind:'delta',view:1,base:2,rev:3,actors:{upsert:[],remove:[]},privates:null,ground:{upsert:[],remove:[]},doors:{upsert:[],remove:[]},rooms:[2]};
 assert.deepEqual(applyProjection(frame,delta,165,1,2).rooms,[2]);
 assert.throws(()=>applyProjection(frame,{...delta,rooms:[2,2]},165,1,2));
 const {rooms,...without}=delta;assert.throws(()=>applyProjection(frame,without,165,1,2));
 assert.match(encodeFrame(frame,165,1,1,800,900,165,[],[1,2,249]),/R 0\nR 1\nR 2\nR 249\n$/);
 assert.throws(()=>encodeFrame(frame,165,1,1,800,900,165,[],[1,1]));
 assert(!encodeFrame(multi,165,1,1,800,900).includes('R 0'));
 const observation={v:3,kind:'snapshot',view:2,rev:3,epoch:1,generation:4,sector:[9,1,0],actors:[actor(166,2)]};
 assert.throws(()=>validateObservation({...observation,rooms:[2]},2));
 assert.match(encodeObservationFrame(observation,2,1,500,500,true),/R 0\n$/);
});

test('remote revealed ground requires explicit surface authority and stays absent from observation',()=>{
 const g={id:3,grid:15280,level:0,item:2,count:1},f={...multi,doors:[],rooms:[],remoteGround:true,ground:[g]};
 assert.equal(validateState(f,165,1),f);
 assert.throws(()=>validateState({...multi,ground:[g]},165,1));
 assert.throws(()=>validateState({...f,remoteGround:false},165,1));
 assert.throws(()=>validateState({...f,sector:[9,1,1]},165,1));
 const {rooms,...without}=f;assert.throws(()=>validateState(without,165,1));
 const d={v:2,kind:'delta',view:1,base:2,rev:3,actors:{upsert:[],remove:[]},privates:null,ground:{upsert:[],remove:[3]},doors:{upsert:[],remove:[]},rooms:[],remoteGround:true};
 assert.equal(applyProjection(f,d,165,1,2).ground.length,0);
 assert.throws(()=>applyProjection(f,{...d,remoteGround:false},165,1,2));
 const obs={v:3,kind:'snapshot',view:2,rev:3,epoch:1,generation:4,sector:[9,1,0],actors:[actor(166,2)]};
 assert.throws(()=>validateObservation({...obs,remoteGround:true},2));
});

test('compact team movement uses only owned mercenaries and preserves distinct offsets',()=>{
 const condition={available:true,servicing:false,collapsed:false,bleeding:0};
 const frame={...multi,actors:[{...actor(40,1),grid:1600},{...actor(165,1),grid:1601},{...actor(52,2),grid:2000}],privates:multi.privates.map(p=>({...p,condition}))};
 assert.deepEqual(planTeamWalk(frame,1,165,1610),[{actor:165,grid:1610,from:1601,life:55,bleeding:0},{actor:40,grid:1609,from:1600,life:73,bleeding:0}]);
 assert.equal(planTeamWalk(frame,1,52,1610),null);
 assert.equal(planTeamWalk(frame,2,52,1610),null);
 assert.equal(planTeamWalk(frame,1,165,1600),null);
 assert.equal(planTeamWalk(frame,1,165,1601),null);
 assert.equal(planTeamWalk({...frame,actors:frame.actors.map(a=>a.id===52?{...a,grid:1610}:a)},1,165,1610),null);
 assert.equal(planTeamWalk({...frame,privates:frame.privates.map(p=>({...p,condition:{...condition,servicing:true}}))},1,165,1610),null);
 assert.equal(planTeamWalk({...frame,actors:frame.actors.map(a=>a.id===40?{...a,grid:1800}:a)},1,165,1610),null);
 assert.equal(planTeamWalk({...frame,sector:[9,1,1]},1,165,1610),null);
 const three={...frame,actors:[...frame.actors,{...actor(41,1),grid:1602}],privates:[...frame.privates,{profile:41,life:80,condition,inventory:[]}]};
 assert.deepEqual(planTeamWalk(three,1,165,1610,[165,40]),planTeamWalk(frame,1,165,1610));
 assert.equal(planTeamWalk(three,1,165,1610,[165,52]),null);
 assert.equal(planTeamWalk(three,1,165,1610,[165,165]),null);
 assert.equal(planTeamWalk(three,1,165,1610,[40,41]),null);
 assert.equal(planTeamWalk(three,1,165,1610,[165]),null);
});

test('original sound notice stays bound to own private actor and is not sent to renderer',()=>{
 const noise=Buffer.from('Original sound notice','utf8').toString('hex');
 const frame={...multi,privates:[{...multi.privates[0],noise},multi.privates[1]]};
 assert.equal(validateState(frame,165,1).privates[0].noise,noise);
 assert(!encodeFrame(frame,165,1,1,800,900,40).includes(noise));
 assert.throws(()=>validateState({...fixture,private:{...fixture.private,noise}},165,1));
 assert.throws(()=>validateState({...multi,privates:[{...multi.privates[0],profile:52,noise},multi.privates[1]]},165,1));
 assert.throws(()=>validateState({...multi,privates:[{...multi.privates[0],noise:{grid:1234}},multi.privates[1]]},165,1));
 assert.throws(()=>validateState({...multi,privates:[{...multi.privates[0],noise:'ab'.repeat(257)},multi.privates[1]]},165,1));
 const obs={v:3,kind:'snapshot',view:2,rev:3,epoch:1,generation:4,sector:[14,2,0],actors:[actor(166,2)]};
 assert.throws(()=>validateObservation({...obs,noise},2));
});

test('bounded colour overlays bind to exact own selected scene; no observation or extra data',()=>{
 const context={epoch:4,generation:22},overlay={view:1,profile:165,epoch:4,generation:22,rev:multi.rev,sector:multi.sector,mode:'cover',center:1600,radius:4,tiles:[{grid:1600,colour:1},{grid:1601,colour:5}]};
 const encode=(o=overlay,c=context)=>encodeColourOverlayFrame(multi,165,1,1,800,900,165,c,o);
 assert(encode().endsWith('O 1 1600 4\nC 1600 1\nC 1601 5\n'));
 assert(encode({...overlay,mode:'los'}).includes('O 2 1600 4'));
 for(const o of [{...overlay,profile:52},{...overlay,view:2},{...overlay,rev:multi.rev+1},{...overlay,generation:23},{...overlay,epoch:5},{...overlay,sector:[1,1,0]},{...overlay,center:-1},{...overlay,radius:12},{...overlay,tiles:[{grid:1759,colour:1}]},{...overlay,tiles:[{grid:1601,colour:6}]},{...overlay,mode:'los',tiles:[{grid:1600,colour:4}]},{...overlay,tiles:[{grid:1601,colour:1},{grid:1601,colour:2}]},{...overlay,secret:'not admitted'}])assert.throws(()=>encode(o));
 assert.throws(()=>encode(overlay,{epoch:5,generation:22}));
 assert.throws(()=>encodeColourOverlayFrame({...multi,sector:[9,1,1]},165,1,1,800,900,165,context,{...overlay,sector:[9,1,1]}));
 assert.throws(()=>encodeColourOverlayFrame(multi,165,1,1,800,900,52,context,{...overlay,profile:52}));
});

test('range reply has exact owner, epoch, generation, revision, observed-cell bounds',()=>{
 const ctx={epoch:4,generation:22},center=multi.actors.find(a=>a.owner===1&&a.id===165).grid;
 const reply={view:1,profile:165,epoch:4,generation:22,rev:multi.rev,sector:multi.sector,center,cells:[{grid:center,range:20}]};
 const valid=(r=reply)=>validateSightRanges(multi,1,165,ctx,r);
 assert.deepEqual(valid(),reply);
 for(const r of [{...reply,view:2},{...reply,profile:52},{...reply,epoch:5},{...reply,generation:23},{...reply,rev:multi.rev+1},{...reply,center:center+1},{...reply,sector:[1,1,0]},{...reply,cells:[{grid:center,range:-1}]},{...reply,cells:[{grid:center,range:256}]},{...reply,cells:[{grid:0,range:20}]},{...reply,cells:[{grid:center,range:1},{grid:center,range:2}]},{...reply,cells:[{grid:center,range:20,colour:5}]},{...reply,hiddenActors:[]}])assert.throws(()=>valid(r));
});

test('local path preview refuses missing, unseen, discontinuous, looping and truncated routes',()=>{
 const origin=1600+40,target=origin+2,cells=[{grid:origin+1,range:4},{grid:target,range:4}],route=[origin+1,target];
 assert.deepEqual(localPathTiles(origin,target,4,route,cells,()=>5),[{grid:origin+1,colour:5},{grid:target,colour:3}]);
 assert.deepEqual(localPathTiles(origin,target,4,route,cells.slice(0,1),()=>5),[]);
 for(const colour of [0,1,4,NaN,undefined])assert.deepEqual(localPathTiles(origin,target,4,route,cells,()=>colour),[]);
 assert.deepEqual(localPathTiles(origin,target,4,[target],cells,()=>5),[]);
 assert.deepEqual(localPathTiles(origin,target,4,[origin+1,origin,target],cells,()=>5),[]);
 assert.deepEqual(localPathTiles(origin,target,4,[origin+1],cells,()=>5),[]);
});

test('owner container projection is optional, bounded, surface-only and strict',()=>{
 const frame={...multi,doors:[],rooms:[],remoteGround:true,containers:[{id:865,open:false},{id:866,open:true}]};
 assert.equal(validateState(frame,165,1),frame);
 assert.match(encodeFrame(frame,165,1,1,800,900),/B 865 0\nB 866 1\nR 0/);
 assert(!encodeFrame(multi,165,1,1,800,900).includes('B 865'));
 for(const bad of [{...frame,view:2},{...frame,sector:[9,1,1]},{...frame,remoteGround:false},
  {...frame,containers:[{id:865,open:1}]},{...frame,containers:[{id:25600,open:false}]},
  {...frame,containers:[{id:865,open:false,loot:[1]}]},{...frame,containers:[{id:865,open:false},{id:865,open:true}]},
  {...frame,containers:Array.from({length:65},(_,id)=>({id,open:false}))},{...frame,doors:[{id:865,open:true}]}])
  assert.throws(()=>validateState(bad,165,1));
 assert.throws(()=>encodeFrame(frame,165,1,1,800,900,165,[{id:865,open:true}]),/conflicting/);
 assert.throws(()=>validateObservation({v:3,kind:'snapshot',view:2,rev:3,epoch:1,generation:4,sector:[9,1,0],actors:[actor(166,2)],containers:frame.containers},2));
});
test('container delta removes lost visibility, no memory or capability switch in delta',()=>{
 const frame={...multi,doors:[],rooms:[],remoteGround:true,containers:[{id:865,open:false},{id:866,open:true}]};
 const delta={v:2,kind:'delta',view:1,base:2,rev:3,actors:{upsert:[],remove:[]},privates:null,ground:{upsert:[],remove:[]},doors:{upsert:[],remove:[]},rooms:[],remoteGround:true,containers:{upsert:[{id:866,open:false}],remove:[865]}};
 const next=applyProjection(frame,delta,165,1,2);
 assert.deepEqual(next.containers,[{id:866,open:false}]);
 assert(!encodeFrame(next,165,1,1,800,900).includes('B 865'));
 assert.match(encodeFrame(next,165,1,1,800,900),/B 866 0/);
 const {containers,...without}=delta;
 assert.throws(()=>applyProjection(frame,without,165,1,2));
 assert.throws(()=>applyProjection(multi,delta,165,1,2));
 assert.throws(()=>applyProjection(frame,{...delta,containers:{upsert:[{id:865,open:true}],remove:[865]}},165,1,2));
 assert.throws(()=>applyProjection(frame,{...delta,containers:{upsert:[],remove:[867]}},165,1,2));
 assert.equal(applyProjection(next,{v:2,kind:'clear',view:1,rev:4},165,1,3),null);
});

test('visible contents L is owner open-only and never encoded as G or sprite',()=>{
 const frame={...multi,doors:[],rooms:[],remoteGround:true,containers:[{id:865,open:true}],containerItems:[{id:15,grid:865,item:243,count:1}]};
 assert.equal(validateState(frame,165,1),frame);assert.equal(encodeFrame(frame,165,1,1,800,900),encodeFrame({...frame,containerItems:[]},165,1,1,800,900));
 for(const bad of [{...frame,containers:[{id:865,open:false}]},{...frame,containers:[]},{...frame,containerItems:[{id:15,grid:865,item:243,count:2}]},{...frame,containerItems:[{id:15,grid:865,item:243,count:1},{id:16,grid:865,item:243,count:1}]},{...frame,ground:[{id:15,grid:865,level:0,item:243,count:1}]}])assert.throws(()=>validateState(bad,165,1));
 const delta={v:2,kind:'delta',view:1,base:2,rev:3,actors:{upsert:[],remove:[]},privates:null,ground:{upsert:[],remove:[]},doors:{upsert:[],remove:[]},rooms:[],remoteGround:true,containers:{upsert:[],remove:[865]},containerItems:{upsert:[],remove:[15]}};
 const next=applyProjection(frame,delta,165,1,2);assert.deepEqual(next.containerItems,[]);assert.deepEqual(next.containers,[]);
 assert.throws(()=>applyProjection(frame,{...delta,containerItems:{upsert:[],remove:[]}},165,1,2));
});

test('peaceful look normalizes direction only, safe at row/sector boundaries',()=>{assert.equal(peacefulLookGrid(16100,16110),16101);assert.equal(peacefulLookGrid(16100,15940),15940);assert.equal(peacefulLookGrid(159,160),318);assert.equal(peacefulLookGrid(0,25599),161);assert.equal(peacefulLookGrid(16100,16100),null);for(const x of [-1,25600,1.5,undefined])assert.equal(peacefulLookGrid(0,x),null);});

 test('roof levels require negotiated private original climb offers, only surface',()=>{
  const condition={bleeding:0,breath:90,collapsed:false,aidCost:5,aidKit:false,available:true,servicing:false,gameRounds:-1,reloadPocket:-1,reloadCost:0,roofGrid:15283,roofCost:10};
  const frame={...multi,actors:[{...multi.actors[0],level:1},...multi.actors.slice(1)],privates:multi.privates.map(p=>({...p,condition}))};
  assert.equal(validateState(frame,165,1).actors[0].level,1);
  assert.throws(()=>validateState({...frame,sector:[9,1,1]},165,1));
  assert.throws(()=>validateState({...frame,privates:multi.privates},165,1));
  assert.throws(()=>validateState({...frame,privates:[{...frame.privates[0],condition:{...condition,roofGrid:15284}},frame.privates[1]]},165,1));
  assert.throws(()=>validateState({...frame,privates:[{...frame.privates[0],condition:{...condition,roofGrid:-1}},frame.privates[1]]},165,1));
  assert.throws(()=>validateState({...fixture,actors:[{...fixture.actors[0],level:1}]},165,1));
  assert.match(encodeFrame(frame,165,1,1,800,900,40),/40 1 0 0 15282 825 955 1 0 1 6 1 /);
 });
