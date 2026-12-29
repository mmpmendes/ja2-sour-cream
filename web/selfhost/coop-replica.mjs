import {actions as shortcutActions,defaults as shortcutDefaults,availableKeys,loadBindings,saveBindings,labelForKey,bindingConflict,actionForEvent,bindingForEvent} from '/coop/shortcuts.mjs';
import {applyProjection,encodeFrame,encodeColourOverlayFrame,validateSightRanges,localPathTiles,decodeHex,decodeNoise,validateObservation,encodeObservationFrame,planTeamWalk,peacefulLookGrid} from '/coop/projection.mjs';
import {gameRoot,planFolder,importFolder,importRemote} from '/import.mjs';
const $=id=>document.getElementById(id);
const campaign=location.pathname.split('/').at(-1);
const itemLabels=new Map();
function itemLabel(id){
 if(!id)return 'Vazio';
 if(itemLabels.has(id))return itemLabels.get(id);
 if(typeof Module!=='undefined'&&typeof Module._sc13ReplicaV2ItemName==='function'&&Module._sc13ReplicaV2ItemName(id)){
  const name=Module.sc13ReplicaItemLabel;
  if(typeof name==='string'&&name.trim()&&name.length<=160){itemLabels.set(id,name);return name;}
 }
 return 'Objeto #'+id;
}
const slotLabel=slot=>({0:'Capacete',1:'Colete',2:'Calças',3:'Cabeça 1',4:'Cabeça 2',5:'Mão principal',6:'Mão secundária'})[slot]??('Bolso '+slot);

let shortcutBindings=shortcutDefaults();
let sightViewEnabled=false,coverViewEnabled=false,sightMode="los",sightActive=false,sightKey=null,sightPointer=null,sightRadius=4,sightPacket=null,sightPending=false,sightTicket=0,sightLastFetch=0,sightReceived=0,sightPaintedCentre=null;

let account,ready=false,selected=false,started=false,busy=false,engineReady=null,socket=null,state=null,view=null,profile=null,epoch=null,lastRev=0,frameSeq=0,camera=null,lastDraw=null,frames=0,deltas=0,snapshots=0,resyncs=0,error=null,desired=true,skipNext=false;
let selectedProfile=null,localSector=[9,1,0];
let generation=0,commandEnabled=false,motionEnabled=false,lootEnabled=false,moneyEnabled=false,allPresent=false,commandReady=false,request=null,retry=false,lastCommand=null,dropReply=false;
let requestKey=null;
let teamMode=false,teamWalk=null,teamSelection=new Set();
let lookMode=false,radarOpen=false,radarFrame=null;
let combatActionsEnabled=false,realtimeWaitEnabled=false,doorActionEnabled=false,containerActionEnabled=false,containerPickupEnabled=false,containerCombatPickupEnabled=false,roomViewEnabled=false,gameAimEnabled=false,pathStopEnabled=false,stealthEnabled=false,aidEnabled=false,realtimeAidEnabled=false,withdrawalEnabled=false,npcEnabled=false,realtimeNpcEnabled=false,npcStoryEnabled=false,rpcEnabled=false,rpcSalaryEnabled=false,npcBusy=false,commandBusy=false,npcView=null,npcChoiceRequest=null,surrenderView=null,undergroundEnabled=false,exitOffers=[],hostile=false,round=null,world=0;
let observationSlots=[],observeSlot=0,observedFrame=null,observeCamera=null,observeSector=null,observeTicket=0,observePending=false;
// Only the currently authenticated player's previously observed doors. Never
// merge another account's observed perspective into this memory.
const doorMemory=new Map();
const roomMemory=new Map();
const shownFrame=()=>observeSlot?observedFrame:state;
const shownCamera=()=>observeSlot?observeCamera:camera;
// Original radar rendered from the current local, admitted replica only.
function radarAvailable(){return sightViewEnabled&&shownFrame()?.sector?.[2]===0&&typeof Module!=='undefined'&&typeof Module._sc13ReplicaV2RadarDraw==='function'&&typeof Module._sc13ReplicaV2RadarPan==='function';}
function radarControls(){
 const available=radarAvailable(),button=$('replica-radar-toggle'),radar=$('replica-radar');
 button.hidden=!available;button.disabled=!available;button.setAttribute('aria-pressed',String(available&&radarOpen));
 radar.hidden=!available||!radarOpen;
 if(radar.hidden){radarFrame=null;radar.getContext('2d').clearRect(0,0,radar.width,radar.height);}
}
function paintRadar(){
 radarControls();if(!radarOpen||!radarAvailable())return;
 const radar=$('replica-radar'),ctx=radar.getContext('2d');
 radarFrame=null;ctx.clearRect(0,0,radar.width,radar.height);
 if(Module._sc13ReplicaV2RadarDraw()!==1){radar.hidden=true;return;}
 const [x,y,w,h]=Module.sc13ReplicaRadarRect??[],src=Module.canvas;
 if(![x,y,w,h].every(Number.isInteger)||x<0||y<0||w!==88||h!==44||x+w>src.width||y+h>src.height){radar.hidden=true;return;}
 ctx.imageSmoothingEnabled=false;ctx.drawImage(src,x,y,w,h,0,0,radar.width,radar.height);
 radarFrame={epoch,generation,rev:shownFrame().rev,sector:shownFrame().sector.join(','),observed:observeSlot,seq:lastDraw?.seq};
}

const canAct=()=>!observeSlot&&!npcBusy&&!commandBusy&&commandEnabled&&allPresent&&commandReady&&state&&socket?.readyState===WebSocket.OPEN&&!request&&(!hostile||combatActionsEnabled&&(!round||round.owner===view));
const canNpcContact=()=>npcEnabled&&(!hostile||realtimeNpcEnabled&&!round);
const turnKey=()=>round?{turnEncounter:round.encounter,turnRound:round.round,turnIndex:round.index,turnGeneration:generation,turnInterrupt:round.interrupt}:{turnGeneration:generation};
function queueLocomotion(action,override={}){if(!canAct())return;
 if(!hostile&&state?.actors.some(a=>a.id===selectedProfile&&a.owner===view&&a.level===1)){
  // Peaceful movement remains on this roof and is necessary to reach a legal descent edge.
  if(action==='walk')queueCommand('roof-walk',{...override,turnGeneration:generation});return;
 }
 queueCommand(hostile?(round?"combat-":"battle-")+action:action,{...override,...(hostile?turnKey():{})});}
// Group movement is deliberately sequential: each actor receives a normal,
// durable authorized command. A new combat turn, disconnected player,
// changed roster, failed path or visible hostile stops the remaining orders.
const teamContact=()=>state?.actors.some(a=>a.owner===0&&a.team!==0&&a.team!==3&&a.team!==4);
const teamAvailable=()=>state?.v===2&&state.sector?.[2]===0&&state.privates.length>=2&&motionEnabled&&combatActionsEnabled&&!round&&!observeSlot&&!teamContact();
const selectableTeamMember=id=>state?.actors.some(a=>a.id===id&&a.owner===view&&a.level===0)&&state.privates?.some(p=>p.profile===id&&p.life>=15&&p.condition?.available&&!p.condition.servicing&&!p.condition.collapsed);
function refreshTeamSelection(){
 if(!teamMode)return;
 for(const id of teamSelection)if(!selectableTeamMember(id))teamSelection.delete(id);
 $('replica-team-status').textContent=teamSelection.size+' selecionados · toca nos mercenários para ajustar; escolhe o destino no mapa.';
 squadCards(state.privates);commandPanel();
}
function selectTeamAll(){
 if(!teamAvailable()||!canAct()||teamWalk)return;
 teamMode=true;teamSelection=new Set(state.privates.map(p=>p.profile).filter(selectableTeamMember));refreshTeamSelection();
}
function toggleTeamMember(id){
 if(!teamAvailable()||!canAct()||teamWalk||!selectableTeamMember(id))return;
 if(!teamMode){teamMode=true;teamSelection=new Set(selectableTeamMember(selectedProfile)?[selectedProfile]:[]);if(id!==selectedProfile)teamSelection.add(id);}
 else if(teamSelection.has(id))teamSelection.delete(id);else teamSelection.add(id);
 refreshTeamSelection();
}
function stopTeamWalk(reason){
 if(!teamWalk&&!teamMode)return;
 teamMode=false;teamWalk=null;teamSelection.clear();
 if(state?.v===2)squadCards(state.privates);
 $('replica-team-status').textContent=reason;
}
function startTeamWalk(grid){
 if(!teamAvailable()||!canAct()||teamWalk)return;
 const ids=[...teamSelection],anchor=teamSelection.has(selectedProfile)?selectedProfile:ids[0];
 const moves=planTeamWalk(state,view,anchor,grid,ids);
 if(!moves){$('replica-team-status').textContent=ids.length<2?'Seleciona pelo menos dois mercenários próprios.':'Junta a equipa e escolhe uma zona livre.';return;}
 teamMode=false;teamSelection.clear();teamWalk={moves,roster:state.privates.map(p=>p.profile).sort((a,b)=>a-b).join(','),index:0,pending:null,confirmedAt:0,epoch,sector:state.sector.join(','),world,hostile};squadCards(state.privates);
 advanceTeamWalk();commandPanel();
}
function advanceTeamWalk(){
 const batch=teamWalk;if(!batch){if(teamMode&&(!teamAvailable()||!allPresent||npcBusy||npcView?.active||surrenderView))stopTeamWalk('Seleção da equipa cancelada: situação alterada.');return;}
 if(!teamAvailable()||!allPresent||npcBusy||npcView?.active||surrenderView||epoch!==batch.epoch||world!==batch.world||hostile!==batch.hostile||state?.sector.join(',')!==batch.sector||
    state.privates.map(p=>p.profile).sort((a,b)=>a-b).join(',')!==batch.roster||batch.moves.some(m=>!state.privates.some(p=>p.profile===m.actor&&p.life===m.life&&p.condition?.bleeding===m.bleeding&&!p.condition.collapsed))){
  stopTeamWalk('Deslocação restante cancelada: situação alterada.');return;
 }
 const current=batch.moves[batch.index];
 if(batch.pending){
  if(request)return;
  if(lastCommand?.requestId!==batch.pending||lastCommand.result!=='applied'||lastCommand.outcome&&lastCommand.outcome!=='complete'){
   stopTeamWalk('Deslocação restante cancelada: caminho interrompido.');return;
  }
  const pos=state.actors.find(a=>a.id===current.actor&&a.owner===view);
  if(pos?.grid!==current.grid){
   if(!batch.confirmedAt)batch.confirmedAt=Date.now();
   if(Date.now()-batch.confirmedAt>2000)stopTeamWalk('Deslocação restante cancelada: posição não confirmada.');
   return;
  }
  batch.index++;batch.pending=null;batch.confirmedAt=0;
 }
 if(batch.index===batch.moves.length){stopTeamWalk('Equipa deslocada.');return;}
 if(!canAct())return;
 const next=batch.moves[batch.index],actor=state.actors.find(a=>a.id===next.actor&&a.owner===view),p=state.privates.find(p=>p.profile===next.actor);
 if(actor?.grid!==next.from||!p?.condition?.available||p.condition.servicing||state.actors.some(a=>a.grid===next.grid)){
  stopTeamWalk('Deslocação restante cancelada: destino ou mercenário indisponível.');return;
 }
 queueCommand(hostile?'battle-walk':'walk',{actor:next.actor,grid:next.grid,...(hostile?turnKey():{})},true);
 if(request){batch.pending=request.requestId;$('replica-team-status').textContent='A deslocar equipa '+(batch.index+1)+'/'+batch.moves.length+'…';}
 else stopTeamWalk('Deslocação restante cancelada.');
}
function rememberRequest(){
 if(!requestKey)return;
 try{if(request)sessionStorage.setItem(requestKey,JSON.stringify(request));else sessionStorage.removeItem(requestKey);}catch{}
}
let doorApproachCache=null;
function doorApproachFor(actor,door){
 if(!actor||!door||observeSlot||sightActive||state?.sector?.[2]!==0||
    lastDraw?.epoch!==epoch||lastDraw?.generation!==generation||lastDraw?.rev!==state.rev||lastDraw?.selected!==actor.id||lastDraw?.observed!==0||
    typeof Module._sc13ReplicaV2DoorApproach!=='function')return -1;
 const key=[epoch,generation,state.rev,actor.id,actor.grid,door.id,door.open].join(':');
 if(doorApproachCache?.key===key)return doorApproachCache.grid;
 const grid=Module._sc13ReplicaV2DoorApproach(actor.id,door.id);
 doorApproachCache={key,grid};return grid;
}
let containerApproachCache=null;
function containerApproachFor(actor,container){
 if(!actor||!container||container.open||observeSlot||sightActive||state?.sector?.[2]!==0||
    lastDraw?.epoch!==epoch||lastDraw?.generation!==generation||lastDraw?.rev!==state.rev||lastDraw?.selected!==actor.id||lastDraw?.observed!==0||
    typeof Module._sc13ReplicaV2ContainerApproach!=='function')return -1;
 const key=[epoch,generation,state.rev,actor.id,actor.grid,container.id].join(':');
 if(containerApproachCache?.key===key)return containerApproachCache.grid;
 const grid=Module._sc13ReplicaV2ContainerApproach(actor.id,container.id);
 containerApproachCache={key,grid};return grid;
}
const commandPanel=()=>{
 $('replica-commands').hidden=!commandEnabled||!!observeSlot; $('replica-observe').disabled=!!request||!!teamWalk;
 const active=canAct()&&!teamWalk&&!teamMode;
 const sightButton=$('replica-sight');sightButton.hidden=!sightViewEnabled||!!observeSlot||state?.sector?.[2]!==0;sightButton.disabled=!sightAvailable();sightButton.setAttribute('aria-pressed',String(sightActive&&sightMode==='los'));sightButton.textContent='Linha de visão ('+labelForKey(shortcutBindings.sight)+')';
 const coverButton=$('replica-cover');coverButton.hidden=!coverViewEnabled||!!observeSlot||state?.sector?.[2]!==0;coverButton.disabled=!sightAvailable('cover');coverButton.setAttribute('aria-pressed',String(sightActive&&sightMode==='cover'));coverButton.textContent='Cobertura ('+labelForKey(shortcutBindings.cover)+')';
 const pathButton=$('replica-path');pathButton.hidden=!sightViewEnabled||!roomViewEnabled||!!observeSlot||state?.sector?.[2]!==0||typeof Module._sc13ReplicaV2KnownPath!=='function';pathButton.disabled=!sightAvailable('path');pathButton.setAttribute('aria-pressed',String(sightActive&&sightMode==='path'));
 $('replica-sight-status').hidden=!sightActive;radarControls();

 const teamBtn=$('replica-team-walk'),teamCancel=$('replica-team-cancel');
 teamBtn.hidden=!teamAvailable();teamBtn.disabled=!(canAct()&&!teamWalk&&teamAvailable());teamBtn.setAttribute('aria-pressed',String(teamMode));
 teamBtn.textContent=(teamMode?'Selecionar todos':'Mover equipa')+' ('+labelForKey(shortcutBindings.team)+')';
 teamCancel.hidden=!teamWalk&&!teamMode;teamCancel.disabled=!teamWalk&&!teamMode;

 $("replica-end-turn").hidden=!hostile||!round;$("replica-end-turn").disabled=!(active&&round?.owner===view);$("replica-end-turn").textContent=round?.interrupt?"Terminar interrupção":"Terminar turno";
 $("replica-turn").textContent=round?`Ronda ${round.round} · ${round.owner===view?"O teu turno":round.owner?"Turno do aliado":"Turno inimigo"}`:hostile?"Combate em tempo real":"";
 const personal=state?.privates?.find(p=>p.profile===selectedProfile),condition=personal?.condition;
 const roofActor=state?.actors.find(a=>a.id===selectedProfile&&a.owner===view),roof=$('replica-roof-climb');
 const elevated=roofActor?.level===1;
 roof.hidden=!(roofActor&&condition&&'roofGrid' in condition&&state?.sector?.[2]===0&&!observeSlot);
 roof.textContent=elevated?'Descer do telhado':'Subir ao telhado';
 roof.disabled=!(active&&!round?.interrupt&&condition?.available&&!condition.servicing&&condition.roofGrid>=0&&condition.roofCost>0&&personal.ap>=condition.roofCost);
 roof.title=roof.disabled?'Sem passagem original disponível.':`Custo original: ${condition.roofCost} PA`;
 const stealth=$('replica-stealth');stealth.hidden=!(stealthEnabled&&hostile&&typeof condition?.stealth==='boolean');stealth.disabled=!(active&&condition?.available&&!condition.servicing&&(!round||personal.ap>0));stealth.setAttribute('aria-pressed',String(condition?.stealth===true));stealth.textContent=condition?.stealth?'Modo furtivo: ligado':'Modo furtivo: desligado';
 const look=$('replica-look');look.hidden=!(combatActionsEnabled&&!observeSlot);if(!active||look.hidden||sightActive)lookMode=false;look.disabled=!(active&&combatActionsEnabled&&condition?.available&&!condition.servicing);look.setAttribute('aria-pressed',String(lookMode));look.textContent=(lookMode?'Escolher direção':'Olhar')+' ('+labelForKey(shortcutBindings.look)+')';
 const battleWait=$("replica-battle-wait");battleWait.hidden=!(realtimeWaitEnabled&&hostile&&!round);battleWait.disabled=!(active&&condition?.available&&!condition.servicing);
 const doorSelect=$('replica-door'),doorButton=$('replica-door-use'),doorActor=state?.actors.find(a=>a.id===selectedProfile&&a.owner===view),doors=(state?.doors??[]).filter(d=>doorActor&&doorActor.level===0&&Math.abs(d.id%160-doorActor.grid%160)<=2&&Math.abs(Math.floor(d.id/160)-Math.floor(doorActor.grid/160))<=2);
 const doorOptions=doors.map(d=>d.id+':'+Number(d.open)).join(',');if(doorSelect.dataset.options!==doorOptions){const prior=doorSelect.value;doorSelect.replaceChildren(...doors.map(d=>new Option('Porta '+d.id+' · '+(d.open?'aberta':'fechada'),String(d.id))));doorSelect.dataset.options=doorOptions;if(doors.some(d=>String(d.id)===prior))doorSelect.value=prior;}
 const currentDoor=doors.find(d=>d.id===Number(doorSelect.value)),doorGrid=doorApproachFor(doorActor,currentDoor);
 $('replica-door-label').hidden=!(doorActionEnabled&&hostile&&doors.length);
 doorButton.disabled=!(active&&condition?.available&&!condition.servicing&&currentDoor&&doorGrid>=0);
 doorButton.textContent=doorGrid<0?'Aproximação indisponível':doorGrid!==doorActor?.grid?'Aproximar':currentDoor?.open?'Fechar':'Tentar abrir';
 doorButton.title=doorGrid<0?'Escolhe uma posição próxima e observada.':doorGrid!==doorActor?.grid?'Deslocação normal até à posição de interação; não abre a porta automaticamente.':'Interação validada pelo motor original.';
 const containerSelect=$('replica-container'),containerButton=$('replica-container-use'),containerActor=state?.actors.find(a=>a.id===selectedProfile&&a.owner===view);
 const containers=(state?.containers??[]).filter(b=>containerActor&&containerActor.level===0&&Math.abs(b.id%160-containerActor.grid%160)<=1&&Math.abs(Math.floor(b.id/160)-Math.floor(containerActor.grid/160))<=1);
 const containerOptions=containers.map(b=>b.id+':'+Number(b.open)).join(',');if(containerSelect.dataset.options!==containerOptions){const prior=containerSelect.value;containerSelect.replaceChildren(...containers.map(b=>new Option('Recipiente '+b.id+' · '+(b.open?'aberto':'fechado'),String(b.id))));containerSelect.dataset.options=containerOptions;if(containers.some(b=>String(b.id)===prior))containerSelect.value=prior;}
 const currentContainer=containers.find(b=>b.id===Number(containerSelect.value)),containerGrid=containerApproachFor(containerActor,currentContainer);
 $('replica-container-label').hidden=!(containerActionEnabled&&containers.length&&!observeSlot);
 containerButton.disabled=!(active&&condition?.available&&!condition.servicing&&currentContainer&&!currentContainer.open&&containerGrid===containerActor?.grid&&(!round||personal.ap>=3));
 containerButton.textContent=currentContainer?.open?'Já aberto':containerGrid<0?'Aproximação indisponível':'Tentar abrir';
 containerButton.title='Abertura adjacente, validada pelo motor original. Recipientes fechados com fechadura/armadilha exigem interação própria.';
 const contents=(state?.containerItems??[]).filter(i=>currentContainer?.open&&i.grid===currentContainer.id),itemSelect=$('replica-container-item'),pickupButton=$('replica-container-pickup');
 const itemOptions=contents.map(i=>i.id+':'+i.item).join(',');if(itemSelect.dataset.options!==itemOptions){const prior=itemSelect.value;itemSelect.replaceChildren(...contents.map(i=>new Option(itemLabel(i.item),String(i.id))));itemSelect.dataset.options=itemOptions;if(contents.some(i=>String(i.id)===prior))itemSelect.value=prior;}
 const selectedItem=contents.find(i=>i.id===Number(itemSelect.value)),currentAck=lastDraw?.epoch===epoch&&lastDraw?.generation===generation&&lastDraw?.rev===state?.rev&&lastDraw?.selected===containerActor?.id&&lastDraw?.observed===0;
 const pickupPhase=!hostile||containerCombatPickupEnabled&&round?.owner===view&&!round.interrupt&&personal?.ap>=3;
 const availablePocket=Array.from({length:8},(_,i)=>i+11).some(slot=>!personal?.inventory?.some(o=>o.slot===slot));
 $('replica-container-item-label').hidden=!(containerPickupEnabled&&(!hostile||containerCombatPickupEnabled&&round)&&contents.length&&!observeSlot);
 pickupButton.disabled=!(active&&pickupPhase&&currentAck&&condition?.available&&!condition.servicing&&selectedItem&&availablePocket&&!personal?.inventory?.some(o=>o.item===selectedItem.item));
 pickupButton.title='Recolher objeto visível para um bolso compatível escolhido pelo jogo original.';
 const stopPath=$('replica-stop-path');stopPath.hidden=!(pathStopEnabled&&hostile&&condition?.pausedMove);stopPath.disabled=!(active&&round?.owner===view&&!round.interrupt&&condition?.pausedMove);
 const equipment=$('replica-equip'),oldEquipment=equipment.value,inventory=personal?.inventory??[],held=inventory.find(x=>x.slot===5);const items=Array.from({length:13},(_,i)=>i+6).map(slot=>inventory.find(x=>x.slot===slot)??{slot,item:0,count:0}).filter(x=>x.count===1||x.count===0&&held);
 const equipOptions=items.map(x=>`${x.slot}:${x.item}`);if(equipment.dataset.items!==equipOptions.join(',')){equipment.replaceChildren(...items.map(x=>new Option(`${slotLabel(x.slot)} · ${itemLabel(x.item)}`,String(x.slot))));equipment.dataset.items=equipOptions.join(',');if(items.some(x=>String(x.slot)===oldEquipment))equipment.value=oldEquipment;}
 $('replica-equip-label').hidden=!hostile||!combatActionsEnabled;$('replica-equip-use').disabled=!(active&&(!round||round.owner===view)&&items.length);
 const reload=$('replica-reload');reload.hidden=!hostile||!combatActionsEnabled||!condition||condition.gameRounds<0;reload.disabled=!(active&&condition&&condition.gameRounds===0&&condition.reloadPocket>=6&&condition.reloadCost>0&&(!round||condition.available&&personal.ap>=condition.reloadCost));$('replica-reload-status').textContent=condition&&condition.gameRounds>=0?`Munições: ${condition.gameRounds}${condition.reloadPocket>=6&&round?' · Recarregar: '+condition.reloadCost+' AP':''}`:'';
 const aidSelect=$('replica-aid'),oldAid=aidSelect.value,allies=state?.actors.filter(t=>!elevated&&t.owner>0&&t.team===0&&t.level===0)??[];
 const allyIds=selectedProfile+':'+allies.map(t=>t.id).join(',');if(aidSelect.dataset.allyIds!==allyIds){aidSelect.replaceChildren(...allies.map(t=>new Option(decodeHex(t.name)+(t.id===selectedProfile?' (o próprio)':''),String(t.id))));aidSelect.dataset.allyIds=allyIds;if(allies.some(t=>String(t.id)===oldAid))aidSelect.value=oldAid;}
 $('replica-retreat-label').hidden=!withdrawalEnabled||!hostile;$('replica-retreat').disabled=!(active&&!elevated&&(!round||round.owner===view&&!round.interrupt));
 const aidButton=$('replica-aid-use'),aidReason=!condition?'':condition.servicing?'Tratamento em curso.':!condition.available?'Mercenário indisponível neste turno.':!condition.aidKit?'Estojo indisponível para iniciar novos primeiros socorros.':round&&personal.ap<condition.aidCost?`AP insuficientes: são necessários ${condition.aidCost} (${personal.ap} disponíveis).`:round?`Custo inicial: ${condition.aidCost} AP. O motor valida a assistência ao aliado.`:'Tratamento original em tempo real.';
 $('replica-aid-label').hidden=!aidEnabled||!hostile||(!round&&!realtimeAidEnabled);aidButton.disabled=!(active&&(round?round.owner===view:realtimeAidEnabled)&&allies.length&&(!condition||condition.available&&condition.aidKit&&(!round||personal.ap>=condition.aidCost)));aidButton.title=aidReason;$('replica-aid-status').textContent=aidReason;const aidCancel=$('replica-aid-cancel');aidCancel.hidden=!condition?.servicing;aidCancel.disabled=!(active&&round?.owner===view&&condition?.servicing);
 const contactSelect=$('replica-contact'),oldContact=contactSelect.value,contacts=state?.actors.filter(t=>t.owner===0&&t.team!==0&&t.team!==3&&t.level===0)??[];
 const contactIds=contacts.map(t=>t.id).join(',');if(contactSelect.dataset.contacts!==contactIds){contactSelect.replaceChildren(...contacts.map(t=>new Option(`Contacto ${t.id-1000}`,String(t.id))));contactSelect.dataset.contacts=contactIds;if(contacts.some(t=>String(t.id)===oldContact))contactSelect.value=oldContact;}
 $('replica-contact-label').hidden=!hostile||!round||!combatActionsEnabled;
 $('replica-contact-use').disabled=!(active&&round?.owner===view&&contacts.length);
 $('replica-game-aim-label').hidden=!gameAimEnabled; $('replica-game-aim').disabled=$('replica-contact-use').disabled;
 const npcSelect=$('replica-npc'),oldNpc=npcSelect.value,npcContacts=state?.actors.filter(t=>t.owner===0&&t.team===4&&t.level===0)??[];
 const npcIds=npcContacts.map(t=>`${t.id}:${t.name}`).join(',');if(npcSelect.dataset.npcs!==npcIds){npcSelect.replaceChildren(...npcContacts.map(t=>new Option(t.name==='436f6e74616374'?`NPC ${t.id-1000}`:decodeHex(t.name),String(t.id))));npcSelect.dataset.npcs=npcIds;if(npcContacts.some(t=>String(t.id)===oldNpc))npcSelect.value=oldNpc;}
 $('replica-npc-label').hidden=!canNpcContact()||!!observeSlot;$('replica-npc-talk').disabled=!(active&&canNpcContact()&&npcContacts.length);$('replica-npc-letter').disabled=!(active&&canNpcContact()&&npcContacts.length&&inventory.some(i=>i.item===227&&i.count===1));
 $('replica-npc-wait').hidden=!npcStoryEnabled;$('replica-npc-wait').disabled=!(active&&!hostile&&npcStoryEnabled&&npcContacts.length);$('replica-idle-wait').hidden=!npcStoryEnabled;$('replica-idle-wait').disabled=!(active&&!hostile&&npcStoryEnabled);
 $('replica-surrender').hidden=!surrenderView;
 $('replica-surrender-status').textContent=surrenderView?.canVote?'O inimigo propõe a rendição. Só é aceite por unanimidade dos participantes; se for aceite, as equipas presentes serão capturadas.':'A aguardar a decisão dos participantes do combate.';
 for(const btn of document.querySelectorAll('[data-surrender-choice]'))btn.disabled=!(surrenderView?.canVote&&allPresent&&!npcChoiceRequest&&!observeSlot);
 $('replica-npc-dialogue').hidden=!npcView?.active||!!observeSlot;
 const salaryOffer=rpcSalaryEnabled&&Number.isInteger(npcView?.salary)&&npcView.salary>0;
 $('replica-npc-subtitle').textContent=salaryOffer?`O mercenário propõe um salário diário de $${npcView.salary}, pago pela tua conta individual. Aceitas?`:(npcView?.subtitle??'');
 for(const btn of document.querySelectorAll('[data-npc-choice]')){
  const choice=Number(btn.dataset.npcChoice),recruit=choice===5, salaryChoice=choice===11||choice===12;
  btn.hidden=salaryOffer?!salaryChoice:salaryChoice||recruit&&!(rpcEnabled&&([57,58,59,60].includes(npcView?.target)||rpcSalaryEnabled&&[61,63,64,66,67,68,69,70,72].includes(npcView?.target)));
  btn.disabled=!(npcView?.active&&allPresent&&!npcChoiceRequest&&!observeSlot&&!btn.hidden&&(choice===8?npcView.talking:npcView.ready));
 }
 const exitSelect=$('replica-exit-grid-options'),oldExit=exitSelect.value,exits=exitOffers.filter(e=>e.actor===selectedProfile);const exitIds=exits.map(e=>e.grid).join(',');
 if(exitSelect.dataset.exits!==exitIds){exitSelect.replaceChildren(...exits.map(e=>new Option(`Saída ${e.grid}`,String(e.grid))));exitSelect.dataset.exits=exitIds;if(exits.some(e=>String(e.grid)===oldExit))exitSelect.value=oldExit;}
 $('replica-exit-grid-label').hidden=!undergroundEnabled||hostile||!!observeSlot;$('replica-exit-grid').disabled=!(active&&!hostile&&exits.length);
 $('replica-crouch').disabled=!active;$('replica-prone').disabled=!active;$('replica-stand').disabled=!active;
 $('replica-loot').hidden=!lootEnabled||hostile;
 $('replica-drop').disabled=!(active&&!hostile&&lootEnabled&&$('replica-drop-pocket').value!=='');
 $('replica-deposit').hidden=!moneyEnabled;
 const cash=state?.privates?.find(p=>p.profile===selectedProfile)?.inventory.find(i=>i.slot===Number($('replica-drop-pocket').value)&&i.item===219);
 $('replica-deposit').disabled=!(active&&!hostile&&moneyEnabled&&cash);
 $('replica-pickup').disabled=!(active&&!hostile&&lootEnabled&&$('replica-ground').value!==''&&$('replica-pickup-pocket').value!=='');
 $('replica-motion').hidden=!motionEnabled;const g=$('replica-grid');$('replica-walk').disabled=!(active&&motionEnabled&&g.value!==''&&Number.isInteger(Number(g.value))&&Number(g.value)>=0&&Number(g.value)<=25599);
 $('replica-retry').hidden=!request||retry||socket?.readyState!==WebSocket.OPEN;
};
function queueCommand(action,override={},teamInternal=false){
 lookMode=false;$('replica-target-hint').hidden=true;
 if(observeSlot||request||!state||!commandEnabled||teamWalk&&!teamInternal)return;
 if(!teamInternal&&teamMode)stopTeamWalk('Seleção da equipa cancelada.');
 request={epoch,requestId:crypto.randomUUID().replaceAll('-',''),rev:state.rev,actor:selectedProfile??profile,action,...override};
 rememberRequest();retry=true;lastCommand=null;$('replica-result').textContent='Pedido por confirmar…';commandPanel();
}
const say=s=>$('replica-status').textContent=s;
const controls=()=>{ $('replica-folder').disabled=!ready||started||busy;$('replica-server').disabled=!ready||started||busy;$('replica-start').disabled=!ready||!selected||started||busy; };
function fail(e){error=String(e);say(error);$('replica-stage').hidden=true;}
const identity=await fetch('/api/auth/session',{cache:'no-store'});if(!identity.ok)throw Error('Sessão inválida');
account=(await identity.json()).id;
shortcutBindings=loadBindings(localStorage,account);
const shortcutPanel=$('replica-shortcuts'),shortcutStatus=$('replica-shortcut-status');
function syncShortcutFields(){
 for(const [id,a] of Object.entries(shortcutActions)){
  const binding=shortcutBindings[id],key=labelForKey(binding);
  $('shortcut-'+id).value=binding;
  if(a.button){
   $(a.button).title=a.label+' ('+key+')';
   $(a.button).setAttribute('aria-keyshortcuts',binding.startsWith('shift+')?'Shift+'+binding.slice(6).toUpperCase():binding.toUpperCase());
  }
 }
 if(state){squadCards(state.privates??[]);commandPanel();}
}
for(const [id,a] of Object.entries(shortcutActions)){
 const label=document.createElement('label'),select=document.createElement('select');
 label.textContent=a.label;select.id='shortcut-'+id;select.setAttribute('aria-label',a.label);
 for(const key of availableKeys())select.add(new Option(labelForKey(key),key));
 select.addEventListener('change',()=>{
  const key=select.value,conflict=bindingConflict(shortcutBindings,id,key);
  if(conflict){shortcutStatus.textContent='Conflito: '+labelForKey(key)+' já está atribuído a '+shortcutActions[conflict].label+'.';syncShortcutFields();return;}
  const next={...shortcutBindings,[id]:key};
  if(!saveBindings(localStorage,account,next)){shortcutStatus.textContent='Não foi possível guardar a configuração.';syncShortcutFields();return;}
  stopSight();shortcutBindings=next;syncShortcutFields();shortcutStatus.textContent='Atalho guardado neste browser.';
 });
 label.append(select);$('replica-shortcut-fields').append(label);
}
$('replica-shortcut-reset').addEventListener('click',()=>{
 const next=shortcutDefaults();
 if(!saveBindings(localStorage,account,next)){shortcutStatus.textContent='Não foi possível guardar a configuração.';return;}
 stopSight();shortcutBindings=next;syncShortcutFields();shortcutStatus.textContent='Atalhos originais restaurados.';
});
syncShortcutFields();shortcutPanel.hidden=false;

requestKey='sc13-command:'+account+':'+campaign;
try{
 const saved=JSON.parse(sessionStorage.getItem(requestKey)||'null');
 if(saved&&/^[0-9a-f]{32}$/.test(saved.requestId)&&Number.isSafeInteger(saved.epoch)&&saved.epoch>0&&
    Number.isSafeInteger(saved.rev)&&saved.rev>0&&Number.isInteger(saved.actor)&&saved.actor>=0&&saved.actor<200&&
    (['crouch','prone','stand','combat-crouch','combat-prone','combat-stand','battle-crouch','battle-prone','battle-stand','battle-wait','end-turn','combat-contact','combat-equip','battle-equip','combat-reload','battle-reload','combat-aid','battle-aid','combat-aid-cancel','combat-stop-path','combat-stealth-on','combat-stealth-off','battle-stealth-on','battle-stealth-off','combat-retreat','battle-retreat','npc-talk','npc-letter','npc-wait','exit-grid'].includes(saved.action)||['walk','combat-walk','battle-walk','look','combat-look','battle-look','combat-door-open','combat-door-close','battle-door-open','battle-door-close','container-open','battle-container-open','combat-container-open'].includes(saved.action)&&Number.isInteger(saved.grid)&&saved.grid>=0&&saved.grid<=25599||['container-pickup','combat-container-pickup'].includes(saved.action)&&Number.isInteger(saved.grid)&&saved.grid>=0&&saved.grid<=25599&&Number.isInteger(saved.groundId)&&saved.groundId>=0&&saved.groundId<=100000||['drop','pickup','deposit'].includes(saved.action)&&Number.isInteger(saved.pocket)&&saved.pocket>=7&&saved.pocket<=18)){
   request=saved;$('replica-result').textContent='Pedido por confirmar da sessão anterior.';
 }
}catch{}
window.Module={canvas:$('canvas'),noInitialRun:true,webAutosaveMinutes:0,
  locateFile(name){if(!['ja2.js','ja2.wasm','ja2.data'].includes(name))throw Error('Recurso de motor inesperado.');return '/'+name;},
  print(){},printErr(){},onAbort(){fail('Renderizador interrompido.');},
  onRuntimeInitialized(){ready=true;controls();say('Escolhe os dados locais ou do servidor.');},onSaveWritten(){fail('Gravação inesperada no renderizador.');}};
window.addEventListener('unhandledrejection',e=>fail(e.reason));
const script=document.createElement('script');script.src='/ja2.js';script.onerror=()=>fail('Não foi possível carregar o motor.');document.head.append(script);
$('replica-folder').addEventListener('change',async()=>{
 if(!ready||started||busy||!$('replica-folder').files.length)return;
 busy=true;selected=false;controls();
 try{await importFolder(Module.FS,planFolder($('replica-folder').files),(i,n)=>{if(i===n||i%16===0)say(`Ficheiros locais: ${i}/${n}`);});selected=true;say('Dados locais prontos.');}
 catch(e){fail(e);}finally{busy=false;controls();}
});
$('replica-server').addEventListener('click',async()=>{
 if(!ready||started||busy)return;busy=true;selected=false;controls();
 try{await importRemote(Module.FS,{signal:new AbortController().signal,report:x=>say(`Dados: ${x.completed}/${x.count} · ${x.total?Math.round(x.received/x.total*100):0}%`),useCache:true,
   request:(url,opts)=>fetch(url,{...opts,headers:{...(opts?.headers||{}),'X-SourCream-Account':account}})});
   selected=true;say('Dados verificados prontos.');
 }catch(e){fail(e);}finally{busy=false;controls();}
});
function sightAvailable(mode="los"){
 if(state?.actors.some(a=>a.id===selectedProfile&&a.owner===view&&a.level!==0))return false;
 if(mode==="path"&&(!roomViewEnabled||!canAct()||teamMode||typeof Module._sc13ReplicaV2KnownPath!=="function"||typeof Module._sc13ReplicaV2PathGrid!=="function"))return false;
 return sightViewEnabled&&(mode!=="cover"||coverViewEnabled&&typeof Module._sc13ReplicaV2KnownTileCover==="function")&&!observeSlot&&state?.v===2&&state.sector?.[2]===0&&commandReady&&allPresent&&!commandBusy&&!request&&!teamWalk&&!npcBusy&&!npcView?.active&&!surrenderView&&
   socket?.readyState===WebSocket.OPEN&&state.privates.some(p=>p.profile===selectedProfile&&p.life>=15&&!p.condition?.collapsed);
}
function sightMatches(){
 return sightPacket&&sightAvailable(sightMode)&&sightPacket.epoch===epoch&&sightPacket.generation===generation&&sightPacket.rev===state.rev&&sightPacket.profile===selectedProfile&&sightPacket.sector.join(',')===state.sector.join(',');
}
function stopSight(){
 const was=sightActive||sightPacket;sightActive=false;sightKey=null;sightPacket=null;sightPending=false;sightTicket++;sightLastFetch=0;sightPaintedCentre=null;sightMode='los';
 if(was){$('replica-sight-status').hidden=true;$('replica-sight').setAttribute('aria-pressed','false');$('replica-cover').setAttribute('aria-pressed','false');$('replica-path').setAttribute('aria-pressed','false');render();}
}
function beginSight(key=null,mode='los'){
 if(!sightAvailable(mode)||sightActive&&sightMode===mode)return;
 if(sightActive)stopSight();
 lookMode=false;sightActive=true;sightMode=mode;sightKey=key;mapPointer=null;$(mode==='path'?'replica-path':mode==='cover'?'replica-cover':'replica-sight').setAttribute('aria-pressed','true');$('replica-sight-status').hidden=false;
 $('replica-sight-status').textContent=(mode==='path'?'Percurso estimado: aponta para o terreno (Esc para sair)':mode==='cover'?'Cobertura estimada no terreno observado':'Linha de visão no terreno observado')+' · raio '+sightRadius;
 refreshSight();
}
async function refreshSight(){
 if(!sightActive)return;
 if(!sightAvailable(sightMode)){stopSight();return;}
 if(sightPacket&&(!sightMatches()||performance.now()-sightReceived>1800)){sightPacket=null;render();}
 const now=performance.now();if(sightPending||now-sightLastFetch<180||(sightMatches()&&now-sightReceived<1200))return;
 const context={epoch,generation},rev=state.rev,sector=state.sector.join(','),actor=selectedProfile,ticket=++sightTicket;
 sightPending=true;sightLastFetch=now;
 try{
  const path='/api/coop/campaigns/'+campaign+'/sight/'+actor+'?epoch='+context.epoch+'&generation='+context.generation+'&revision='+rev;
  const r=await fetch(path,{cache:'no-store',headers:{'X-SourCream-Account':account,'X-SourCream-Sync':'1'},signal:AbortSignal.timeout(2000)});
  if(ticket!==sightTicket||!sightActive||!sightAvailable(sightMode)||epoch!==context.epoch||generation!==context.generation||state.rev!==rev||state.sector.join(',')!==sector||selectedProfile!==actor)return;
  if(r.status===202)return;
  if(!r.ok){sightPacket=null;render();return;}
  const reply=await r.json();if(ticket!==sightTicket||!sightActive||!sightAvailable(sightMode)||epoch!==context.epoch||generation!==context.generation||state.rev!==rev||selectedProfile!==actor)return;
  sightPacket=validateSightRanges(state,view,selectedProfile,context,reply);sightReceived=performance.now();render();
 }catch{if(ticket===sightTicket){sightPacket=null;render();}}finally{if(ticket===sightTicket)sightPending=false;}
}
function sightCentre(){
 const actor=state?.actors.find(a=>a.owner===view&&a.id===selectedProfile);
 if(!sightPointer)return sightKey?null:actor?.grid??null;
 const c=$('canvas'),r=c.getBoundingClientRect();
 const x=Math.floor((sightPointer.x-r.left)*c.width/r.width),y=Math.floor((sightPointer.y-r.top)*c.height/r.height);
 if(x<0||y<0||x>=c.width||y>=c.height)return null;
 const grid=Module._sc13ReplicaV2Grid(x,y);return grid<0?null:grid;
}
function draw(){
 const frame=shownFrame(),pos=shownCamera();if(!frame||!pos)return;
 if((frame.v===2||frame.v===3)&&JSON.stringify(frame.sector)!==JSON.stringify(localSector)){
   if(typeof Module._sc13ReplicaV2Sector!=='function'||Module._sc13ReplicaV2Sector(...frame.sector)!==1)throw Error('Mapa local indisponível.');
   localSector=[...frame.sector];
 }
 let seq=++frameSeq;const fs=Module.FS;
 const key=JSON.stringify(frame.sector),known=[];
 if(!observeSlot&&Array.isArray(frame.doors)){
   const memory=doorMemory.get(key)??new Map();
   for(const d of frame.doors){memory.delete(d.id);memory.set(d.id,d.open);}
   while(memory.size>256)memory.delete(memory.keys().next().value);
   doorMemory.set(key,memory);
   known.push(...[...memory.entries()].map(([id,open])=>({id,open})));
 }
 let knownRooms=null;
 if(!observeSlot&&Array.isArray(frame.rooms)){
   const memory=roomMemory.get(key)??new Set();
   for(const room of frame.rooms)memory.add(room);
   roomMemory.set(key,memory);knownRooms=[...memory].sort((a,b)=>a-b);
 }
 const observeRooms=!!observeSlot&&roomViewEnabled&&frame.sector[2]===0;
 const drawFrame=encoded=>{
  fs.writeFile('/sc13-v2-frame',encoded);
  if(Module._sc13ReplicaV2Draw()!==1)throw Error('Motor de apresentação indisponível.');
  if(fs.analyzePath('/sc13-v2-error').exists)throw Error(fs.readFile('/sc13-v2-error',{encoding:'utf8'}));
 };
 const localAlreadyCurrent=lastDraw?.rev===frame.rev&&lastDraw?.selected===selectedProfile&&lastDraw?.observed===0&&lastDraw?.x===pos.x&&lastDraw?.y===pos.y;
 const base=()=>drawFrame(observeSlot?encodeObservationFrame(frame,observeSlot,seq,pos.x,pos.y,observeRooms):encodeFrame(frame,profile,view,seq,pos.x,pos.y,selectedProfile??profile,known,knownRooms));
 const isPath=sightMode==='path',isCover=sightMode==='cover',willDrawSight=sightActive&&sightMatches()&&typeof Module._sc13ReplicaV2KnownTileSight==='function'&&(!isCover||typeof Module._sc13ReplicaV2KnownTileCover==='function');
 let drewBase=false,drawnSight=[],pathAP=null;
 if(!willDrawSight||!localAlreadyCurrent||isCover){base();drewBase=true;}
 if(willDrawSight){
  const centre=sightCentre();sightPaintedCentre=centre;
  if(centre!==null){
   const cx=centre%160,cy=Math.floor(centre/160);
   if(isPath){
    const origin=sightPacket.center;
    // Query only a bounded local path, with no request to the authoritative engine.
    if(sightPointer&&sightPacket.cells.some(c=>c.grid===centre)&&Math.abs(centre%160-origin%160)<=sightRadius&&Math.abs(Math.floor(centre/160)-Math.floor(origin/160))<=sightRadius){
     const own=state.privates.find(p=>p.profile===selectedProfile);
     const count=Module._sc13ReplicaV2KnownPath(selectedProfile,centre,sightRadius,Number(own?.condition?.stealth===true));
     if(Number.isInteger(count)&&count>0&&count<=32){
      const route=Array.from({length:count},(_,i)=>Module._sc13ReplicaV2PathGrid(i));
      drawnSight=localPathTiles(origin,centre,sightRadius,route,sightPacket.cells,(grid,range)=>Module._sc13ReplicaV2KnownTileSight(selectedProfile,grid,range));
      if(drawnSight.length&&typeof Module._sc13ReplicaV2PathAP==='function'){const ap=Module._sc13ReplicaV2PathAP();if(Number.isInteger(ap)&&ap>0&&ap<=32767)pathAP=ap;}
     }
    }
   }else drawnSight=sightPacket.cells.filter(c=>Math.abs(c.grid%160-cx)<=sightRadius&&Math.abs(Math.floor(c.grid/160)-cy)<=sightRadius)
    .map(c=>({grid:c.grid,colour:isCover?Module._sc13ReplicaV2KnownTileCover(selectedProfile,c.grid,state.actors.find(a=>a.owner===view&&a.id===selectedProfile)?.height??0):Module._sc13ReplicaV2KnownTileSight(selectedProfile,c.grid,c.range)})).filter(c=>c.colour>0);
   if(drawnSight.length){
    const context={epoch,generation},overlay={...context,view,profile:selectedProfile,rev:state.rev,sector:state.sector,mode:isPath?'los':sightMode,center:isPath?sightPacket.center:centre,radius:sightRadius,tiles:drawnSight};
    if(drewBase)seq=++frameSeq;drawFrame(encodeColourOverlayFrame(state,profile,view,seq,pos.x,pos.y,selectedProfile,context,overlay,known,knownRooms));
   }
  }
  if(!drawnSight.length&&!drewBase)base();
  const visibleContact=state.actors.some(a=>a.owner===0&&a.team===1);
  if(isPath){
   const current=state.privates.find(p=>p.profile===selectedProfile)?.ap;
   const cost=round&&pathAP!==null&&Number.isInteger(current)?' · ~'+pathAP+' PA / '+current+' disponíveis'+(pathAP>current?' (estimativa superior aos PA)':''):'';
   $('replica-sight-status').textContent=drawnSight.length?'Percurso estimado · '+drawnSight.length+' casas'+cost+' · Esc para sair antes de mover':'Percurso estimado indisponível neste terreno observado · Esc para sair';
  }
  else $('replica-sight-status').textContent=(isCover?'Cobertura estimada (contactos visíveis)':'Linha de visão no terreno observado')+' · raio '+sightRadius+(drawnSight.length?' · '+drawnSight.length+' casas':isCover&&!visibleContact?' · sem contactos conhecidos':' · sem casas observadas aqui');
 }
 const lines=fs.readFile('/sc13-v2-ack',{encoding:'utf8'}).trim().split('\n'),m=lines.shift().split(' ').map(Number);
 const colourRows=lines.filter(x=>x.startsWith('C ')).map(x=>x.split(' ').slice(1).map(Number));
 if(colourRows.length!==drawnSight.length||drawnSight.some(c=>!colourRows.some(r=>r[0]===c.grid&&r[1]===c.colour)))throw Error('Apresentação do indicador tático divergente.');
 if(m[0]!==seq||m[3]!==engineReady[2]||m[4]!==engineReady[3]||m[5]!==frame.actors.length||m[6]!==(frame.ground??[]).length)throw Error('Projeção/relógio local divergentes.');
 const actors=lines.filter(x=>x.startsWith('A ')).map(x=>x.split(' ').slice(1).map(Number));
 for(const a of frame.actors){
   const row=actors.find(x=>x[0]===a.id),exp=[a.id,a.grid,a.x,a.y,a.direction,a.animation,a.frame];if(row?.length===8||a.level!==0)exp.push(a.level);
   if(!row||row.length!==exp.length||row.some((v,i)=>Math.abs(v-exp[i])>.005)){renderMismatch={rev:frame.rev,expected:exp,actual:row??null};throw Error('Apresentação do ator divergente.');}
 }
 const objects=lines.filter(x=>x.startsWith('G ')).map(x=>x.split(' ').slice(1).map(Number));
 for(const g of (frame.ground??[])){const row=objects.find(x=>x[0]===g.id);if(!row||JSON.stringify(row)!==JSON.stringify([g.id,g.grid,g.item,g.count]))throw Error('Apresentação do objeto divergente.');}
 const doors=lines.filter(x=>x.startsWith('D ')).map(x=>x.split(' ').slice(1).map(Number));
 if(doors.length!==known.length||known.some(d=>!doors.some(row=>row[0]===d.id&&row[1]===Number(d.open))))throw Error('Apresentação da porta divergente.');
 const boxes=lines.filter(x=>x.startsWith('B ')).map(x=>x.split(' ').slice(1).map(Number)),expectedBoxes=frame.containers??[];
 if(boxes.length!==expectedBoxes.length||expectedBoxes.some(c=>!boxes.some(row=>row.length===2&&row[0]===c.id&&row[1]===Number(c.open))))throw Error('Apresentação do recipiente divergente.');
 const roomRows=lines.filter(x=>x.startsWith('R ')).map(x=>x.split(' ').slice(1).map(Number));
 const expectedRooms=knownRooms??[];
 if((knownRooms!==null||observeRooms)&&(roomRows.length!==expectedRooms.length+1||roomRows[0]?.length!==1||roomRows[0][0]!==0||expectedRooms.some(r=>!roomRows.some(x=>x.length===2&&x[0]===r&&x[1]===1)))||
    knownRooms===null&&!observeRooms&&roomRows.length!==0)throw Error('Apresentação das salas divergente.');
 frames++;lastDraw={seq,epoch,generation,rev:frame.rev,observed:observeSlot,x:m[1],y:m[2],actors:m[5],ground:m[6],clock:m[4],cycle:m[3],selected:selectedProfile,sightTiles:drawnSight.length,pathAP:drawnSight.length&&isPath&&round?pathAP:null,overlayMode:sightActive?sightMode:null};paintRadar();$('replica-stage').hidden=false;$('replica-stage').classList.remove('loading');if(!observeSlot&&(doorActionEnabled||containerActionEnabled))commandPanel();
}
let pendingDraw=false,renderMismatch=null;
function render(){if(!shownFrame()||pendingDraw)return;pendingDraw=true;requestAnimationFrame(()=>{try{draw();}catch(e){fail(e);}finally{pendingDraw=false;}});}
function squadCards(list=[]){
 const box=$('replica-squad-cards');
 if(observeSlot||!state||state.v!==2||!list.length){box.hidden=true;box.replaceChildren();box.dataset.signature='';return;}
 const entries=list.map(p=>({p,a:state.actors.find(a=>a.owner===view&&a.id===p.profile)})).filter(x=>x.a);
 const signature=JSON.stringify(entries.map(({p,a},i)=>[p.profile,a.name,p.life,p.ap,p.condition?.bleeding??0,p.condition?.collapsed??false,p.condition?.pausedMove??false,selectedProfile,teamMode,teamSelection.has(p.profile),shortcutBindings['slot'+(i+1)]]));
 box.hidden=false;if(box.dataset.signature===signature)return;box.dataset.signature=signature;
 box.replaceChildren(...entries.map(({p,a})=>{
  const card=document.createElement('button');card.type='button';card.className='replica-merc-card';card.dataset.profile=String(p.profile);
  card.setAttribute('aria-pressed',String(teamMode?teamSelection.has(p.profile):p.profile===selectedProfile));
  const slot=entries.findIndex(x=>x.p.profile===p.profile)+1,binding=shortcutBindings['slot'+slot];
  if(binding){card.title='Selecionar ('+labelForKey(binding)+')';card.setAttribute('aria-keyshortcuts',binding.startsWith('shift+')?'Shift+'+binding.slice(6).toUpperCase():binding.toUpperCase());}

  const name=document.createElement('strong');name.textContent=decodeHex(a.name);
  const stats=document.createElement('span');stats.textContent='Vida '+p.life+' · AP '+p.ap;
  card.append(name,stats);
  if(p.condition?.collapsed||p.condition?.bleeding>0||p.condition?.pausedMove){const condition=document.createElement('small');condition.className='replica-merc-condition';condition.textContent=p.condition.collapsed?'Incapacitado':p.condition.pausedMove?'Deslocação suspensa':'Hemorragia '+p.condition.bleeding;card.append(condition);}
  card.addEventListener('click',e=>{if(observeSlot||!state?.privates?.some(x=>x.profile===p.profile)||teamWalk)return;if(teamMode||e.altKey){toggleTeamMember(p.profile);return;}const select=$('replica-actor');select.value=String(p.profile);select.dispatchEvent(new Event('change',{bubbles:true}));});
  return card;
 }));
}
function panel(){
 if(!state)return;
 $('replica-target-hint').hidden=true;
 const list=state.v===2?state.privates:[state.private];
 if(!list.some(p=>p.profile===selectedProfile))selectedProfile=list.some(p=>p.profile===profile)?profile:list[0].profile;
 const own=state.actors.find(a=>a.id===selectedProfile&&a.owner===view),privateState=list.find(p=>p.profile===selectedProfile);
 $('replica-actor-label').hidden=state.v!==2;
 const select=$('replica-actor');select.replaceChildren();
 for(const p of list){const a=state.actors.find(a=>a.id===p.profile&&a.owner===view);const option=document.createElement('option');option.value=String(p.profile);option.textContent=decodeHex(a.name)+' (#'+p.profile+')';select.append(option);}
 select.value=String(selectedProfile);
 squadCards(list);
 $('replica-identity').textContent=decodeHex(own.name)+' · Vida '+privateState.life+' · AP '+privateState.ap;
 if(privateState.condition){const c=privateState.condition;$('replica-identity').textContent+=` · Fôlego ${c.breath} · Hemorragia ${c.bleeding}${c.collapsed?' · Incapacitado':''}`;}
 $('replica-inventory').textContent='Inventário próprio: '+privateState.inventory.map(i=>itemLabel(i.item)+' ×'+i.count).join(' · ');
 const heard=list.filter(p=>p.noise).map(p=>decodeNoise(p.noise));
 $('replica-noise').hidden=!heard.length;$('replica-noise').textContent=heard.length?'Último som ouvido pela sua equipa: '+heard.join(' · '):'';
 const selections=[
   ['replica-drop-pocket',privateState.inventory.filter(i=>i.slot>=7).map(i=>[i.slot,slotLabel(i.slot)+' · '+itemLabel(i.item)+' ×'+i.count])],
   ['replica-pickup-pocket',Array.from({length:12},(_,i)=>i+7).filter(i=>!privateState.inventory.some(p=>p.slot===i)).map(i=>[i,'Bolso '+i])],
   ['replica-ground',state.ground.filter(g=>g.grid===own.grid&&g.level===own.level).map(g=>[g.id,itemLabel(g.item)+' ×'+g.count])]
 ];
 for(const [id,rows] of selections){
   const el=$(id),previous=el.value;el.replaceChildren();
   for(const [value,title] of rows){const o=document.createElement('option');o.value=String(value);o.textContent=title;el.append(o);}
   if(rows.some(r=>String(r[0])===previous))el.value=previous;
 }

}
function focusActor(a){return {x:Math.max(100,Math.min(1500,Math.round(a.x))),y:Math.max(100,Math.min(1500,Math.round(a.y)))};}
function showOwn(){
 if(state){panel();const a=state.actors.find(x=>x.id===selectedProfile&&x.owner===view);if(!camera&&a)camera=focusActor(a);render();}
 else{squadCards();$('replica-noise').hidden=true;$('replica-noise').textContent='';$('replica-stage').hidden=true;$('replica-actor-label').hidden=true;$('replica-inventory').textContent='';$('replica-identity').textContent='Vista tática indisponível.';}
}
function observationUnavailable(){squadCards();$('replica-noise').hidden=true;$('replica-noise').textContent='';$('replica-target-hint').hidden=true;observedFrame=null;$('replica-stage').hidden=true;$('replica-actor-label').hidden=true;$('replica-inventory').textContent='';$('replica-identity').textContent='A observar aliado · vista indisponível';}
function setObservation(slot){
 if(request||teamWalk||slot!==0&&!observationSlots.includes(slot))return;
 stopSight();
 stopTeamWalk('Seleção da equipa cancelada.');
 lookMode=false;contactCycle=null;observeTicket++;observePending=false;observeSlot=slot;observedFrame=null;observeCamera=null;observeSector=null;$('replica-observe').value=String(slot);$('replica-stage').hidden=true;
 if(slot){observationUnavailable();refreshObservation();}else showOwn();commandPanel();
}
async function refreshObservation(){
 if(!observeSlot||observePending||socket?.readyState!==WebSocket.OPEN)return;
 const slot=observeSlot,ticket=observeTicket;observePending=true;
 try{
  const known=observedFrame,query=known?`?afterEpoch=${known.epoch}&afterGeneration=${known.generation}&afterRevision=${known.rev}`:"";
  const r=await fetch(`/api/coop/campaigns/${campaign}/observe/${slot}${query}`,{cache:'no-store',headers:{'X-SourCream-Account':account,'X-SourCream-Sync':'1'},signal:AbortSignal.timeout(3000)});
  if(ticket!==observeTicket)return;
  if(r.status===204)return;
  if(!r.ok){observationUnavailable();return;}
  const raw=await r.json();if(ticket!==observeTicket)return;
  const frame=validateObservation(raw,slot);
  if(raw.epoch!==epoch||raw.generation!==generation||!frame||!hostile){observationUnavailable();return;}
  if(observedFrame&&frame.rev<observedFrame.rev)throw Error('Revisão de observação inválida.');
  if(!observeCamera||JSON.stringify(frame.sector)!==JSON.stringify(observeSector)){observeCamera=focusActor(frame.actors.find(a=>a.owner===slot));observeSector=[...frame.sector];}
  if(observedFrame?.rev===frame.rev)return;
  observedFrame=frame;$('replica-actor-label').hidden=true;$('replica-inventory').textContent='';$('replica-identity').textContent=`A observar aliado ${slot} · apenas leitura`;render();
 }catch{if(ticket===observeTicket)observationUnavailable();}finally{if(ticket===observeTicket)observePending=false;}
}
$('replica-observe').addEventListener('change',()=>setObservation(Number($('replica-observe').value)));
function close(){stopSight();stopTeamWalk('Deslocação restante cancelada: ligação encerrada.');const old=socket;socket=null;if(old&&old.readyState<2)old.close();}
function connect(){
 close();desired=true;error=null;$('replica-reconnect').hidden=true;
 const ws=new WebSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/api/coop/campaigns/'+campaign+'/session'+(new URLSearchParams(location.search).get('parallel')==='1'?'?parallel=1':''));socket=ws;
 const send=(op,command)=>{if(socket===ws&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({account,op,...(command?(op==='npc-choice'?{npcChoice:command}:{command}):{})}));};
 ws.addEventListener('open',()=>send('join'));
 ws.addEventListener('message',e=>{
   if(socket!==ws)return;
   try{
     const d=JSON.parse(e.data);
     if(d.modeSwitch==='normal'&&d.campaign===campaign){location.assign('/coop?resume='+encodeURIComponent(campaign));return;}
     if(dropReply&&d.command?.result==='applied'){dropReply=false;retry=false;ws.close();return;}
     generation=d.generation;sightViewEnabled=d.sightViewEnabled===true;coverViewEnabled=d.coverViewEnabled===true;commandEnabled=d.commandEnabled===true;motionEnabled=d.motionEnabled===true;lootEnabled=d.lootEnabled===true;moneyEnabled=d.moneyEnabled===true;allPresent=d.online===d.required;
     $('replica-comms').hidden=!d.communicationsEnabled;
     commandReady=d.phase==='paused'&&d.paused;combatActionsEnabled=d.combatActionsEnabled===true;realtimeWaitEnabled=d.realtimeWaitEnabled===true;doorActionEnabled=d.doorActionEnabled===true;containerActionEnabled=d.containerActionEnabled===true;containerPickupEnabled=d.containerPickupEnabled===true;containerCombatPickupEnabled=d.containerCombatPickupEnabled===true;roomViewEnabled=d.roomViewEnabled===true;gameAimEnabled=d.gameAimEnabled===true;pathStopEnabled=d.pathStopEnabled===true;stealthEnabled=d.stealthEnabled===true;aidEnabled=d.aidEnabled===true;realtimeAidEnabled=d.realtimeAidEnabled===true;withdrawalEnabled=d.withdrawalEnabled===true;undergroundEnabled=d.undergroundEnabled===true;exitOffers=Array.isArray(d.exitOffers)?d.exitOffers.filter(x=>Number.isInteger(x.actor)&&Number.isInteger(x.grid)&&x.grid>=0&&x.grid<=25599):[];npcEnabled=d.npcEnabled===true;realtimeNpcEnabled=d.realtimeNpcEnabled===true;npcStoryEnabled=d.npcStoryEnabled===true;rpcEnabled=d.rpcEnabled===true;rpcSalaryEnabled=d.rpcSalaryEnabled===true;npcBusy=d.npcBusy===true;commandBusy=d.commandBusy===true;npcView=d.npc??null;surrenderView=d.surrender??null;if(npcChoiceRequest&&d.npcChoice?.requestId===npcChoiceRequest.requestId&&d.npcChoice.result!=='pending')npcChoiceRequest=null;hostile=d.encounter?.stage==='tactical';round=d.round??null;world=d.world;
     if(request&&d.command?.requestId===request.requestId&&d.command.result!=='pending'){
       lastCommand={...d.command};request=null;rememberRequest();retry=false;
       $('replica-result').textContent=lastCommand.outcome==='confirmation-required'?'O jogo original apresentou um aviso. Repete a ação apenas se quiseres confirmar.':lastCommand.result==='guide-wait'?'A outra equipa está a concluir a entrada guiada no esconderijo. Aguarda essa transição.':'Resultado: '+lastCommand.result+' · geração '+lastCommand.generation+(lastCommand.outcome?' · '+lastCommand.outcome:'');
     }
     if(!Number.isInteger(d.profile)||d.profile<0||d.profile>=200)throw Error('Identidade inválida.');
     if(epoch!==d.epoch){stopSight();stopTeamWalk('Deslocação restante cancelada: sessão alterada.');doorMemory.clear();roomMemory.clear();npcChoiceRequest=null;observeTicket++;observePending=false;observedFrame=null;observeCamera=null;observeSector=null;state=null;view=null;profile=d.profile;epoch=d.epoch;lastRev=0;camera=null;selectedProfile=null;}
     if(profile!==d.profile)throw Error('Perfil inesperado.');
     const phases={starting:'a carregar',paused:'em pausa','checkpoint-pending':'pausa · gravação pendente','native-hold':'evento original',running:'em execução',failed:'motor interrompido'};
     say(d.parallelReturnedToMap?'Checkpoint comum confirmado. A regressar ao mapa…':d.parallelClosing?'A sincronizar sectores. O relógio permanece em pausa…':d.parallelPreparing?'A carregar sectores originais…':`Ligados: ${d.online}/${d.required} · ${phases[d.phase]||d.phase} · época ${epoch}`+(d.recovered?' · checkpoint anterior recuperado':''));
     const slots=Array.isArray(d.observationSlots)?d.observationSlots.filter(s=>s===1||s===2):[];
     if(JSON.stringify(slots)!==JSON.stringify(observationSlots)){observationSlots=slots;const el=$('replica-observe');el.replaceChildren(new Option('A minha equipa','0'),...slots.map(s=>new Option(`Observar aliado ${s}`,String(s))));el.value=String(observeSlot);}
     $('replica-observe-label').hidden=!hostile||!slots.length;
     if(observeSlot&&(!hostile||!slots.includes(observeSlot)))setObservation(0);
     const msg=d.projection;
     if(msg){
       if(view===null)view=msg.view;if(msg.view!==view)throw Error('Vista inesperada.');
       if(skipNext&&msg.kind==='delta'){skipNext=false;}
       else {
         try{
           const next=applyProjection(state,msg,profile,view,lastRev);if(next&&(!state||JSON.stringify(next.sector)!==JSON.stringify(state.sector)))camera=null;state=next;lastRev=msg.rev;
           if(msg.kind==='snapshot')snapshots++;if(msg.kind==='delta')deltas++;
           if(!observeSlot)showOwn();
         }catch(err){
           if(String(err).includes('revision gap')){stopTeamWalk('Deslocação restante cancelada: vista a sincronizar.');resyncs++;send('resync');return;}throw err;
         }
       }
     }
     if(observeSlot){if(observedFrame&&observedFrame.generation!==generation)observationUnavailable();refreshObservation();}
     refreshSight();advanceTeamWalk();commandPanel();if(npcChoiceRequest)send('npc-choice',npcChoiceRequest);else if(request&&retry)send('command',request);else send('heartbeat');
   }catch(err){fail(err);ws.close();}
 });
 ws.addEventListener('close',()=>{if(socket===ws){stopTeamWalk('Deslocação restante cancelada: ligação interrompida.');observeTicket++;observePending=false;observedFrame=null;observeCamera=null;observeSector=null;state=null;squadCards();npcView=null;npcChoiceRequest=null;surrenderView=null;allPresent=false;commandReady=false;retry=false;$('replica-actor-label').hidden=true;$('replica-stage').hidden=true;$('replica-inventory').textContent='';$('replica-identity').textContent='';say('Ligação interrompida.');$('replica-reconnect').hidden=false;commandPanel();}});
 ws.addEventListener('error',()=>{if(socket===ws)say('Erro de ligação.');});
}
$('replica-start').addEventListener('click',async()=>{
 if(!ready||!selected||started||busy)return;started=true;controls();document.body.classList.add('replica-active');say('A iniciar apresentação local…');
 try{
   const fs=Module.FS;fs.mkdirTree('/ja2-profile/SavedGames');
   if(fs.readdir('/ja2-profile/SavedGames').some(x=>x.endsWith('.sav')))throw Error('Gravações inesperadas.');
   fs.writeFile('/sc13-v2-enable','1');
   $('replica-stage').hidden=false;$('replica-stage').classList.add('loading');
   Module.callMain(['-gamedir',gameRoot,'-ui-language','pt-PT','-nosound']);
   const deadline=performance.now()+120000;
   while(!fs.analyzePath('/sc13-v2-ready').exists){
     if(fs.analyzePath('/sc13-v2-error').exists)throw Error(fs.readFile('/sc13-v2-error',{encoding:'utf8'}));
     if(performance.now()>deadline)throw Error('Tempo de arranque excedido.');await new Promise(r=>setTimeout(r,50));
   }
   engineReady=fs.readFile('/sc13-v2-ready',{encoding:'utf8'}).split(' ').map(Number);
   $('replica-controls').hidden=false;connect();
 }catch(e){fail(e);}
});
for(const [id,dx,dy] of [['pan-left',-32,0],['pan-right',32,0],['pan-up',0,-32],['pan-down',0,32]]){
 $(id).addEventListener('click',()=>{const pos=shownCamera();if(!pos||!shownFrame())return;const next={x:Math.max(100,Math.min(1500,pos.x+dx)),y:Math.max(100,Math.min(1500,pos.y+dy))};if(observeSlot)observeCamera=next;else camera=next;render();});
}
$('replica-actor').addEventListener('change',()=>{
 if(observeSlot||!state||state.v!==2)return;const id=Number($('replica-actor').value);
 if(!state.privates.some(p=>p.profile===id))return;
 lookMode=false;stopSight();selectedProfile=id;const a=state.actors.find(x=>x.id===id&&x.owner===view);
 camera={x:Math.max(100,Math.min(1500,Math.round(a.x))),y:Math.max(100,Math.min(1500,Math.round(a.y)))};panel();commandPanel();render();
});
// Canvas coordinates use the actual original renderer's viewport transform.
// A click on a friend's permitted actor selects locally; a click on a
// destination issues a normal authenticated walk, never a local teleport.
$('replica-radar-toggle').addEventListener('click',()=>{if(!radarAvailable())return;radarOpen=!radarOpen;radarControls();render();});
$('replica-radar').addEventListener('click',e=>{
 const f=shownFrame(),pos=shownCamera(),canvas=$('replica-radar');
 if(!radarAvailable()||!radarOpen||!radarFrame||!f||!pos||radarFrame.epoch!==epoch||radarFrame.generation!==generation||
    radarFrame.rev!==f.rev||radarFrame.sector!==f.sector.join(',')||radarFrame.observed!==observeSlot||radarFrame.seq!==lastDraw?.seq)return;
 const rect=canvas.getBoundingClientRect(),x=Math.floor((e.clientX-rect.left)*canvas.width/rect.width),y=Math.floor((e.clientY-rect.top)*canvas.height/rect.height);
 if(x<0||x>=canvas.width||y<0||y>=canvas.height)return;
 const n=Module._sc13ReplicaV2RadarPan(x,y);if(n<0)return;
 const next={x:n>>>16,y:n&65535};
 stopSight();lookMode=false;
 if(observeSlot)observeCamera=next;else camera=next;
 commandPanel();render();
});
$('replica-radar').addEventListener('keydown',e=>{const id={ArrowLeft:'pan-left',ArrowRight:'pan-right',ArrowUp:'pan-up',ArrowDown:'pan-down'}[e.key];if(id){e.preventDefault();e.stopPropagation();$(id).click();}});
let mapPointer=null;
$('canvas').addEventListener('pointerdown',e=>{
 if(sightActive&&sightMode==='path'&&e.isPrimary&&e.button===0){sightPointer={x:e.clientX,y:e.clientY};render();}
 if(sightActive||!e.isPrimary||e.button!==0){mapPointer=null;return;}
 mapPointer={id:e.pointerId,x:e.clientX,y:e.clientY};
});
$('canvas').addEventListener('pointercancel',()=>{mapPointer=null;});
$('canvas').addEventListener('pointerup',e=>{
 const start=mapPointer;mapPointer=null;
 if(sightActive||!start||start.id!==e.pointerId||!e.isPrimary||Math.hypot(e.clientX-start.x,e.clientY-start.y)>6||
    observeSlot||!motionEnabled||!state||lastDraw?.rev!==state.rev||
    typeof Module._sc13ReplicaV2Grid!=='function')return;
 const canvas=$('canvas'),rect=canvas.getBoundingClientRect();
 const x=Math.floor((e.clientX-rect.left)*canvas.width/rect.width),y=Math.floor((e.clientY-rect.top)*canvas.height/rect.height);
 const grid=Module._sc13ReplicaV2Grid(x,y);if(grid<0)return;
 if(lookMode){lookMode=false;const own=state.actors.find(a=>a.owner===view&&a.id===selectedProfile);if(canAct()&&combatActionsEnabled&&own&&grid!==own.grid){
  if(hostile)queueLocomotion('look',{grid});
  else{const adjacent=peacefulLookGrid(own.grid,grid);if(adjacent!==null)queueCommand('look',{grid:adjacent,turnGeneration:generation});}
 }commandPanel();return;}
 $('replica-target-hint').hidden=true;
 const own=state.actors.find(a=>a.owner===view&&a.grid===grid);
 if(own&&state.v===2&&state.privates.some(p=>p.profile===own.id)){
   if(teamMode||e.altKey){toggleTeamMember(own.id);return;}
   stopSight();$('replica-target-hint').hidden=true;selectedProfile=own.id;panel();commandPanel();render();return;
 }
 // Selecting a visible non-owned actor never issues an action. The explicit
 // contextual button retains all existing turn, ownership and AP checks.
 const target=state.actors.find(a=>a.grid===grid&&a.level===0);
 if(target){
  if(teamMode||e.altKey||!canAct())return;
  const control=target.owner>0&&hostile?'replica-aid':target.owner===0&&target.team===4&&canNpcContact()?'replica-npc':target.owner===0&&hostile?'replica-contact':null;
  if(control){const select=$(control);if([...select.options].some(o=>o.value===String(target.id))){select.value=String(target.id);const hint=$('replica-target-hint');hint.textContent='Selecionado: '+select.selectedOptions[0].textContent;hint.hidden=false;commandPanel();}}
  return;
 }
 if(!canAct()||state.actors.some(a=>a.grid===grid))return;
 $('replica-grid').value=String(grid);
 if(teamMode){startTeamWalk(grid);return;}
 queueLocomotion('walk',{grid});
});
$('replica-team-walk').addEventListener('click',selectTeamAll);
// Preserve the original overlay modifier context even before overlays are
// implemented in this replica: equals must never select the team in that mode.
const overlayKeys=new Set();
const shortcutEditing=e=>!!e.target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable=false]),#replica-shortcuts');
$('replica-sight').addEventListener('click',()=>{if(sightActive&&sightMode==='los')stopSight();else beginSight();});
$('replica-cover').addEventListener('click',()=>{if(sightActive&&sightMode==='cover')stopSight();else beginSight(null,'cover');});
$('replica-path').addEventListener('click',()=>{if(sightActive&&sightMode==='path')stopSight();else beginSight(null,'path');});
$('canvas').addEventListener('pointermove',e=>{sightPointer={x:e.clientX,y:e.clientY};if(sightActive&&sightCentre()!==sightPaintedCentre)render();});
$('canvas').addEventListener('pointerleave',()=>{sightPointer=null;if(sightActive)render();});
// These original view controls only select among the authenticated player's
// own projected roster. They do not execute a campaign command and work
// while an ally has the turn. Observer views cannot select allied actors.
let contactCycle=null;
function localSelectionShortcut(action){
 if(!state||state.v!==2||observeSlot||request||teamWalk||teamMode||npcView?.active||surrenderView||!action.local)return false;
 const roster=state.privates.map(p=>state.actors.find(a=>a.owner===view&&a.id===p.profile)).filter(Boolean);
 const selected=roster.find(a=>a.id===selectedProfile);
 if(!selected)return false;
 if(action.local==='contacts'){
  // Original E cycles known enemies. Multiplayer's visible set is the
  // authenticated player's admitted team projection, never the peer's
  // or an omniscient enemy list. Center only, no action or selection transfer.
  const contacts=state.actors.filter(a=>a.owner===0&&(a.team===1||a.team===2)&&a.level===0);
  const hint=$('replica-target-hint');
  if(!contacts.length){contactCycle=null;hint.textContent='Sem contactos hostis visíveis para a tua equipa.';hint.hidden=false;return true;}
  const index=contactCycle?.epoch===epoch&&contactCycle?.profile===selectedProfile?contacts.findIndex(a=>a.id===contactCycle.id):-1;
  const target=contacts[(index+1)%contacts.length];
  contactCycle={epoch,profile:selectedProfile,id:target.id};
  camera=focusActor(target);
  const select=$('replica-contact');
  if([...select.options].some(o=>o.value===String(target.id)))select.value=String(target.id);
  hint.textContent='Contacto visível '+(index+1<contacts.length?index+2:1)+'/'+contacts.length+' · câmara local.';
  hint.hidden=false;render();return true;
 }
 const next=action.local==='centre'?selected:action.local==='next'?roster[(roster.indexOf(selected)+1)%roster.length]:roster[action.index];
 if(!next)return true; // An unused original slot is a local no-op.
 const select=$('replica-actor');
 if(next.id!==selectedProfile){select.value=String(next.id);select.dispatchEvent(new Event('change',{bubbles:true}));}
 else{camera=focusActor(next);render();}
 return true;
}
window.addEventListener('keydown',e=>{
 const editing=shortcutEditing(e);
 if(!editing&&sightActive&&sightMode==='path'&&e.key==='Escape'){stopSight();e.preventDefault();e.stopPropagation();return;}
 if(!editing&&lookMode&&e.key==='Escape'){lookMode=false;$('replica-target-hint').hidden=true;commandPanel();e.preventDefault();e.stopPropagation();return;}
 if(!editing&&(e.key==='Delete'&&(!coverViewEnabled||shortcutBindings.cover==='delete')||e.key==='End'&&(!sightViewEnabled||shortcutBindings.sight==='end')))overlayKeys.add(e.key);
 if(sightKey&&(e.code||e.key)===sightKey&&e.repeat){e.preventDefault();e.stopPropagation();return;}
 if(!editing&&sightActive&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&(['=','+','-'].includes(e.key)||!e.shiftKey&&e.code==='Equal')){
  e.preventDefault();e.stopPropagation();
  sightRadius=Math.max(4,Math.min(11,sightRadius+(e.key==='-'?-1:1)));render();return;
 }
 if(!editing&&!e.repeat){
  const key=bindingForEvent(e),mode=key===shortcutBindings.sight?'los':key===shortcutBindings.cover?'cover':null;
  if(mode&&sightAvailable(mode)){e.preventDefault();e.stopPropagation();beginSight(e.code||e.key,mode);return;}
 }
 if(sightKey&&(editing||e.ctrlKey||e.altKey||e.metaKey||e.key==='Shift'&&!shortcutBindings[sightMode==='cover'?'cover':'sight'].startsWith('shift+')))stopSight();
 const overlayHeld=sightActive||overlayKeys.has('Delete')||overlayKeys.has('End')&&!e.shiftKey;
 const id=actionForEvent(shortcutBindings,e,{overlayHeld,editing});
 if(!id||id==='sight'||id==='cover')return;
 const action=shortcutActions[id];
 if(action.local){if(localSelectionShortcut(action)){e.preventDefault();e.stopPropagation();}return;}
 if(!canAct()||teamWalk||npcView?.active||surrenderView)return;
 if(action.stance){
  if(teamMode)return;
  const a=state.actors.find(x=>x.owner===view&&x.id===selectedProfile);
  if(!a||![1,3,6].includes(a.height))return;
  // Original Page Up/Down semantics: one posture at a time; the ordinary
  // authoritative stance action checks eligibility, AP and checkpoint.
  const next=action.stance==='raise'?(a.height===1?'crouch':a.height===3?'stand':null):(a.height===6?'crouch':a.height===3?'prone':null);
  e.preventDefault();e.stopPropagation();if(next)queueLocomotion(next);return;
 }
 const button=$(action.button);
 if(button.disabled||button.hidden||button.closest('[hidden]')||id==='team'&&!teamAvailable())return;
 e.preventDefault();e.stopPropagation();button.click();
},true);
window.addEventListener('keyup',e=>{
 overlayKeys.delete(e.key);
 if(sightKey&&((e.code||e.key)===sightKey||e.key==='Shift'&&shortcutBindings[sightMode==='cover'?'cover':'sight'].startsWith('shift+')))stopSight();
 if(e.key==='Shift'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!shortcutEditing(e)&&overlayKeys.has('End')&&shortcutBindings.sight==='end'&&sightAvailable())beginSight('End');
 if(e.key==='Shift'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!shortcutEditing(e)&&overlayKeys.has('Delete')&&shortcutBindings.cover==='delete'&&sightAvailable('cover'))beginSight('Delete','cover');
},true);
window.addEventListener('blur',()=>{overlayKeys.clear();lookMode=false;stopSight();commandPanel();});
document.addEventListener('focusin',e=>{if(shortcutEditing(e)){if(sightActive)stopSight();if(lookMode){lookMode=false;commandPanel();}}});
document.addEventListener('visibilitychange',()=>{if(document.hidden){overlayKeys.clear();stopSight();}});

$('replica-team-cancel').addEventListener('click',()=>{stopTeamWalk('Deslocações ainda não enviadas canceladas.');commandPanel();});
for(const id of ['replica-drop-pocket','replica-pickup-pocket','replica-ground'])$(id).addEventListener('change',commandPanel);
$('replica-drop').addEventListener('click',()=>{if(!$('replica-drop').disabled)queueCommand('drop',{pocket:Number($('replica-drop-pocket').value)});});
$('replica-comms').addEventListener('click',async()=>{(await import('/coop/communications.mjs')).openCommunications(campaign,account);});
$('replica-deposit').addEventListener('click',()=>{if(!$('replica-deposit').disabled)queueCommand('deposit',{pocket:Number($('replica-drop-pocket').value)});});
$('replica-pickup').addEventListener('click',()=>{if(!$('replica-pickup').disabled)queueCommand('pickup',{pocket:Number($('replica-pickup-pocket').value),groundId:Number($('replica-ground').value)});});
$('replica-grid').addEventListener('input',commandPanel);
$('replica-walk').addEventListener('click',()=>{if(!$('replica-walk').disabled)queueLocomotion('walk',{grid:Number($('replica-grid').value)});});
$('replica-crouch').addEventListener('click',()=>queueLocomotion('crouch'));
$('replica-prone').addEventListener('click',()=>queueLocomotion('prone'));
$('replica-stealth').addEventListener('click',()=>{const p=state?.privates?.find(x=>x.profile===selectedProfile);if(canAct()&&hostile&&stealthEnabled&&typeof p?.condition?.stealth==='boolean'&&!p.condition.servicing)queueCommand((round?'combat-':'battle-')+'stealth-'+(p.condition.stealth?'off':'on'),turnKey());});
$('replica-battle-wait').addEventListener('click',()=>{if(canAct()&&realtimeWaitEnabled&&hostile&&!round)queueCommand('battle-wait',turnKey());});
$('replica-door').addEventListener('change',commandPanel);
$('replica-door-use').addEventListener('click',()=>{if(!canAct()||!doorActionEnabled||!hostile||$('replica-door-use').disabled||sightActive)return;const d=state?.doors?.find(x=>x.id===Number($('replica-door').value)),actor=state?.actors.find(a=>a.owner===view&&a.id===selectedProfile),grid=doorApproachFor(actor,d);if(!d||!actor||grid<0)return;if(grid!==actor.grid){queueLocomotion('walk',{grid});return;}queueCommand((round?'combat-':'battle-')+'door-'+(d.open?'close':'open'),{grid:d.id,...turnKey()});});
$('replica-container').addEventListener('change',commandPanel);
$('replica-container-use').addEventListener('click',()=>{if(!canAct()||!containerActionEnabled||$('replica-container-use').disabled||sightActive)return;const b=state?.containers?.find(x=>x.id===Number($('replica-container').value)),actor=state?.actors.find(a=>a.owner===view&&a.id===selectedProfile);if(!b||b.open||!actor||containerApproachFor(actor,b)!==actor.grid)return;queueCommand(round?'combat-container-open':hostile?'battle-container-open':'container-open',{grid:b.id,...turnKey()});});
$('replica-container-item').addEventListener('change',commandPanel);
$('replica-container-pickup').addEventListener('click',()=>{if(!canAct()||hostile&&(!containerCombatPickupEnabled||!round||round.owner!==view||round.interrupt)||!containerPickupEnabled||$('replica-container-pickup').disabled||sightActive)return;const id=Number($('replica-container-item').value),b=state?.containers?.find(x=>x.id===Number($('replica-container').value)&&x.open),i=state?.containerItems?.find(x=>x.id===id&&x.grid===b?.id);if(i)queueCommand(round?'combat-container-pickup':'container-pickup',{grid:i.grid,groundId:i.id,...turnKey()});});


$('replica-roof-climb').addEventListener('click',()=>{
 if(!canAct()||$('replica-roof-climb').disabled)return;
 const c=state?.privates?.find(p=>p.profile===selectedProfile)?.condition;
 if(c?.roofGrid>=0&&c.roofCost>0)queueCommand((hostile?(round?'combat-':'battle-'):'')+'roof-climb',{grid:c.roofGrid,...turnKey()});
});
$('replica-stop-path').addEventListener('click' ,()=>{if(canAct()&&pathStopEnabled&&round?.owner===view&&!round.interrupt&&state.privates?.find(p=>p.profile===selectedProfile)?.condition?.pausedMove)queueCommand('combat-stop-path',turnKey());});
$('replica-stand').addEventListener('click',()=>queueLocomotion('stand'));
$('replica-look').addEventListener('click',()=>{if(!canAct()||!combatActionsEnabled||sightActive||$('replica-look').disabled)return;lookMode=!lookMode;const h=$('replica-target-hint');h.textContent='Escolhe a direção no mapa; o mercenário não se desloca.';h.hidden=!lookMode;commandPanel();});
$('replica-equip-use').addEventListener('click',()=>{if(canAct()&&hostile&&(!round||round.owner===view))queueCommand(round?'combat-equip':'battle-equip',{pocket:Number($('replica-equip').value),...turnKey()});});
$('replica-reload').addEventListener('click',()=>{const p=state?.privates?.find(x=>x.profile===selectedProfile);if(canAct()&&hostile&&p?.condition?.gameRounds===0&&p.condition.reloadPocket>=6)queueCommand(round?'combat-reload':'battle-reload',{pocket:p.condition.reloadPocket,...turnKey()});});
$('replica-aid-cancel').addEventListener('click',()=>{if(canAct()&&aidEnabled&&round?.owner===view)queueCommand('combat-aid-cancel',turnKey());});
$('replica-aid-use').addEventListener('click',()=>{if(!canAct()||!aidEnabled||!hostile||(round?round.owner!==view:!realtimeAidEnabled))return;const t=state.actors.find(x=>x.id===Number($('replica-aid').value)&&x.owner>0&&x.team===0&&x.level===0);if(t)queueCommand(round?'combat-aid':'battle-aid',{grid:t.grid,contactId:t.id,...turnKey()});});
$('replica-contact-use').addEventListener('click',()=>{if(!canAct()||!hostile||round?.owner!==view)return;const t=state.actors.find(x=>x.id===Number($('replica-contact').value)&&x.owner===0);if(t)queueCommand('combat-contact',{grid:t.grid,contactId:t.id,...turnKey(),...(gameAimEnabled?{gameAim:Number($('replica-game-aim').value)}:{})});});
$('replica-retreat').addEventListener('click',()=>{if(canAct()&&withdrawalEnabled&&(!round||round.owner===view&&!round.interrupt))queueCommand(round?'combat-retreat':'battle-retreat',{direction:Number($('replica-retreat-direction').value),...turnKey()});});
$('replica-npc-talk').addEventListener('click',()=>{if(canAct()&&canNpcContact()){const t=state.actors.find(x=>x.id===Number($('replica-npc').value)&&x.owner===0&&x.team===4);if(t)queueCommand('npc-talk',{grid:t.grid,contactId:t.id,turnGeneration:generation});}});
$('replica-npc-wait').addEventListener('click',()=>{if(canAct()&&npcStoryEnabled&&!hostile){const t=state.actors.find(x=>x.id===Number($('replica-npc').value)&&x.owner===0&&x.team===4);if(t)queueCommand('npc-wait',{grid:t.grid,contactId:t.id,turnGeneration:generation});}});
$('replica-idle-wait').addEventListener('click',()=>{if(canAct()&&npcStoryEnabled&&!hostile)queueCommand('npc-wait',{turnGeneration:generation});});
$('replica-npc-letter').addEventListener('click',()=>{if(canAct()&&canNpcContact()){const t=state.actors.find(x=>x.id===Number($('replica-npc').value)&&x.owner===0&&x.team===4),item=state.privates?.find(p=>p.profile===selectedProfile)?.inventory.find(i=>i.item===227&&i.count===1);if(t&&item)queueCommand('npc-letter',{grid:t.grid,contactId:t.id,pocket:item.slot,turnGeneration:generation});}});
for(const btn of document.querySelectorAll('[data-surrender-choice]'))btn.addEventListener('click',()=>{if(!btn.disabled&&surrenderView?.canVote){npcChoiceRequest={epoch,operation:surrenderView.operation,revision:surrenderView.revision,requestId:crypto.randomUUID().replaceAll('-',''),choice:Number(btn.dataset.surrenderChoice)};commandPanel();}});
for(const btn of document.querySelectorAll('[data-npc-choice]'))btn.addEventListener('click',()=>{if(!btn.disabled&&npcView){npcChoiceRequest={epoch,operation:npcView.operation,revision:npcView.revision,requestId:crypto.randomUUID().replaceAll('-',''),choice:Number(btn.dataset.npcChoice)};commandPanel();}});
$('replica-exit-grid').addEventListener('click',()=>{if(canAct()&&undergroundEnabled&&!hostile){const grid=Number($('replica-exit-grid-options').value);if(exitOffers.some(e=>e.actor===selectedProfile&&e.grid===grid))queueCommand('exit-grid',{grid,turnGeneration:generation});}});
$('replica-end-turn').addEventListener('click',()=>{if(canAct()&&hostile&&round?.owner===view)queueCommand('end-turn',{rev:world,...turnKey()});});
$('replica-retry').addEventListener('click',()=>{if(request){retry=true;commandPanel();}});
$('replica-reconnect').addEventListener('click',connect);
const replicaLobby='/coop'+(new URLSearchParams(location.search).get('parallel')==='1'?'?parallel=1':'');
for(const link of document.querySelectorAll('header a[href="/coop"]'))link.href=replicaLobby;
$('replica-exit').addEventListener('click',()=>{close();location.href=replicaLobby;});
window.addEventListener('pagehide',close);
// Read-only diagnostics limited to this opt-in experimental page.
window.coopReplica={get:()=>({state:structuredClone(state),profile,selectedProfile,localSector:[...localSector],view,epoch,frames,snapshots,deltas,resyncs,error,lastDraw,renderMismatch:structuredClone(renderMismatch),camera:structuredClone(camera),engineReady,generation,world,hostile,round:structuredClone(round),combatActionsEnabled,realtimeWaitEnabled,containerActionEnabled,containerPickupEnabled,containerCombatPickupEnabled,gameAimEnabled,pathStopEnabled,stealthEnabled,aidEnabled,realtimeAidEnabled,withdrawalEnabled,npcEnabled,realtimeNpcEnabled,npcStoryEnabled,npcBusy,commandBusy,npcView,surrenderView,undergroundEnabled,exitOffers:structuredClone(exitOffers),observeSlot,observedFrame:structuredClone(observedFrame),observeCamera:structuredClone(observeCamera),lastCommand:structuredClone(lastCommand),request:structuredClone(request),lookMode}),queueCommand:(action,override)=>queueCommand(action,override),dropReply:()=>{dropReply=true;},skipDelta:()=>{skipNext=true;},reconnect:connect,disconnect:()=>{socket?.close();}};
