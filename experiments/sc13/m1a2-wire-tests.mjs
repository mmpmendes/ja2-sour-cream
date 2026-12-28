import test from 'node:test';
import assert from 'node:assert/strict';
import {parseProjection,makeDelta,applyMessage,validateState,encodeFrame} from './m1a2-wire.mjs';
const actor=(id,owner,grid=15281)=>['A',id,owner,owner?0:1,0,grid,815,955,0,1,9,6,0,0,owner?1:0,'416c706861','48454144','50414e54','56455354','534b494e'].join(' ');
const raw=(rev,view,contact=false,ground=false)=>[rev+' 9 1 0',actor(51,1),actor(52,2,15121),...(contact?[actor(1020,0,15441)]:[]),'P '+(50+view)+' 55 15','I 7 '+(view===1?101:102)+' 1 100',...(ground?['G 8 15281 0 101 1']:[])].join('\n');
test('owner-only snapshot and strict schema',()=>{const a=parseProjection(raw(1,1),1),b=parseProjection(raw(1,2),2);assert.equal(a.private.profile,51);assert.equal(b.private.inventory[0].item,102);assert(!('inventory' in a.actors[0]));assert.throws(()=>validateState({...a,save:'secret'},1));assert.throws(()=>parseProjection(raw(1,2),1));assert.throws(()=>parseProjection(raw(1,1)+'\nSECRET 1',1));});
test('delta adds then removes authorized contact and ground item',()=>{let a=parseProjection(raw(1,1),1);const b=parseProjection(raw(2,1,true,true),1),c=parseProjection(raw(3,1),1);a=applyMessage(a,makeDelta(a,b),1);assert.deepEqual(a,b);a=applyMessage(a,makeDelta(b,c),1);assert.deepEqual(a,c);assert(!a.actors.some(x=>x.id===1020));});
test('dropped frame demands full resync, stale and cross-view rejected',()=>{const a=parseProjection(raw(1,1),1),b=parseProjection(raw(2,1,true),1),c=parseProjection(raw(3,1),1),d=makeDelta(b,c);assert.throws(()=>applyMessage(a,d,1),/gap/);assert.deepEqual(applyMessage(a,c,1),c);assert.throws(()=>applyMessage(c,a,1));assert.throws(()=>applyMessage(a,parseProjection(raw(1,2),2),1));assert.throws(()=>applyMessage(a,{...makeDelta(a,b),v:2},1));});
test('bad object, forged owner item, impossible positions rejected',()=>{const a=parseProjection(raw(1,1),1);assert.throws(()=>validateState({...a,actors:[{...a.actors[0],x:9999},a.actors[1]]},1));assert.throws(()=>validateState({...a,private:{...a.private,profile:52}},1));assert.throws(()=>validateState({...a,actors:[{...a.actors[0],privateInventory:[]} ,a.actors[1]]},1));});
test('frame contains own status, public visuals and admitted ground only',()=>{const a=parseProjection(raw(1,1,false,true),1);const frame=encodeFrame(a,1,815,955);assert(frame.startsWith('1 815 955 51 55 15 2 1\n'));assert(!frame.includes('I 7'));});

test('ground items cannot escape the owner tile; ten-player fixture IDs supported',()=>{
 const a=parseProjection(raw(1,1,false,true),1);
 assert.throws(()=>validateState({...a,ground:[{...a.ground[0],grid:15121}]},1));
 const ten=parseProjection(['1 9 1 0',actor(168,10),'P 168 55 16','I 7 110 1 100'].join('\n'),10);
 assert.equal(ten.private.profile,168);assert.equal(ten.actors[0].owner,10);
 assert.throws(()=>validateState({...ten,view:9},9));
});
