// User-local settings only. Never sent to the campaign or used to grant control.
// Original tactical HandleModNone bindings for actions already exposed by the replica.
export const actions=Object.freeze({
 team:{label:'Selecionar equipa própria',original:'=',button:'replica-team-walk'},
 crouch:{label:'Agachar',original:'c',button:'replica-crouch'},
 stand:{label:'Levantar',original:'s',button:'replica-stand'},
 stealth:{label:'Modo furtivo',original:'z',button:'replica-stealth'},
 endTurn:{label:'Terminar turno',original:'d',button:'replica-end-turn'},
 sight:{label:'Linha de visão (manter premido)',original:'end',button:'replica-sight'},
 cover:{label:'Cobertura (manter premido)',original:'delete',button:'replica-cover'},
 next:{label:'Mercenário seguinte (equipa própria)',original:'space',local:'next'},
 centre:{label:'Centrar no mercenário selecionado',original:'/',local:'centre'},
 ...Object.fromEntries(Array.from({length:10},(_,i)=>['slot'+(i+1),{label:'Selecionar mercenário próprio '+(i+1),original:'f'+(i+1),local:'slot',index:i}])),
 prone:{label:'Deitar',original:'p',button:'replica-prone'},
 raise:{label:'Subir uma postura',original:'pageup',stance:'raise'},
 lower:{label:'Descer uma postura',original:'pagedown',stance:'lower'},
 contacts:{label:'Percorrer contactos visíveis próprios',original:'e',local:'contacts'},
 look:{label:'Olhar na direção escolhida (combate)',original:'l',button:'replica-look'}

});
for(const action of Object.values(actions))Object.freeze(action);
export const defaults=()=>Object.fromEntries(Object.entries(actions).map(([id,a])=>[id,a.original]));
// Reserve original actions that the replica has not exposed yet. In particular,
// Delete/End/minus and equals have context-sensitive original overlay semantics.
// Shift+J is an original window action; do not silently steal it.
const choices=Object.freeze([...new Set([...Object.values(defaults()),'q',...Array.from('abcdefghiklmnopqrstuvwxyz',k=>'shift+'+k)])]);
export const availableKeys=()=>[...choices];
export function bindingForEvent(e){
 if(e.ctrlKey||e.altKey||e.metaKey||e.isComposing||e.getModifierState?.('AltGraph'))return null;
 // Match the native SDL unmodified physical Equals key on non-US layouts.
 const key=!e.shiftKey&&e.code==='Equal'?'=':e.key===' '||e.key==='Spacebar'?'space':String(e.key).toLowerCase();
 const candidate=(e.shiftKey?'shift+':'')+key;
 return choices.includes(candidate)?candidate:null;
}
export function normalizeBindings(value){
 if(!value||typeof value!=='object'||Array.isArray(value))return defaults();
 const ids=Object.keys(actions);
 // Earlier 5/6/7-action profiles migrate without discarding remaps.
 const twentyThree=ids.filter(id=>id!=='look'),twentyTwo=twentyThree.filter(id=>id!=='contacts'),twenty=twentyTwo.filter(id=>!actions[id].stance),nineteen=twenty.filter(id=>id!=='prone'),seven=nineteen.filter(id=>!actions[id].local),six=seven.filter(id=>id!=='cover'),five=six.filter(id=>id!=='sight');
 const exact=keys=>Object.keys(value).length===keys.length&&keys.every(id=>Object.hasOwn(value,id));
 const normalized=[five,six,seven,nineteen,twenty,twentyTwo,twentyThree].some(exact)?{...defaults(),...value}:value;
 if(Object.keys(normalized).length!==ids.length||ids.some(id=>!Object.hasOwn(normalized,id)||!choices.includes(normalized[id]))||new Set(ids.map(id=>normalized[id])).size!==ids.length)return defaults();
 return Object.fromEntries(ids.map(id=>[id,normalized[id]]));
}
export function loadBindings(storage,account){
 try{return normalizeBindings(JSON.parse(storage.getItem('sc13-shortcuts:v1:'+account)));}
 catch{return defaults();}
}
export function saveBindings(storage,account,value){
 const normalized=normalizeBindings(value);
 if(!value||Object.keys(value).length!==Object.keys(actions).length||Object.keys(actions).some(id=>!Object.hasOwn(value,id)||normalized[id]!==value[id]))return false;
 try{storage.setItem('sc13-shortcuts:v1:'+account,JSON.stringify(normalized));return true;}catch{return false;}
}
export const labelForKey=k=>k==='end'?'End':k==='delete'?'Delete':k==='space'?'Espaço':k==='pageup'?'Page Up':k==='pagedown'?'Page Down':k.startsWith('shift+')?'Shift + '+k.slice(6).toUpperCase():k.toUpperCase();
export function bindingConflict(bindings,action,key){return Object.keys(actions).find(a=>a!==action&&bindings[a]===key)??null;}
export function actionForEvent(bindings,e,{overlayHeld=false,editing=false}={}){
 if(editing||e.repeat||overlayHeld)return null;
 const key=bindingForEvent(e);
 return key?Object.keys(actions).find(id=>bindings[id]===key)??null:null;
}
