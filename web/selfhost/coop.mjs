const $=id=>document.getElementById(id);
let account, busy=false, requestId=null, lastCreate=null;
const pending=new Map();
function status(s){$('status').textContent=s;}
async function call(path,body,method){
  const headers={'X-SourCream-Account':account,'X-SourCream-Sync':'1'};
  const options={headers,cache:'no-store',method:method||(body===undefined?'GET':'POST')};
  if(body!==undefined){headers['Content-Type']='application/json';Object.assign(options,{body:JSON.stringify(body)});}
  const r=await fetch('/api/coop/campaigns'+path,options);
  if(!r.ok){const error=Error(({401:'Sessão expirada. Volta a iniciar sessão.',403:'Ação não autorizada. Confirma a tua sessão.',409:'A campanha mudou ou esta ação já não é possível.',429:'Limite de campanhas atingido.'})[r.status]||'Não foi possível concluir o pedido.');error.httpStatus=r.status;throw error;}
  return r.status===204?null:r.json();
}
function element(tag,text){const n=document.createElement(tag);if(text)n.textContent=text;return n;}
function button(title,fn){const b=element('button',title);b.type='button';b.addEventListener('click',()=>run(fn));return b;}
function render(campaigns,proof,sessionProof,replicaProof,communications,parallelContext){
  const root=$('campaigns');root.replaceChildren();
  if(!campaigns.length)root.append(element('p','Ainda não tens campanhas nem convites.'));
  if(parallelContext){const experimental=new URLSearchParams(location.search).get('parallel')==='1';const mode=element('p',experimental?'Sectores independentes (experimental): duas equipas de mercenários, superfície, movimento em paz. Ambos entram antes de começar; voltar ao mapa guarda o lote.':'Modo de sectores independentes disponível para teste em campanha descartável.');const switcher=element('a',experimental?'Voltar à sessão normal':'Entrar em sectores independentes');switcher.href=experimental?'/coop':'/coop?parallel=1';mode.append(document.createTextNode(' '),switcher);root.append(mode);}

  for(const c of campaigns){
    const card=element('article');card.append(element('h2',c.name),element('p',c.locked?(proof?'Grupo fixo confirmado. Preparação dos IMP.':'Grupo fixo confirmado. Aguarda integração do motor.'):`Preparação · ${c.members.length}/${c.capacity} participantes`));
    if(Number.isInteger(c.commonPercent))card.append(element('p',`Economia: ${c.commonPercent}% comum / ${100-c.commonPercent}% individual`));
    const list=element('ul');
    for(const m of c.members)list.append(element('li',`${m.slot}. ${m.name}${m.isYou?' (tu)':''} · ${({invited:'Convidado',joined:'Aceite',ready:'Pronto'})[m.status]}`));
    card.append(list);
    const me=c.members.find(m=>m.isYou);
    const edit=(action,data={})=>async()=>{
      const key=JSON.stringify([c.id,action,data]);
      const requestId=pending.get(key)||crypto.randomUUID().replaceAll('-','');
      pending.set(key,requestId);
      try{await call('/'+c.id+'/'+action,{...data,requestId});pending.delete(key);}
      catch(e){if(e.httpStatus)pending.delete(key);throw e;}
    };
    if(!c.locked){
      if(me.status==='invited'){card.append(button('Aceitar convite',edit('accept')),button('Recusar convite',edit('decline')));}
      else card.append(button(me.status==='ready'?'Ainda não estou pronto':'Estou pronto',edit('ready',{ready:me.status!=='ready'})));
      if(c.isCreator)for(const m of c.members.filter(m=>m.status==='invited'))card.append(button('Retirar convite: '+m.name,edit('withdraw',{username:m.name})));
      if(c.isCreator&&c.members.length<c.capacity){
        const f=element('form'),label=element('label','Nome de utilizador'),input=element('input');
        input.id='invite-'+c.id;label.htmlFor=input.id;input.required=true;input.maxLength=64;
        f.append(label,input,element('button','Convidar'));f.addEventListener('submit',e=>{e.preventDefault();run(edit('invite',{username:input.value.trim()}));});card.append(f);
      }
      if(c.isCreator&&c.members.length===c.capacity&&c.members.every(m=>m.status==='ready'))
        card.append(button('Confirmar grupo fixo',edit('lock')));
    }
    if(c.locked&&communications)card.append(button("Comunicações",async()=>{(await import("/coop/communications.mjs")).openCommunications(c.id,account);}));
    if(c.locked&&proof&&c.creation){
      const {draft,readyCount,checkpoint}=c.creation;
      card.append(element('p',checkpoint.status==='checkpoint'?'Checkpoint privado criado · perfil '+checkpoint.profile:
        `IMP prontos: ${readyCount}/${c.capacity}`));
      if(checkpoint.status!=='checkpoint'&&checkpoint.status!=='running'){
        card.append(button(draft?'Rever IMP':'Criar IMP',()=>openIMP(c)));
        if(c.isCreator&&readyCount===c.capacity)card.append(button('Iniciar campanha',async()=>{
          await call('/'+c.id+'/bootstrap',undefined,'POST');
          closeIMP();
        }));
      }
      if(c.initialEconomy)card.append(element('p',`Orçamento inicial após IMP: $${c.initialEconomy.personal} pessoal · $${c.initialEconomy.treasury} tesouraria (não é o saldo atual)`));
      if(checkpoint.status==='checkpoint'&&sessionProof)card.append(button('Entrar na sessão',()=>openSession(c)));
      if(checkpoint.status==='checkpoint'&&replicaProof){const link=element('a','Vista tática local (prova)');link.href='/coop/replica/'+c.id+(new URLSearchParams(location.search).get('parallel')==='1'?'?parallel=1':'');card.append(link);}
      if(checkpoint.status==='running')card.append(element('p','A preparar campanha…'));
      if(checkpoint.status==='failed')card.append(element('p','A criação anterior falhou. Podes rever os IMP e tentar novamente.'));
    }
    root.append(card);
  }
}
let editorToken=0, portraitURL=null, voiceURL=null;
function closeIMP(){
  ++editorToken;
  $('imp-editor').querySelector('audio')?.pause();
  if(portraitURL)URL.revokeObjectURL(portraitURL);
  if(voiceURL)URL.revokeObjectURL(voiceURL);
  portraitURL=voiceURL=null;
  $('imp-editor').replaceChildren();$('imp-editor').hidden=true;
}
function labeled(text,control){const label=element('label',text);control.setAttribute('aria-label',text);label.append(control);return label;}
function field(title){const f=element('fieldset');f.append(element('legend',title));return f;}
function selectValues(count){
  const n=element('select');for(let i=0;i<count;i++){const o=element('option',String(i+1));o.value=String(i);n.append(o);}return n;
}
async function asset(c,g,kind,index){
  const r=await fetch('/api/coop/campaigns/'+c.id+'/imp-asset/'+g+'/'+kind+'/'+index,
    {cache:'no-store',headers:{'X-SourCream-Account':account,'X-SourCream-Sync':'1'}});
  if(!r.ok)throw Error('Não foi possível carregar o recurso IMP.');
  return await r.blob();
}
async function openIMP(c){
  closeIMP();
  const token=editorToken;
  const [schema,stored]=await Promise.all([call('/'+c.id+'/imp-schema'),call('/'+c.id+'/draft')]);
  if(token!==editorToken)return;
  const draft=stored.draft;
  const panel=$('imp-editor');panel.hidden=false;
  const dismiss=element('button','Fechar');dismiss.type='button';dismiss.addEventListener('click',closeIMP);
  panel.append(element('h2','I.M.P. / Perfil pessoal'),element('p',c.name+' · Custo original: $'+schema.cost+' · Cada jogador cria o seu próprio perfil.'),dismiss);
  const form=element('form');panel.append(form);
  const details=field('Identidade');
  const full=element('input');full.required=true;full.maxLength=29;full.name='full';full.value=draft?.full||'';
  const nick=element('input');nick.required=true;nick.maxLength=8;nick.name='nick';nick.value=draft?.nick||'';
  const gender=element('select');gender.name='male';
  for(const [v,t] of [['1','Masculino'],['0','Feminino']]){const opt=element('option',t);opt.value=v;gender.append(opt);}
  gender.value=draft?!draft.male?'0':'1':'1';
  details.append(labeled('Nome completo',full),labeled('Alcunha',nick),labeled('Género',gender));form.append(details);
  const looks=field('Retrato e voz'), grid=element('div');grid.className='imp-grid';
  const img=element('img');img.alt='Retrato selecionado';
  const portrait=element('select');portrait.name='portrait';const voice=element('select');voice.name='voice';
  const sample=element('button','Carregar amostra de voz');sample.type='button';
  const audio=element('audio');audio.controls=true;audio.preload='none';audio.hidden=true;
  const assetStatus=element('p');assetStatus.setAttribute('role','status');
  grid.append(labeled('Retrato',portrait),img,labeled('Voz',voice));looks.append(grid,sample,audio,assetStatus);form.append(looks);
  const attrs=field('Atributos'), budget=element('p');budget.className='budget';attrs.append(budget);
  const ag=element('div');ag.className='imp-grid';
  const labels=['Saúde','Agilidade','Destreza','Força','Sabedoria','Liderança','Pontaria','Medicina','Mecânica','Explosivos'];
  const stats=labels.map((label,i)=>{
    const x=element('input');x.type='number';x.required=true;x.step='1';x.min=i>=6?'0':String(schema.minimum);x.max=String(schema.maximum);x.name='stat-'+i;
    x.value=String(draft?.stats?.[i]??55);ag.append(labeled(label,x));return x;
  });
  const statScore=()=>stats.reduce((sum,n,i)=>sum+(i>=6&&Number(n.value)===0?schema.minimum-schema.zeroBonus:Number(n.value)),0);
  const validateStats=()=>{
    for(let i=0;i<stats.length;i++){
      const n=Number(stats[i].value),ok=stats[i].value!==''&&Number.isInteger(n)&&((i>=6&&n===0)||(n>=schema.minimum&&n<=schema.maximum));
      stats[i].setCustomValidity(ok?'':'Valor fora das regras de criação.');
    }
    const rem=schema.budget-statScore();budget.textContent='Pontos disponíveis: '+rem+' / '+schema.budget;budget.classList.toggle('invalid',rem<0);
    if(rem<0)stats[0].setCustomValidity('Orçamento de atributos excedido.');
  };
  stats.forEach(x=>x.addEventListener('input',validateStats));attrs.append(ag,element('p','As quatro competências finais podem ficar a zero.'));form.append(attrs);validateStats();
  const quiz=field('Questionário de personalidade (16 perguntas)'), qroot=element('div');quiz.append(qroot);form.append(quiz);
  let answers=draft?.answers?[...draft.answers]:Array(16).fill(-1), visualSeq=0;
  function choices(){
    const g=Number(gender.value),opts=schema.genders[g];
    portrait.replaceChildren(...selectValues(opts.portraitCount).children);voice.replaceChildren(...selectValues(opts.voiceCount).children);
    portrait.value=String(draft&&draft.male===(g===1)?draft.portrait:0);
    voice.value=String(draft&&draft.male===(g===1)?draft.voice:0);
    qroot.replaceChildren();
    opts.questions.forEach(([question,...options],i)=>{
      const box=element('fieldset');box.className='question';box.append(element('legend',(i+1)+'. '+question));
      options.forEach((text,j)=>{const label=element('label'),r=element('input');r.type='radio';r.name='q'+i;r.value=String(j);r.required=true;r.checked=answers[i]===j;
        r.addEventListener('change',()=>answers[i]=j);label.append(r,element('span',text));box.append(label);});
      qroot.append(box);
    });
    refreshPortrait();
  }
  async function refreshPortrait(){
    const seq=++visualSeq;assetStatus.textContent='';
    try{
      const data=await asset(c,Number(gender.value),'portrait',Number(portrait.value));
      if(token!==editorToken||seq!==visualSeq)return;
      if(portraitURL)URL.revokeObjectURL(portraitURL);
      portraitURL=URL.createObjectURL(data);img.src=portraitURL;
    }catch(e){if(token===editorToken)assetStatus.textContent=e.message;}
  }
  function clearAudio(){audio.pause();audio.removeAttribute('src');audio.hidden=true;if(voiceURL)URL.revokeObjectURL(voiceURL);voiceURL=null;}
  gender.addEventListener('change',()=>{answers=Array(16).fill(-1);clearAudio();choices();});
  portrait.addEventListener('change',refreshPortrait);
  voice.addEventListener('change',clearAudio);
  sample.addEventListener('click',async()=>{
    sample.disabled=true;const g=Number(gender.value),v=Number(voice.value);
    try{
      const data=await asset(c,g,'voice',v);
      if(token!==editorToken||g!==Number(gender.value)||v!==Number(voice.value))return;
      clearAudio();voiceURL=URL.createObjectURL(data);audio.src=voiceURL;audio.hidden=false;assetStatus.textContent='Amostra pronta. Carrega em reproduzir.';
    }catch(e){if(token===editorToken)assetStatus.textContent=e.message;}
    finally{sample.disabled=false;}
  });
  choices();
  const save=element('button','Confirmar IMP');save.type='submit';form.append(save);
  form.addEventListener('submit',e=>{
    e.preventDefault();validateStats();if(!form.reportValidity()||answers.some(x=>x<0))return;
    run(async()=>{
      await call('/'+c.id+'/draft',{full:full.value.trim().normalize('NFC'),nick:nick.value.trim().normalize('NFC'),
        male:gender.value==='1',portrait:Number(portrait.value),voice:Number(voice.value),stats:stats.map(x=>Number(x.value)),answers},'PUT');
      closeIMP();
    });
  });
  panel.scrollIntoView({block:'start'});
}
let liveSocket=null;
function closeSession(){
  const old=liveSocket;liveSocket=null;
  if(old&&old.readyState<2)old.close();
  $('session-panel').replaceChildren();$('session-panel').hidden=true;
}
function openSession(c){
  closeIMP();closeSession();
  const panel=$('session-panel');panel.hidden=false;
  const phase=element('p','A ligar…');phase.id='session-phase';phase.setAttribute('role','status');
  const presence=element('p','Jogadores ligados: —');presence.id='session-presence';
  const world=element('p','Relógio: —');world.id='session-world';
  const permit=element('p','Aguardando todos os participantes.');permit.id='session-permit';
  const checkpoint=element('p','Checkpoint privado: —');checkpoint.id='session-checkpoint';
  const recovery=element('p');recovery.id='session-recovery';
  const encounters=element('p');encounters.id='session-encounters';encounters.hidden=true;
  const battleEnter=element('button','Entrar no combate (distribuição automática original)');battleEnter.type='button';battleEnter.id='battle-enter';battleEnter.hidden=true;battleEnter.disabled=true;
  const battleAuto=element('button','Aprovar resolução automática original');battleAuto.type='button';battleAuto.id='battle-auto';battleAuto.hidden=true;battleAuto.disabled=true;
  const autoInfo=element('p');autoInfo.id='battle-auto-info';autoInfo.hidden=true;
  const surrenderPanel=field('Proposta de rendição');surrenderPanel.id='surrender-panel';surrenderPanel.hidden=true;
  const surrenderStatus=element('p');surrenderStatus.setAttribute('role','status');
  const surrenderYes=element('button','Aceitar rendição'),surrenderNo=element('button','Recusar rendição');
  surrenderYes.type=surrenderNo.type='button';surrenderYes.id='surrender-yes';surrenderNo.id='surrender-no';surrenderYes.disabled=surrenderNo.disabled=true;
  surrenderPanel.append(surrenderStatus,surrenderYes,surrenderNo);let surrenderRequest=null;
  for(const [button,choice] of [[surrenderYes,9],[surrenderNo,10]])button.addEventListener('click',()=>{
    if(button.disabled||surrenderRequest||!current?.surrender?.canVote)return;
    const offer=current.surrender;surrenderRequest={epoch:current.epoch,operation:offer.operation,revision:offer.revision,requestId:crypto.randomUUID().replaceAll('-',''),choice};
    surrenderYes.disabled=surrenderNo.disabled=true;
  });

  const placementPanel=field('Posicionamento original');placementPanel.id='placement-panel';placementPanel.hidden=true;
  const placementStatus=element('p');placementStatus.id='placement-status';placementStatus.setAttribute('role','status');
  const placementRows=element('div');placementRows.id='placement-rows';
  const placementMap=document.createElement('canvas');placementMap.id='placement-map';placementMap.width=320;placementMap.height=320;placementMap.style.maxWidth='100%';placementMap.style.border='1px solid currentColor';placementMap.setAttribute('aria-label','Esquema dos pontos de entrada legais do mercenário selecionado');
  const placementGroup=element('button','Agrupar pelo ponto selecionado'),placementConfirm=element('button','Confirmar posicionamento');
  placementGroup.type=placementConfirm.type='button';placementGroup.id='placement-group';placementConfirm.id='placement-confirm';
  placementPanel.append(placementStatus,placementRows,placementMap,placementGroup,placementConfirm);
  let placementRequest=null,placementKey=null,placementActive=null,placementValues=new Map(),placementSelects=new Map(),placementMessage='';
  function drawPlacement(){
    const ctx=placementMap.getContext('2d');ctx.clearRect(0,0,320,320);ctx.fillStyle='#252b20';ctx.fillRect(0,0,320,320);
    const offer=current?.placement,row=offer?.rows.find(r=>r.profile===placementActive);
    if(!row)return;
    const plot=(grid,color,size)=>{ctx.fillStyle=color;ctx.fillRect((grid%160)*2-size/2,Math.floor(grid/160)*2-size/2,size,size);};
    for(const g of row.choices)plot(g,'#aeab87',3);
    for(const r of offer.rows){const g=placementValues.get(r.profile);if(Number.isInteger(g))plot(g,r.profile===placementActive?'#eec477':'#91bda3',r.profile===placementActive?7:5);}
  }
  function setPlacement(profile,grid){
    const row=current?.placement?.rows.find(r=>r.profile===profile);if(!row||!row.choices.includes(grid)||!current.placement.canConfirm||placementRequest)return;
    placementValues.set(profile,grid);placementActive=profile;const select=placementSelects.get(profile);if(select)select.value=String(grid);
    drawPlacement();
  }
  placementMap.addEventListener('click',e=>{
    const row=current?.placement?.rows.find(r=>r.profile===placementActive);if(!row||!current.placement.canConfirm||placementRequest)return;
    const box=placementMap.getBoundingClientRect(),x=(e.clientX-box.left)*160/box.width,y=(e.clientY-box.top)*160/box.height;
    const dist=g=>(g%160-x)**2+(Math.floor(g/160)-y)**2;
    const nearest=[...row.choices].sort((a,b)=>dist(a)-dist(b)||a-b)[0];
    if(Number.isInteger(nearest)&&dist(nearest)<=25)setPlacement(row.profile,nearest);
  });
  placementGroup.addEventListener('click',()=>{
    const offer=current?.placement,row=offer?.rows.find(r=>r.profile===placementActive),grid=placementValues.get(placementActive);
    if(!offer?.canConfirm||placementRequest||!row||!Number.isInteger(grid))return;
    for(const p of offer.rows)if(p.group===row.group&&p.side===row.side&&p.choices.includes(grid))setPlacement(p.profile,grid);
    placementActive=row.profile;drawPlacement();
  });
  placementConfirm.addEventListener('click',()=>{
    const offer=current?.placement;if(!offer?.canConfirm||placementRequest)return;
    const entries=offer.rows.map(r=>({profile:r.profile,grid:placementValues.get(r.profile)}));
    if(entries.some((e,i)=>!offer.rows[i].choices.includes(e.grid)))return;
    placementRequest={epoch:current.epoch,operation:offer.operation,save:offer.save,requestId:crypto.randomUUID().replaceAll('-',''),entries};
    placementConfirm.disabled=placementGroup.disabled=true;
    for(const el of placementSelects.values())el.disabled=true;
  });
  function renderPlacement(data){
    const offer=data.placement;
    placementPanel.hidden=!offer;
    if(!offer){placementRequest=null;placementKey=null;placementValues.clear();placementSelects.clear();placementMessage='';return;}
    const key=data.epoch+':'+offer.operation+':'+offer.save;
    if(placementKey!==key){
      placementKey=key;placementRequest=null;placementMessage='';placementActive=offer.rows[0]?.profile??null;
      placementValues=new Map(offer.rows.map(r=>[r.profile,offer.selected?.find(e=>e.profile===r.profile)?.grid??r.current]));
      placementSelects.clear();placementRows.replaceChildren();
      for(const row of offer.rows){
        const label=element('label','Mercenário '+row.profile+' · grupo '+row.group+' ');
        const select=element('select');select.dataset.profile=String(row.profile);select.setAttribute('aria-label','Posição do mercenário '+row.profile);
        for(const grid of row.choices){const option=element('option','Coluna '+(grid%160)+' · Linha '+Math.floor(grid/160));option.value=String(grid);select.append(option);}
        select.value=String(placementValues.get(row.profile));
        select.addEventListener('focus',()=>{placementActive=row.profile;drawPlacement();});
        select.addEventListener('change',()=>setPlacement(row.profile,Number(select.value)));
        label.append(select);placementRows.append(label);placementSelects.set(row.profile,select);
      }
    }
    if(placementRequest&&data.placementReply?.requestId===placementRequest.requestId){
      placementMessage=data.placementReply.result==='applied'?'Posicionamento confirmado.':'Posicionamento: '+data.placementReply.result;
      placementRequest=null;
    }
    const enabled=offer.canConfirm&&!placementRequest;
    for(const el of placementSelects.values())el.disabled=!enabled;
    placementConfirm.disabled=placementGroup.disabled=!enabled;
    placementStatus.textContent=placementRequest?'A confirmar…':offer.canConfirm?(placementMessage||'Escolhe o ponto original de entrada de cada mercenário. As escolhas do grupo são ajustadas a posições distintas pelo motor original.'):'Posicionamento confirmado. A aguardar os restantes participantes.';
    drawPlacement();
  }
  const battleResult=element('p');battleResult.id='battle-entry-result';battleResult.setAttribute('role','status');
  const roundInfo=element('p');roundInfo.id='combat-round';roundInfo.hidden=true;
  const turnEnd=element('button','Terminar turno');turnEnd.type='button';turnEnd.id='end-turn';turnEnd.hidden=true;turnEnd.disabled=true;
  turnEnd.addEventListener('click',()=>{
    if(turnEnd.disabled||battleRequest||!current?.round||!current?.encounter?.active)return;
    const r=current.round,active=current.encounter.active;const own=myRoster.find(m=>m.state==='active'&&!m.between&&m.x===active.x&&m.y===active.y&&m.z===active.z);
    if(!own)return;
    battleRequest={epoch:current.epoch,rev:current.world,actor:own.profile,action:'end-turn',turnEncounter:r.encounter,turnRound:r.round,turnIndex:r.index,turnGeneration:current.generation,turnInterrupt:r.interrupt,requestId:crypto.randomUUID().replaceAll('-','')};
    try{sessionStorage.setItem(battleKey,JSON.stringify(battleRequest));}catch{}
    turnEnd.disabled=true;battleResult.textContent='Fim do turno por confirmar…';
  });
  const battleKey='sc13-battle-entry:'+account+':'+c.id;
  let battleRequest=null;
  try{const saved=JSON.parse(sessionStorage.getItem(battleKey)||'null');if(['battle-enter','battle-auto','end-turn'].includes(saved?.action)&&/^[a-f0-9]{32}$/.test(saved.requestId))battleRequest=saved;}catch{}
  battleEnter.addEventListener('click',()=>{
    if(battleEnter.disabled||battleRequest||!current?.encounter?.active)return;
    const active=current.encounter.active;const own=myRoster.find(m=>m.state==='active'&&!m.between&&m.x===active.x&&m.y===active.y&&m.z===active.z);
    if(!own)return;
    battleRequest={epoch:current.epoch,rev:current.world,actor:own.profile,action:'battle-enter',battleGroup:active.group,requestId:crypto.randomUUID().replaceAll('-','')};
    try{sessionStorage.setItem(battleKey,JSON.stringify(battleRequest));}catch{}
    battleEnter.disabled=true;battleResult.textContent='Entrada por confirmar…';
  });
  battleAuto.addEventListener('click',()=>{
    if(battleAuto.disabled||battleRequest||!current?.encounter?.active)return;
    const active=current.encounter.active;const own=myRoster.find(m=>m.state==='active'&&!m.between&&m.x===active.x&&m.y===active.y&&m.z===active.z);
    if(!own)return;
    battleRequest={epoch:current.epoch,rev:current.world,actor:own.profile,action:'battle-auto',battleGroup:active.group,requestId:crypto.randomUUID().replaceAll('-','')};
    try{sessionStorage.setItem(battleKey,JSON.stringify(battleRequest));}catch{}
    battleAuto.disabled=true;battleResult.textContent='Resolução automática por confirmar…';
  });
  const own=element('p','IMP: —');own.id='session-own-profile';
  const speed=element('button','Pedir avanço do relógio');speed.type='button';speed.disabled=true;
  const clockSelect=element('select'),clockInfo=element('p','Velocidade conjunta: pausa');clockInfo.id='strategic-clock-info';
  for(const [value,label] of [[0,'Pausa'],[2,'5 minutos'],[3,'30 minutos'],[4,'60 minutos']]){const o=element('option',label);o.value=String(value);clockSelect.append(o);}
  clockSelect.disabled=true;const clockLabel=labeled('Velocidade estratégica',clockSelect);clockLabel.hidden=true;clockInfo.hidden=true;
  const retry=element('button','Voltar a ligar');retry.type='button';retry.hidden=true;
  const exit=element('button','Sair da sessão');exit.type='button';
  const comms=element('button','Comunicações');comms.type='button';comms.hidden=true;comms.addEventListener('click',async()=>{(await import('/coop/communications.mjs')).openCommunications(c.id,account);});
  exit.addEventListener('click',closeSession);retry.addEventListener('click',()=>openSession(c));
  panel.append(element('h2','Sessão cooperativa / '+c.name),element('p','Prova de sessão: presença, relógio e checkpoints. Controlos de jogo completos ainda não disponíveis.'),phase,presence,world,permit,checkpoint,recovery,encounters,battleEnter,battleAuto,autoInfo,placementPanel,surrenderPanel,roundInfo,turnEnd,battleResult,own,speed,clockLabel,clockInfo,comms,retry,exit);
  const parallelPanel=field('Sectores independentes'),parallelVote=element('button','Entrar em sectores independentes'),parallelCancel=element('button','Cancelar aprovação'),parallelInfo=element('p');parallelPanel.hidden=true;parallelVote.type=parallelCancel.type='button';parallelPanel.append(parallelInfo,parallelVote,parallelCancel);panel.append(parallelPanel);
  // Temporary session proof controls; final M2 finances are integrated
  // into the original laptop rather than this pre-game proof panel.
  const narrativePanel=field('Cena narrativa original');narrativePanel.hidden=true;const narrativeStatus=element('p'),narrativeLines=element('ol');narrativeLines.id='narrative-lines';narrativePanel.append(narrativeStatus,narrativeLines);panel.append(narrativePanel);
  const journalPanel=field('Diário de campanha');journalPanel.hidden=true;const journal=element('ol');journal.id='quest-history';journalPanel.append(journal);panel.append(journalPanel);
  const rosterPanel=field('Equipa própria / prova de grupos');rosterPanel.hidden=true;
  const rosterList=element('ul');rosterList.id='own-roster';rosterPanel.append(rosterList);panel.append(rosterPanel);
  const inventoryPanel=field('Inventário próprio / prova de posse');inventoryPanel.hidden=true;
  const inventoryActor=element('select'),inventoryList=element('ul');inventoryList.id='own-inventory';
  inventoryPanel.append(labeled('Mercenário do inventário',inventoryActor),inventoryList);panel.append(inventoryPanel);
  let privateInventory=[];
  function renderInventory(){
    inventoryList.replaceChildren();
    const profile=Number(inventoryActor.value);
    for(const entry of privateInventory.filter(x=>x.profile===profile&&x.item>0)){
      const row=element('li','Slot '+entry.slot+' · '+(entry.money>0?'Dinheiro $'+entry.money:'Objeto #'+entry.item+' · '+entry.count+' unidade(s) · Condição '+entry.condition));
      row.dataset.slot=String(entry.slot);row.dataset.item=String(entry.item);inventoryList.append(row);
    }
  }
  function showInventory(entries){
    privateInventory=entries;const previous=inventoryActor.value;inventoryActor.replaceChildren();
    for(const profile of [...new Set(entries.map(x=>x.profile))]){
      const option=element('option','Mercenário #'+profile);option.value=String(profile);inventoryActor.append(option);
    }
    if([...inventoryActor.options].some(o=>o.value===previous))inventoryActor.value=previous;
    renderInventory();
  }
  inventoryActor.addEventListener('change',renderInventory);
  const tradePanel=field('Troca de equipamento / prova de consentimento');tradePanel.hidden=true;
  const tradeSource=element('select'),tradeTarget=element('select'),tradeChoice=element('select'),tradePocket=element('select');
  for(const m of c.members.filter(m=>!m.isYou)){const o=element('option',m.name);o.value=String(m.slot);tradeTarget.append(o);}
  const tradeOffer=element('button','Propor objeto'),tradeAccept=element('button','Aceitar objeto'),tradeCancel=element('button','Cancelar ou recusar objeto'),tradeRetry=element('button','Repetir troca por confirmar'),tradeResult=element('p');
  tradeResult.id='trade-result';tradeResult.setAttribute('role','status');
  for(const b of [tradeOffer,tradeAccept,tradeCancel,tradeRetry]){b.type='button';b.disabled=true;}
  tradeRetry.hidden=true;
  tradePanel.append(labeled('Objeto próprio a oferecer',tradeSource),labeled('Destinatário do objeto',tradeTarget),tradeOffer,
    labeled('Propostas de objetos',tradeChoice),labeled('Bolso próprio vazio',tradePocket),tradeAccept,tradeCancel,tradeRetry,tradeResult);panel.append(tradePanel);
  const tradeKey='sc13-item-trade:'+account+':'+c.id;
  let tradeOffers=[],pendingTrade=null,sendTrade=false,privateInventoryRev=0;
  try{
    const v=JSON.parse(sessionStorage.getItem(tradeKey)||'null');
    if(v&&/^[0-9a-f]{32}$/.test(v.requestId)&&Number.isSafeInteger(v.epoch)&&v.epoch>0&&Number.isSafeInteger(v.generation)&&v.generation>=0&&['offer','cancel','accept'].includes(v.action))pendingTrade=v;
  }catch{}
  const persistTrade=()=>{try{if(pendingTrade)sessionStorage.setItem(tradeKey,JSON.stringify(pendingTrade));else sessionStorage.removeItem(tradeKey);}catch{}};
  if(pendingTrade)tradeResult.textContent='Troca por confirmar da sessão anterior.';
  const itemKey=x=>x.profile+':'+x.slot;
  function refreshTradeInventory(){
    for(const [select,entries] of [[tradeSource,privateInventory.filter(x=>x.slot>=7&&x.item>0)],[tradePocket,privateInventory.filter(x=>x.slot>=7&&x.item===0)]]){
      const previous=select.value;select.replaceChildren();
      for(const x of entries){const o=element('option','#'+x.profile+' · Bolso '+x.slot+(x.item?' · Objeto #'+x.item+' ×'+x.count:''));o.value=itemKey(x);select.append(o);}
      if([...select.options].some(o=>o.value===previous))select.value=previous;
    }
  }
  function showTradeOffers(entries){
    const previous=tradeChoice.value;tradeOffers=entries;tradeChoice.replaceChildren();
    for(const x of entries){const o=element('option',(x.outgoing?'Enviada':'Recebida')+' · Objeto #'+x.item+' ×'+x.count+' · Condição '+x.condition);o.value=x.id;tradeChoice.append(o);}
    if(entries.some(x=>x.id===previous))tradeChoice.value=previous;
  }
  const alliedPanel=field('Informação estratégica partilhada');alliedPanel.hidden=true;
  const alliedList=element('ul');alliedList.id='allied-locations';alliedPanel.append(alliedList);panel.append(alliedPanel);
  const movePanel=field('Deslocações / prova de grupos');movePanel.hidden=true;
  const moveSelect=element('select'),moveDestination=element('input'),moveSubmit=element('button','Planear deslocação');
  moveDestination.placeholder='B14';moveDestination.maxLength=3;moveSubmit.type='button';moveSubmit.disabled=true;
  const moveRetry=element('button','Repetir deslocação por confirmar'),moveResult=element('p');
  moveRetry.type='button';moveRetry.hidden=true;moveRetry.disabled=true;moveResult.id='move-result';moveResult.setAttribute('role','status');
  movePanel.append(labeled('Grupo próprio a pé',moveSelect),labeled('Sector destino',moveDestination),moveSubmit,moveRetry,moveResult);panel.append(movePanel);
  const vehiclesPanel=field('Transportes comuns');vehiclesPanel.hidden=true;
  const vehicleSelect=element('select'),vehicleDetails=element('p','Nenhum transporte disponível.'),vehicleReserve=element('button','Reservar veículo'),vehicleRelease=element('button','Libertar reserva'),vehicleRetry=element('button','Repetir reserva por confirmar'),vehicleResult=element('p');
  vehicleSelect.id='vehicle-list';vehicleDetails.id='vehicle-details';vehicleResult.id='vehicle-result';vehicleResult.setAttribute('role','status');
  for(const b of [vehicleReserve,vehicleRelease,vehicleRetry]){b.type='button';b.disabled=true;}vehicleRetry.hidden=true;
  vehiclesPanel.append(labeled('Veículo comum',vehicleSelect),vehicleDetails,vehicleReserve,vehicleRelease,vehicleRetry,vehicleResult,element('p','A reserva não executa uma viagem nem cobra dinheiro.'));panel.append(vehiclesPanel);
  const vehicleKey='sc13-vehicle:'+account+':'+c.id,vehicleNames={1:'Hummer',2:'Carrinha dos gelados',5:'Helicóptero'};
  let pendingVehicle=null,vehicleSending=false,vehicleReplyGeneration=-1,vehicleSignature='';
  try{const v=JSON.parse(sessionStorage.getItem(vehicleKey)||'null');if(v&&/^[a-f0-9]{32}$/.test(v.requestId)&&Number.isSafeInteger(v.epoch)&&v.epoch>0&&Number.isSafeInteger(v.generation)&&v.generation>=0&&Number.isSafeInteger(v.catalogueRev)&&v.catalogueRev>0&&Number.isInteger(v.vehicle)&&v.vehicle>=0&&v.vehicle<10&&typeof v.acquire==='boolean')pendingVehicle=v;}catch{}
  const persistVehicle=()=>{try{if(pendingVehicle)sessionStorage.setItem(vehicleKey,JSON.stringify(pendingVehicle));else sessionStorage.removeItem(vehicleKey);}catch{}};
  if(pendingVehicle)vehicleResult.textContent='Reserva por confirmar da sessão anterior.';
  function vehicleControls(){
    vehiclesPanel.hidden=!current?.vehicleReservationEnabled;
    const entries=current?.vehicles?.offers??[],previous=vehicleSelect.value;
    const sig=JSON.stringify(entries.map(x=>[x.id,x.type,x.x,x.y,x.owner]));
    if(sig!==vehicleSignature){vehicleSignature=sig;vehicleSelect.replaceChildren(...entries.map(v=>{const o=element('option',(vehicleNames[v.type]??'Veículo')+' · '+sectorLabel(v.x,v.y)+(v.owner?' · Jogador '+v.owner:''));o.value=String(v.id);return o;}));if(entries.some(x=>String(x.id)===previous))vehicleSelect.value=previous;}
    const v=entries.find(x=>String(x.id)===vehicleSelect.value);
    vehicleDetails.textContent=v?(v.moving?'Em deslocação':v.ready?'Disponível':'Indisponível')+' · '+v.occupied+'/'+v.seats+' lugares'+(v.owner?' · Reserva: jogador '+v.owner:' · Sem reserva'):'Nenhum transporte descoberto e acessível.';
    const active=!!current?.vehicleReservationEnabled&&current.generation>=vehicleReplyGeneration&&!pendingVehicle&&!vehicleSending&&!pendingMove&&!pendingTrade&&!pendingSquad&&!pendingSector&&!pendingHire&&!pendingTransfer&&!pendingContract&&!pendingCommon&&!pendingCredit;
    vehicleReserve.disabled=!(active&&v?.canReserve);vehicleRelease.disabled=!(active&&v?.canRelease);
    vehicleRetry.hidden=!pendingVehicle;vehicleRetry.disabled=!pendingVehicle||vehicleSending||!current?.vehicleReservationEnabled;
  }
  async function sendVehicle(){
    if(!pendingVehicle||vehicleSending)return;vehicleSending=true;vehicleControls();vehicleResult.textContent='Reserva por confirmar…';
    try{const r=await call('/'+c.id+'/vehicle-reservation',pendingVehicle);
      if(r?.requestId!==pendingVehicle.requestId)throw Error('Resposta da reserva inválida.');
      pendingVehicle=null;persistVehicle();vehicleReplyGeneration=r.generation;
      vehicleResult.textContent=({reserved:'Reserva confirmada.',released:'Reserva libertada.','already-reserved':'O veículo já está reservado por ti.','reserved-by-peer':'O veículo está reservado por outro jogador.',unavailable:'Veículo indisponível pelas regras originais.',forbidden:'Reserva não autorizada.',busy:'Outro pedido está em execução.',absent:'A campanha aguarda os jogadores.','stale-view':'Campanha alterada; confirma novamente.','stale-catalogue':'Disponibilidade alterada; confirma novamente.'})[r.result]||'Reserva não aplicada.';
    }catch(e){if([400,401,403,404,409].includes(e.httpStatus)){pendingVehicle=null;persistVehicle();vehicleResult.textContent=e.message;}else vehicleResult.textContent='Envio por confirmar. Podes repetir sem duplicar.';}
    finally{vehicleSending=false;vehicleControls();}
  }
  function queueVehicle(acquire){
    const v=current?.vehicles?.offers?.find(x=>String(x.id)===vehicleSelect.value);
    if(!v||pendingVehicle||vehicleSending||(acquire?!v.canReserve:!v.canRelease))return;
    pendingVehicle={epoch:current.epoch,generation:current.generation,catalogueRev:current.vehicles.revision,requestId:crypto.randomUUID().replaceAll('-',''),vehicle:v.id,acquire};
    persistVehicle();void sendVehicle();
  }
  vehicleSelect.addEventListener('change',vehicleControls);vehicleReserve.addEventListener('click',()=>queueVehicle(true));vehicleRelease.addEventListener('click',()=>queueVehicle(false));vehicleRetry.addEventListener('click',()=>{void sendVehicle();});
  const moveKey='sc13-group-move:'+account+':'+c.id;
  let myRoster=[],myRosterRevision=0,pendingMove=null,sendMove=false;
  try{
    const v=JSON.parse(sessionStorage.getItem(moveKey)||'null');
    if(v&&/^[0-9a-f]{32}$/.test(v.requestId)&&Number.isSafeInteger(v.epoch)&&v.epoch>0&&Number.isSafeInteger(v.generation)&&v.generation>=0&&Number.isSafeInteger(v.rosterRev)&&v.rosterRev>0&&Number.isInteger(v.actor)&&Number.isInteger(v.group)&&Number.isInteger(v.x)&&Number.isInteger(v.y))pendingMove=v;
  }catch{}
  const persistMove=()=>{try{if(pendingMove)sessionStorage.setItem(moveKey,JSON.stringify(pendingMove));else sessionStorage.removeItem(moveKey);}catch{}};
  if(pendingMove)moveResult.textContent='Deslocação por confirmar da sessão anterior.';
  const squadPanel=field('Organizar grupos / prova estratégica');squadPanel.hidden=true;
  const squadActor=element('select'),squadTarget=element('select'),squadSplit=element('button','Separar em novo grupo'),squadJoin=element('button','Juntar ao grupo próprio'),squadRetry=element('button','Repetir organização por confirmar'),squadResult=element('p');
  const squadDoctor=element('button','Atribuir como médico'),squadPatient=element('button','Atribuir como paciente'),squadRepair=element('button','Reparar equipamento próprio'),squadTraining=element('select'),squadTrain=element('button','Treinar individualmente'),squadTeach=element('button','Ensinar aliados'),squadLearn=element('button','Aprender com instrutor');
  const trainingNames=['Força','Destreza','Agilidade','Saúde','Pontaria','Medicina','Mecânica','Liderança','Explosivos'];trainingNames.forEach((name,i)=>squadTraining.append(new Option(name,String(i))));
  squadResult.id='squad-result';squadResult.setAttribute('role','status');
  for(const b of [squadSplit,squadJoin,squadDoctor,squadPatient,squadRepair,squadTrain,squadTeach,squadLearn,squadRetry]){b.type='button';b.disabled=true;}
  squadRetry.hidden=true;
  squadPanel.append(labeled('Mercenário a reorganizar',squadActor),labeled('Grupo próprio de destino',squadTarget),squadSplit,squadJoin,squadDoctor,squadPatient,squadRepair,labeled('Atributo a treinar',squadTraining),squadTrain,squadTeach,squadLearn,squadRetry,squadResult);panel.append(squadPanel);
  const squadKey='sc13-squad-assign:'+account+':'+c.id;
  let pendingSquad=null,sendSquad=false;
  try{
    const v=JSON.parse(sessionStorage.getItem(squadKey)||'null');
    if(v&&/^[0-9a-f]{32}$/.test(v.requestId)&&Number.isSafeInteger(v.epoch)&&v.epoch>0&&Number.isSafeInteger(v.generation)&&v.generation>=0&&['split','join'].includes(v.action))pendingSquad=v;
  }catch{}
  const persistSquad=()=>{try{if(pendingSquad)sessionStorage.setItem(squadKey,JSON.stringify(pendingSquad));else sessionStorage.removeItem(squadKey);}catch{}};
  if(pendingSquad)squadResult.textContent='Organização por confirmar da sessão anterior.';
  const sectorPanel=field('Sector tático / prova de transição');sectorPanel.hidden=true;
  const sectorActor=element('select'),sectorEnter=element('button','Entrar no sector'),sectorLeave=element('button','Voltar ao mapa estratégico'),sectorRetry=element('button','Repetir entrada por confirmar'),sectorResult=element('p'),sectorStatus=element('p');
  sectorResult.id='sector-result';sectorResult.setAttribute('role','status');
  for(const b of [sectorEnter,sectorLeave,sectorRetry]){b.type='button';b.disabled=true;}
  sectorRetry.hidden=true;sectorPanel.append(sectorStatus,labeled('Mercenário no sector',sectorActor),sectorEnter,sectorLeave,sectorRetry,sectorResult);panel.append(sectorPanel);
  const sectorKey='sc13-sector-visit:'+account+':'+c.id;
  let pendingSector=null,sendSector=false;
  try{
    const v=JSON.parse(sessionStorage.getItem(sectorKey)||'null');
    if(v&&/^[0-9a-f]{32}$/.test(v.requestId)&&Number.isSafeInteger(v.epoch)&&v.epoch>0&&Number.isSafeInteger(v.generation)&&v.generation>=0&&['enter','leave'].includes(v.action))pendingSector=v;
  }catch{}
  const persistSector=()=>{try{if(pendingSector)sessionStorage.setItem(sectorKey,JSON.stringify(pendingSector));else sessionStorage.removeItem(sectorKey);}catch{}};
  if(pendingSector)sectorResult.textContent='Entrada ou saída por confirmar da sessão anterior.';
  const finances=field('Finanças / prova de sessão');finances.hidden=true;
  const balances=element('p','Saldo confirmado: —');balances.id='wallet-balances';
  const form=element('form'),dest=element('select'),amount=element('input');
  const treasuryOption=element('option','Tesouraria comum');treasuryOption.value='0';dest.append(treasuryOption);
  for(const m of c.members.filter(m=>!m.isYou)){const o=element('option',m.name);o.value=String(m.slot);dest.append(o);}
  amount.type='number';amount.required=true;amount.min='1';amount.max='2147483647';amount.step='1';
  const submit=element('button','Transferir');submit.type='submit';submit.disabled=true;
  const walletRetry=element('button','Repetir pedido por confirmar');walletRetry.type='button';walletRetry.hidden=true;
  const walletResult=element('p');walletResult.id='wallet-result';walletResult.setAttribute('role','status');
  form.append(labeled('Destino da transferência',dest),labeled('Montante da transferência',amount),submit);
  finances.append(balances,form,walletRetry,walletResult);panel.append(finances);
  const aim=field('A.I.M. / prova de recrutamento');aim.hidden=true;
  const aimForm=element('form'),merc=element('select'),duration=element('select'),gear=element('input');
  for(const days of [1,7,14]){const o=element('option',days+' dia(s)');o.value=String(days);duration.append(o);}
  gear.type='checkbox';
  const quote=element('p','Cotação: —');quote.id='aim-quote';
  const aimStats=element('div');aimStats.id='aim-profile-stats';aimStats.hidden=true;
  const aimTraits=['Sem aptidão','Arrombamento','Corpo a corpo','Eletrónica','Night Ops','Arremesso','Ensino','Armas pesadas','Armas automáticas','Stealthy','Ambidestro','Furto','Artes marciais','Facas','No telhado','Camuflagem'];
  const hireButton=element('button','Contratar');hireButton.type='submit';hireButton.disabled=true;
  const hireRetry=element('button','Repetir contratação por confirmar');hireRetry.type='button';hireRetry.hidden=true;
  const hireResult=element('p');hireResult.id='aim-result';hireResult.setAttribute('role','status');
  const owned=element('ul');owned.id='aim-owned';
  aimForm.append(labeled('Mercenário AIM',merc),aimStats,labeled('Duração do contrato',duration),labeled('Comprar equipamento',gear),quote,hireButton);
  aim.append(aimForm,hireRetry,hireResult,element('p','Mercenários próprios contratados'),owned);panel.append(aim);
  const contracts=field('Contratos AIM / prova de sessão');contracts.hidden=true;
  const contractForm=element('form'),contractMerc=element('select'),contractDays=element('select'),recipient=element('select');
  for(const days of [1,7,14]){const o=element('option',days+' dia(s)');o.value=String(days);contractDays.append(o);}
  for(const m of c.members.filter(m=>!m.isYou)){const o=element('option',m.name);o.value=String(m.slot);recipient.append(o);}
  const contractQuote=element('p','Renovação: —');contractQuote.id='contract-quote';
  const renew=element('button','Renovar contrato'),propose=element('button','Propor transferência');
  renew.type=propose.type='button';renew.disabled=propose.disabled=true;
  contractForm.append(labeled('Mercenário próprio',contractMerc),labeled('Dias do novo contrato',contractDays),contractQuote,renew,
    labeled('Destinatário do contrato',recipient),propose);
  const offerSelect=element('select'),offerQuote=element('p','Proposta: —');offerQuote.id='offer-quote';
  const acceptOffer=element('button','Aceitar transferência de mercenário'),cancelOffer=element('button','Cancelar ou recusar proposta');
  acceptOffer.type=cancelOffer.type='button';acceptOffer.disabled=cancelOffer.disabled=true;
  const contractRetry=element('button','Repetir operação de contrato por confirmar');contractRetry.type='button';contractRetry.hidden=true;
  const contractResult=element('p');contractResult.id='contract-result';contractResult.setAttribute('role','status');
  contracts.append(contractForm,labeled('Propostas de contrato',offerSelect),offerQuote,acceptOffer,cancelOffer,contractRetry,contractResult);panel.append(contracts);
  const commonPanel=field('Tesouraria / prova de votação');commonPanel.hidden=true;
  const militiaSelect=element('select'),proposeMilitia=element('button','Propor e aprovar treino de milícia');
  proposeMilitia.type='button';proposeMilitia.disabled=true;
  const commonSelect=element('select'),commonDetails=element('p','Nenhuma proposta.');commonDetails.id='common-details';
  const commonYes=element('button','Aprovar despesa comum'),commonNo=element('button','Recusar despesa comum');
  commonYes.type=commonNo.type='button';commonYes.disabled=commonNo.disabled=true;
  const commonRetry=element('button','Repetir votação por confirmar');commonRetry.type='button';commonRetry.hidden=true;
  const commonResult=element('p');commonResult.id='common-result';commonResult.setAttribute('role','status');
  commonPanel.append(labeled('Treinador e sector',militiaSelect),proposeMilitia,labeled('Propostas de despesa comum',commonSelect),
    commonDetails,commonYes,commonNo,commonRetry,commonResult);panel.append(commonPanel);
  const creditPanel=field('M.E.R.C. / prova de crédito');creditPanel.hidden=true;
  const creditInfo=element('p','Conta M.E.R.C. indisponível.');creditInfo.id='credit-info';
  const creditOpen=element('button','Abrir conta MERC'),creditHire=element('button','Contratar a crédito'),creditPay=element('button','Pagar dívida');
  const creditMerc=element('select'),creditDebt=element('select'),creditQuote=element('p','—');
  const creditRetry=element('button','Repetir operação MERC por confirmar'),creditResult=element('p');creditResult.id='credit-result';creditResult.setAttribute('role','status');
  for(const b of [creditOpen,creditHire,creditPay,creditRetry]){b.type='button';b.disabled=true;}
  creditRetry.hidden=true;
  creditPanel.append(creditInfo,creditOpen,labeled('Mercenário MERC',creditMerc),creditQuote,creditHire,labeled('Dívidas pessoais MERC',creditDebt),creditPay,creditRetry,creditResult);panel.append(creditPanel);
  const creditKey='sc13-merc-credit:'+account+':'+c.id;
  let creditCatalog=null,creditState=null,creditGeneration=-1,creditLoadedGeneration=-1,pendingCredit=null,sendCredit=false;
  try{
    const v=JSON.parse(sessionStorage.getItem(creditKey)||'null');
    if(v&&/^[0-9a-f]{32}$/.test(v.requestId)&&Number.isSafeInteger(v.epoch)&&v.epoch>0&&Number.isSafeInteger(v.generation)&&v.generation>=0&&['open','hire','pay'].includes(v.action))pendingCredit=v;
  }catch{}
  const persistCredit=()=>{try{if(pendingCredit)sessionStorage.setItem(creditKey,JSON.stringify(pendingCredit));else sessionStorage.removeItem(creditKey);}catch{}};
  if(pendingCredit)creditResult.textContent='Operação MERC por confirmar da sessão anterior.';
  const commonKey='sc13-common-militia:'+account+':'+c.id;
  let militia=null,commonProposals=[],commonGeneration=-1,commonLoadedGeneration=-1,pendingCommon=null,sendCommon=false;
  try{
    const v=JSON.parse(sessionStorage.getItem(commonKey)||'null');
    if(v&&/^[0-9a-f]{32}$/.test(v.requestId)&&Number.isSafeInteger(v.epoch)&&v.epoch>0&&Number.isSafeInteger(v.generation)&&v.generation>=0&&
       ['propose','vote'].includes(v.action))pendingCommon=v;
  }catch{}
  const persistCommon=()=>{try{if(pendingCommon)sessionStorage.setItem(commonKey,JSON.stringify(pendingCommon));else sessionStorage.removeItem(commonKey);}catch{}};
  if(pendingCommon)commonResult.textContent='Voto ou proposta por confirmar da sessão anterior.';
  const contractKey='sc13-aim-contract:'+account+':'+c.id;
  let contractOffers=[],pendingContract=null,sendContract=false;
  try{
    const v=JSON.parse(sessionStorage.getItem(contractKey)||'null');
    if(v&&/^[0-9a-f]{32}$/.test(v.requestId)&&Number.isSafeInteger(v.epoch)&&v.epoch>0&&Number.isSafeInteger(v.generation)&&v.generation>=0&&
       ['offer','cancel','renew','accept'].includes(v.action))pendingContract=v;
  }catch{}
  const persistContract=()=>{try{if(pendingContract)sessionStorage.setItem(contractKey,JSON.stringify(pendingContract));else sessionStorage.removeItem(contractKey);}catch{}};
  if(pendingContract)contractResult.textContent='Operação de contrato por confirmar da sessão anterior.';
  const hireKey='sc13-aim-hire:'+account+':'+c.id;
  let catalog=null,ownRecruits=[],recruitGeneration=-1,loadedRecruitGeneration=-1,pendingHire=null,sendHire=false;
  try{
    const v=JSON.parse(sessionStorage.getItem(hireKey)||'null');
    if(v&&/^[0-9a-f]{32}$/.test(v.requestId)&&Number.isSafeInteger(v.epoch)&&v.epoch>0&&
       Number.isSafeInteger(v.generation)&&v.generation>=0&&Number.isSafeInteger(v.catalogueRev)&&v.catalogueRev>0&&
       Number.isInteger(v.profile)&&v.profile>=0&&v.profile<200&&[1,7,14].includes(v.days)&&typeof v.gear==='boolean'&&
       Number.isInteger(v.total)&&v.total>0&&v.total<=2147483647)pendingHire=v;
  }catch{}
  const persistHire=()=>{try{if(pendingHire)sessionStorage.setItem(hireKey,JSON.stringify(pendingHire));else sessionStorage.removeItem(hireKey);}catch{}};
  if(pendingHire)hireResult.textContent='Contratação por confirmar da sessão anterior.';
  const walletKey='sc13-wallet-transfer:'+account+':'+c.id;
  let pendingTransfer=null,sendPending=false,walletGeneration=-1,currentWallet=null;
  try{
    const v=JSON.parse(sessionStorage.getItem(walletKey)||'null');
    if(v&&/^[0-9a-f]{32}$/.test(v.requestId)&&Number.isSafeInteger(v.epoch)&&v.epoch>0&&
       Number.isSafeInteger(v.generation)&&v.generation>=0&&Number.isInteger(v.destinationSlot)&&v.destinationSlot>=0&&v.destinationSlot<=10&&
       Number.isInteger(v.amount)&&v.amount>0&&v.amount<=2147483647)pendingTransfer=v;
  }catch{}
  const persistTransfer=()=>{try{if(pendingTransfer)sessionStorage.setItem(walletKey,JSON.stringify(pendingTransfer));else sessionStorage.removeItem(walletKey);}catch{}};
  if(pendingTransfer)walletResult.textContent='Transferência por confirmar da sessão anterior.';
  let current=null;
  const manualPanel=field('Gravações da campanha');manualPanel.hidden=true;
  const manualName=element('input');manualName.id='manual-name';manualName.maxLength=64;manualName.placeholder='Nome da gravação';
  const manualSave=element('button','Guardar campanha');manualSave.id='manual-save';
  const manualSelect=element('select');manualSelect.id='manual-select';
  const manualPropose=element('button','Propor carregar');manualPropose.id='manual-propose';
  const manualYes=element('button','Aprovar restauro'),manualNo=element('button','Recusar restauro');
  manualYes.id='manual-yes';manualNo.id='manual-no';
  const manualVotes=element('p');manualVotes.id='manual-votes';
  const manualResult=element('p');manualResult.id='manual-result';manualResult.setAttribute('role','status');
  manualPanel.append(element('p','Em pausa, guarda o estado atual. O restauro exige aprovação explícita de todo o grupo, incluindo observadores. É criada uma cópia antes de voltar atrás.'),
    labeled('Nome da gravação',manualName),manualSave,labeled('Gravações privadas',manualSelect),manualPropose,manualVotes,manualYes,manualNo,manualResult);
  checkpoint.after(manualPanel);
  let manualData=null,manualPending=false,manualFetch=false,manualLastFetch=0;
  const manualStatus={saved:'Campanha guardada.',pending:'Proposta registada. A aguardar aprovação do grupo.',applied:'Restauro aprovado. Volta a ligar à sessão.',rejected:'Restauro recusado. Campanha inalterada.',stale:'A campanha mudou. Cria nova proposta.',busy:'Aguarda uma pausa e gravação estáveis.',absent:'É necessário que o grupo esteja ligado.',limit:'Limite de gravações atingido; nenhuma gravação foi apagada.',incompatible:'Gravação incompatível ou inválida.',unavailable:'Gravação indisponível.',forbidden:'Ação não autorizada.',conflict:'Pedido em conflito.'};
  const getBallot=()=>manualData?.ballots.find(b=>b.status==='pending');
  function manualControls(){
    const b=getBallot(),me=b?.voters.find(v=>v.isYou),valid=!!(current?.manualReady&&manualData?.epoch===current.epoch&&manualData?.generation===current.generation&&!manualData.dirty&&!manualPending&&ws===liveSocket&&ws.readyState===WebSocket.OPEN);
    manualSave.disabled=!(valid&&!current.observer&&current.online===current.required&&manualName.value.trim());
    manualPropose.disabled=!(valid&&current.manualVotersPresent&&manualSelect.value&&!b);
    const vote=valid&&current.manualVotersPresent&&b&&me?.vote===null;
    manualYes.disabled=manualNo.disabled=!vote;manualYes.hidden=manualNo.hidden=!b;
    if(b){const name=manualData.saves.find(s=>s.id===b.saveId)?.name||'Gravação';manualVotes.textContent=name+' · '+b.voters.map(v=>'Jogador '+v.slot+(v.isYou?' (tu)':'')+': '+(v.vote===true?'Aprovado':v.vote===false?'Recusado':'Pendente')).join(' · ');}
    else {const last=manualData?.ballots[0];manualVotes.textContent=last?('Última proposta: '+(manualStatus[last.status]||last.status)):'Não há proposta de restauro.';}
  }
  async function refreshManual(force=false){
    if(!current?.manualSavesEnabled||manualFetch||(!force&&Date.now()-manualLastFetch<1500))return;
    manualFetch=true;manualLastFetch=Date.now();
    try{
      const data=await call('/'+c.id+'/manual-saves');
      if(ws!==liveSocket)return;
      manualData=data;const chosen=manualSelect.value;
      manualSelect.replaceChildren(...data.saves.filter(x=>x.compatible).map(x=>new Option(x.name+' · revisão '+x.generation+' · Dia '+(Math.floor(x.world/86400)),x.id)));
      if([...manualSelect.options].some(o=>o.value===chosen))manualSelect.value=chosen;
    }catch{manualData=null;}
    finally{manualFetch=false;if(ws===liveSocket)manualControls();}
  }
  async function manualPost(action,extra){
    if(!current||manualPending)return;
    const source=current;manualPending=true;manualControls();
    try{
      const reply=await call('/'+c.id+'/manual-saves',{action,requestId:crypto.randomUUID().replaceAll('-',''),epoch:source.epoch,generation:source.generation,...extra});
      manualResult.textContent=manualStatus[reply.result]||reply.result;
      if(reply.result==='saved')manualName.value='';
    }catch(e){manualResult.textContent=e.message;}
    finally{manualPending=false;manualLastFetch=0;await refreshManual(true);manualControls();}
  }
  manualName.addEventListener('input',manualControls);manualSelect.addEventListener('change',manualControls);
  manualSave.addEventListener('click',()=>manualPost('save',{name:manualName.value.trim()}));
  manualPropose.addEventListener('click',()=>manualPost('propose',{saveId:manualSelect.value}));
  manualYes.addEventListener('click',()=>manualPost('vote',{ballotId:getBallot()?.id,approve:true}));
  manualNo.addEventListener('click',()=>manualPost('vote',{ballotId:getBallot()?.id,approve:false}));

  const scheme=location.protocol==='https:'?'wss:':'ws:';
  const ws=new WebSocket(scheme+'//'+location.host+'/api/coop/campaigns/'+c.id+'/session'+(new URLSearchParams(location.search).get('parallel')==='1'?'?parallel=1':''));liveSocket=ws;
  const send=(op,run)=>{if(ws===liveSocket&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({account,op,...(run===undefined?{}:{run})}));};
  parallelVote.addEventListener('click',()=>send('parallel-mode'));parallelCancel.addEventListener('click',()=>send('parallel-cancel'));
  const walletControls=()=>{
    finances.hidden=!current?.financeEnabled;
    submit.disabled=!(current?.financeEnabled&&!current.parallelContext&&!current.observer&&current.phase==='paused'&&current.paused&&current.online===current.required&&
      currentWallet?.generation===current.generation&&ws===liveSocket&&ws.readyState===WebSocket.OPEN&&!pendingTransfer&&!pendingHire&&!pendingContract&&!pendingCommon&&!pendingCredit&&!pendingMove&&!pendingTrade&&!pendingSquad&&!pendingSector);
    walletRetry.hidden=!pendingTransfer;walletRetry.disabled=!(current?.financeEnabled&&!current.parallelContext&&ws===liveSocket&&ws.readyState===WebSocket.OPEN);
    aimControls();contractControls();commonControls();creditControls();moveControls();tradeControls();squadControls();sectorControls();vehicleControls();
  };
  const sectorLabel=(x,y)=>String.fromCharCode(64+y)+x;
  function routeDestination(){
    const m=/^([A-P])([1-9]|1[0-6])$/.exec(moveDestination.value.trim().toUpperCase());
    return m?{x:Number(m[2]),y:m[1].charCodeAt(0)-64}:null;
  }
  function ownFootGroups(){
    const groups=new Map();
    for(const m of myRoster)if(m.state==='active'&&m.group>0&&m.assignment>=0&&m.assignment<20&&m.z===0&&!m.between&&!groups.has(m.group))groups.set(m.group,m);
    return [...groups.values()];
  }
  function refreshMoves(){
    const previous=moveSelect.value;moveSelect.replaceChildren();
    for(const m of ownFootGroups()){
      const o=element('option','Grupo '+m.group+' · '+sectorLabel(m.x,m.y));o.value=String(m.profile);moveSelect.append(o);
    }
    if([...moveSelect.options].some(o=>o.value===previous))moveSelect.value=previous;
  }
  const squadMembers=()=>myRoster.filter(m=>m.state==='active'&&m.life>0&&(m.assignment>=0&&m.assignment<20||[21,22,25,26,28,29].includes(m.assignment))&&m.group>0&&m.z===0&&!m.between&&!m.destX&&!m.destY);
  function refreshSquadTargets(){
    const a=squadMembers().find(m=>String(m.profile)===squadActor.value),previous=squadTarget.value;
    squadTarget.replaceChildren();
    if(a){
      const seen=new Set();
      for(const m of squadMembers())if(m.assignment<20&&m.life>=15&&m.group!==a.group&&m.x===a.x&&m.y===a.y&&!seen.has(m.group)){
        const o=element('option','Grupo '+m.group+' · '+sectorLabel(m.x,m.y));o.value=String(m.profile);squadTarget.append(o);seen.add(m.group);
      }
    }
    if([...squadTarget.options].some(o=>o.value===previous))squadTarget.value=previous;
  }
  function refreshSquads(){
    const previous=squadActor.value;squadActor.replaceChildren();
    for(const m of squadMembers()){const o=element('option','#'+m.profile+' · '+(m.assignment===21?'Médico':m.assignment===22?'Paciente':m.assignment===25?'Reparação':[26,28,29].includes(m.assignment)?(m.assignment===26?'Treino: ':m.assignment===28?'Ensinar: ':'Aprender: ')+(trainingNames[m.trainingStat]??'Atributo próprio')+(Number.isInteger(m.trainingGain)?' · progresso '+m.trainingGain:''):'Grupo '+m.group));o.value=String(m.profile);squadActor.append(o);}
    if([...squadActor.options].some(o=>o.value===previous))squadActor.value=previous;
    refreshSquadTargets();
  }
  const visitMembers=()=>myRoster.filter(m=>m.state==='active'&&m.life>=15&&m.assignment>=0&&m.assignment<20&&m.group>0&&(m.z===0||current?.undergroundEnabled&&m.z>=1&&m.z<=3)&&!m.between&&!m.destX&&!m.destY);
  function refreshSectorActors(){
    const previous=sectorActor.value;sectorActor.replaceChildren();
    for(const m of visitMembers()){const o=element('option','#'+m.profile+' · '+sectorLabel(m.x,m.y)+(m.z?` B${m.z}`:''));o.value=String(m.profile);sectorActor.append(o);}
    if([...sectorActor.options].some(o=>o.value===previous))sectorActor.value=previous;
  }
  function sectorControls(){
    sectorPanel.hidden=!(current?.sectorEntryEnabled||(current?.parallelContext&&current?.parallelClosing));
    sectorStatus.textContent=current?.scene===1?'Motor no mapa estratégico.':current?.scene===2?'Motor no sector tático.':'Transição original.';
    const a=visitMembers().find(m=>String(m.profile)===sectorActor.value),v=current?.sectorView;
    const active=current?.sectorEntryEnabled&&!current.observer&&current.phase==='paused'&&current.paused&&current.online===current.required&&
      !current.rosterPending&&!current.inventoryPending&&myRosterRevision===current.rosterRevision&&
      ws===liveSocket&&ws.readyState===WebSocket.OPEN&&!pendingTransfer&&!pendingHire&&!pendingContract&&!pendingCommon&&!pendingCredit&&!pendingMove&&!pendingTrade&&!pendingSquad&&!pendingSector;
    sectorEnter.disabled=!(active&&a&&current.scene===1);
    sectorLeave.disabled=!(active&&a&&current.scene===2&&Array.isArray(v)&&a.x===v[0]&&a.y===v[1]&&a.z===v[2]);
    sectorRetry.hidden=!pendingSector;sectorRetry.disabled=!(current?.sectorEntryEnabled&&ws===liveSocket&&ws.readyState===WebSocket.OPEN);
    if(pendingSector){speed.disabled=true;clockSelect.disabled=true;}
  }
  const queueSector=action=>{
    const a=visitMembers().find(m=>String(m.profile)===sectorActor.value);
    pendingSector={epoch:current.epoch,requestId:crypto.randomUUID().replaceAll('-',''),generation:current.generation,rosterRev:myRosterRevision,actor:a.profile,action};
    persistSector();sendSector=true;sectorResult.textContent='Transição por confirmar…';walletControls();
  };
  sectorEnter.addEventListener('click',()=>{if(!sectorEnter.disabled)queueSector('enter');});
  sectorLeave.addEventListener('click',()=>{if(!sectorLeave.disabled)queueSector('leave');});
  sectorRetry.addEventListener('click',()=>{if(pendingSector){sendSector=true;walletControls();}});
  sectorActor.addEventListener('change',sectorControls);
  function squadControls(){
    squadPanel.hidden=!current?.squadEnabled;
    const a=squadMembers().find(m=>String(m.profile)===squadActor.value);
    const active=current?.squadEnabled&&!current.observer&&current.phase==='paused'&&current.paused&&current.online===current.required&&
      !current.rosterPending&&!current.inventoryPending&&myRosterRevision===current.rosterRevision&&privateInventoryRev===current.inventoryRevision&&
      ws===liveSocket&&ws.readyState===WebSocket.OPEN&&!pendingTransfer&&!pendingHire&&!pendingContract&&!pendingCommon&&!pendingCredit&&!pendingMove&&!pendingTrade&&!pendingSquad&&!pendingSector;
    squadSplit.disabled=!(active&&a&&a.life>=15&&([21,22,25,26,28,29].includes(a.assignment)||myRoster.filter(m=>m.state==='active'&&m.group===a.group).length>1));
    squadJoin.disabled=!(active&&a&&a.life>=15&&squadTarget.value);
    squadDoctor.disabled=!(active&&a&&a.assignment<20&&a.life>=15);
    squadRepair.disabled=!(active&&a&&a.assignment<20&&a.life>=15);
    squadTrain.disabled=!(active&&a&&a.assignment<20&&a.life>=15);squadTraining.disabled=squadTeach.disabled=squadLearn.disabled=squadTrain.disabled;
    squadPatient.disabled=!(active&&a&&a.assignment<20&&a.life>0&&a.life<a.maxLife);
    squadRetry.hidden=!pendingSquad;squadRetry.disabled=!(current?.squadEnabled&&ws===liveSocket&&ws.readyState===WebSocket.OPEN);
    if(pendingSquad){speed.disabled=true;clockSelect.disabled=true;}
  }
  const queueSquad=(action,target)=>{
    const a=squadMembers().find(m=>String(m.profile)===squadActor.value);
    pendingSquad={epoch:current.epoch,requestId:crypto.randomUUID().replaceAll('-',''),generation:current.generation,rosterRev:myRosterRevision,actor:a.profile,group:a.group,action,target};
    persistSquad();sendSquad=true;squadResult.textContent='Organização por confirmar…';walletControls();
  };
  squadSplit.addEventListener('click',()=>{if(!squadSplit.disabled)queueSquad('split',-1);});
  squadJoin.addEventListener('click',()=>{if(!squadJoin.disabled)queueSquad('join',Number(squadTarget.value));});
  squadDoctor.addEventListener('click',()=>{if(!squadDoctor.disabled)queueSquad('doctor',-1);});
  squadRepair.addEventListener('click',()=>{if(!squadRepair.disabled)queueSquad('repair',-1);});
  squadTrain.addEventListener('click',()=>{if(!squadTrain.disabled)queueSquad('train-self',Number(squadTraining.value));});
  squadTeach.addEventListener('click',()=>{if(!squadTeach.disabled)queueSquad('train-teach',Number(squadTraining.value));});
  squadLearn.addEventListener('click',()=>{if(!squadLearn.disabled)queueSquad('train-learn',Number(squadTraining.value));});
  squadPatient.addEventListener('click',()=>{if(!squadPatient.disabled)queueSquad('patient',-1);});
  squadRetry.addEventListener('click',()=>{if(pendingSquad){sendSquad=true;walletControls();}});
  squadActor.addEventListener('change',()=>{refreshSquadTargets();squadControls();});squadTarget.addEventListener('change',squadControls);
  function tradeControls(){
    tradePanel.hidden=!current?.tradeEnabled;
    const active=current?.tradeEnabled&&!current.observer&&current.phase==='paused'&&current.paused&&current.online===current.required&&
      ws===liveSocket&&ws.readyState===WebSocket.OPEN&&!pendingTransfer&&!pendingHire&&!pendingContract&&!pendingCommon&&!pendingCredit&&!pendingMove&&!pendingTrade&&!pendingSquad&&!pendingSector;
    const invReady=active&&!current.inventoryPending&&privateInventoryRev===current.inventoryRevision;
    const offer=tradeOffers.find(o=>o.id===tradeChoice.value);
    tradeOffer.disabled=!(invReady&&tradeSource.value&&tradeTarget.value);
    tradeAccept.disabled=!(invReady&&offer&&!offer.outgoing&&tradePocket.value);
    tradeCancel.disabled=!(active&&offer);
    tradeRetry.hidden=!pendingTrade;tradeRetry.disabled=!(current?.tradeEnabled&&ws===liveSocket&&ws.readyState===WebSocket.OPEN);
    if(pendingTrade){speed.disabled=true;clockSelect.disabled=true;}
  }
  const queueTrade=(action,fields)=>{
    pendingTrade={epoch:current.epoch,requestId:crypto.randomUUID().replaceAll('-',''),generation:current.generation,action,inventoryRev:0,actor:0,pocket:0,targetSlot:0,fingerprint:null,offerId:null,...fields};
    persistTrade();sendTrade=true;tradeResult.textContent='Troca por confirmar…';walletControls();
  };
  tradeOffer.addEventListener('click',()=>{if(!tradeOffer.disabled){const item=privateInventory.find(x=>itemKey(x)===tradeSource.value);
    queueTrade('offer',{inventoryRev:privateInventoryRev,actor:item.profile,pocket:item.slot,targetSlot:Number(tradeTarget.value),fingerprint:item.fingerprint});}});
  tradeAccept.addEventListener('click',()=>{if(!tradeAccept.disabled){const item=privateInventory.find(x=>itemKey(x)===tradePocket.value);
    queueTrade('accept',{inventoryRev:privateInventoryRev,actor:item.profile,pocket:item.slot,offerId:tradeChoice.value});}});
  tradeCancel.addEventListener('click',()=>{if(!tradeCancel.disabled)queueTrade('cancel',{offerId:tradeChoice.value});});
  tradeRetry.addEventListener('click',()=>{if(pendingTrade){sendTrade=true;walletControls();}});
  for(const select of [tradeSource,tradeTarget,tradeChoice,tradePocket])select.addEventListener('change',tradeControls);
  function moveControls(){
    movePanel.hidden=!current?.moveEnabled;
    const a=ownFootGroups().find(m=>String(m.profile)===moveSelect.value),d=routeDestination();
    moveSubmit.disabled=!(current?.moveEnabled&&!current.observer&&current.phase==='paused'&&current.paused&&current.online===current.required&&
      !current.rosterPending&&myRosterRevision===current.rosterRevision&&ws===liveSocket&&ws.readyState===WebSocket.OPEN&&a&&d&&(a.x!==d.x||a.y!==d.y)&&
      !pendingTransfer&&!pendingHire&&!pendingContract&&!pendingCommon&&!pendingCredit&&!pendingMove&&!pendingTrade&&!pendingSquad&&!pendingSector);
    moveRetry.hidden=!pendingMove;moveRetry.disabled=!(current?.moveEnabled&&ws===liveSocket&&ws.readyState===WebSocket.OPEN);
    if(pendingMove){speed.disabled=true;clockSelect.disabled=true;}
  }
  moveDestination.addEventListener('input',moveControls);moveSelect.addEventListener('change',moveControls);
  moveSubmit.addEventListener('click',()=>{
    if(moveSubmit.disabled)return;
    const a=ownFootGroups().find(m=>String(m.profile)===moveSelect.value),d=routeDestination();
    pendingMove={epoch:current.epoch,requestId:crypto.randomUUID().replaceAll('-',''),generation:current.generation,rosterRev:myRosterRevision,actor:a.profile,group:a.group,...d};
    persistMove();sendMove=true;moveResult.textContent='Deslocação por confirmar…';walletControls();
  });
  moveRetry.addEventListener('click',()=>{if(pendingMove){sendMove=true;walletControls();}});
  function creditControls(){
    creditPanel.hidden=!current?.creditEnabled;
    const offer=creditCatalog?.offers.find(x=>String(x.profile)===creditMerc.value);
    const debt=creditState?.debts.find(x=>String(x.profile)===creditDebt.value);
    creditInfo.textContent=creditState?.site?(creditState.status===0?'Conta MERC por abrir.':'Conta MERC aberta · estado '+creditState.status):'Conta M.E.R.C. indisponível.';
    creditQuote.textContent=offer?'Tarifa diária: $'+offer.rate+' · sem pagamento inicial':'—';
    const active=current?.creditEnabled&&!current.observer&&current.phase==='paused'&&current.paused&&current.online===current.required&&currentWallet?.generation===current.generation&&creditLoadedGeneration===current.generation&&ws===liveSocket&&ws.readyState===WebSocket.OPEN&&creditCatalog&&creditState?.site&&!pendingTransfer&&!pendingHire&&!pendingContract&&!pendingCommon&&!pendingCredit&&!pendingMove&&!pendingTrade&&!pendingSquad&&!pendingSector;
    creditOpen.disabled=!(active&&creditState.status===0);
    creditHire.disabled=!(active&&[3,4].includes(creditState.status)&&offer?.available);
    creditPay.disabled=!(active&&debt?.amount>0);
    creditRetry.hidden=!pendingCredit;creditRetry.disabled=!(current?.creditEnabled&&ws===liveSocket&&ws.readyState===WebSocket.OPEN);
  }
  function showCreditCatalogue(value){
    const previous=creditMerc.value;creditCatalog=value;creditMerc.replaceChildren();
    for(const x of value.offers){const o=element('option',x.name+(x.available?'':' · Indisponível'));o.value=String(x.profile);o.disabled=!x.available;creditMerc.append(o);}
    if(value.offers.some(x=>x.available&&String(x.profile)===previous))creditMerc.value=previous;
    creditControls();
  }
  async function refreshCredit(data){
    if(!data.creditEnabled||data.generation===creditGeneration)return;
    creditGeneration=data.generation;
    try{
      const R=await call('/'+c.id+'/credit-account');
      if(ws!==liveSocket||current?.generation!==data.generation){creditGeneration=-1;return;}
      creditState=R;creditLoadedGeneration=data.generation;
      const previous=creditDebt.value;creditDebt.replaceChildren();
      for(const x of R.debts){const o=element('option',(creditCatalog?.offers.find(y=>y.profile===x.profile)?.name||'#'+x.profile)+' · '+x.days+' dia(s) · $'+x.amount);o.value=String(x.profile);creditDebt.append(o);}
      if(R.debts.some(x=>String(x.profile)===previous))creditDebt.value=previous;
      creditControls();
    }catch{creditGeneration=-1;creditLoadedGeneration=-1;creditState=null;creditDebt.replaceChildren();creditControls();}
  }
  const queueCredit=(action,profile,total)=>{
    if(pendingCredit||pendingTransfer||pendingHire||pendingContract||pendingCommon||pendingMove||pendingTrade||pendingSquad||pendingSector)return;
    pendingCredit={epoch:current.epoch,requestId:crypto.randomUUID().replaceAll('-',''),generation:current.generation,catalogueRev:creditCatalog.revision,action,profile,total};
    persistCredit();sendCredit=true;creditResult.textContent='Operação MERC por confirmar…';walletControls();
  };
  creditOpen.addEventListener('click',()=>{if(!creditOpen.disabled)queueCredit('open',-1,0);});
  creditHire.addEventListener('click',()=>{if(!creditHire.disabled)queueCredit('hire',Number(creditMerc.value),0);});
  creditPay.addEventListener('click',()=>{if(!creditPay.disabled){const d=creditState.debts.find(x=>String(x.profile)===creditDebt.value);queueCredit('pay',d.profile,d.amount);}});
  creditRetry.addEventListener('click',()=>{if(pendingCredit){sendCredit=true;walletControls();}});
  creditMerc.addEventListener('change',creditControls);creditDebt.addEventListener('change',creditControls);
  const currentOffer=()=>catalog?.offers.find(x=>x.profile===Number(merc.value));
  const price=()=>{
    const x=currentOffer();if(!x)return 0;
    const base=({1:x.oneDay,7:x.oneWeek,14:x.twoWeeks})[duration.value]||0;
    return base+(gear.checked?x.gear:0);
  };
  function aimControls(){
    aim.hidden=!current?.recruitEnabled;
    const x=currentOffer(),total=price();
    gear.disabled=!x||x.gear<=0;if(gear.disabled)gear.checked=false;
    quote.textContent=x?`Cotação: $${price()} · Depósito médico $${x.deposit}`:'Cotação: —';
    const detail=x?.available?x.stats:null;
    aimStats.hidden=!detail;
    if(detail){
      const traits=detail.traitA===detail.traitB&&detail.traitA>0?aimTraits[detail.traitA]+' (especialista)':[detail.traitA,detail.traitB].filter(t=>t>0).map(t=>aimTraits[t]).join(', ')||'—';
      aimStats.replaceChildren(element('p',`Nível ${detail.level} · Saúde ${detail.health} · Agilidade ${detail.agility} · Destreza ${detail.dexterity} · Força ${detail.strength} · Sabedoria ${detail.wisdom} · Liderança ${detail.leadership}`),
        element('p',`Pontaria ${detail.marksmanship} · Medicina ${detail.medical} · Mecânica ${detail.mechanical} · Explosivos ${detail.explosives} · Aptidões: ${traits}`));
    }else aimStats.replaceChildren();
    hireButton.disabled=!(current?.recruitEnabled&&!current.observer&&current.phase==='paused'&&current.paused&&current.online===current.required&&
      currentWallet?.generation===current.generation&&ws===liveSocket&&ws.readyState===WebSocket.OPEN&&x?.available&&total>0&&!pendingTransfer&&!pendingHire&&!pendingContract&&!pendingCommon&&!pendingCredit&&!pendingMove&&!pendingTrade&&!pendingSquad&&!pendingSector);
    hireRetry.hidden=!pendingHire;hireRetry.disabled=!(current?.recruitEnabled&&ws===liveSocket&&ws.readyState===WebSocket.OPEN);
  }
  const sectorName=(x,y)=>String.fromCharCode(64+y)+x;
  const militiaKey=x=>`${x.actor}:${x.x}:${x.y}`;
  function commonControls(){
    commonPanel.hidden=!current?.commonEnabled;
    const candidate=militia?.offers.find(x=>militiaKey(x)===militiaSelect.value);
    const proposal=commonProposals.find(x=>x.id===commonSelect.value);
    const ownVote=proposal?.votes.find(v=>v.isYou);
    if(proposal){
      const label=({pending:'Pendente',executing:'A executar',applied:'Paga',rejected:'Recusada',
        insufficient:'Tesouraria insuficiente',unavailable:'Treino indisponível',abandoned:'Operação abandonada',stale:'Proposta desatualizada','stale-catalogue':'Disponibilidade alterada'})[proposal.status]||proposal.status;
      commonDetails.textContent=`${sectorName(proposal.x,proposal.y)} · $${proposal.cost} · ${proposal.votes.filter(v=>v.approve===true).length}/${proposal.votes.length} aprovações · ${label}`;
    }else commonDetails.textContent='Nenhuma proposta.';
    const active=current?.commonEnabled&&!current.observer&&current.phase==='paused'&&current.paused&&current.online===current.required&&
      currentWallet?.generation===current.generation&&commonLoadedGeneration===current.generation&&ws===liveSocket&&ws.readyState===WebSocket.OPEN&&
      !pendingTransfer&&!pendingHire&&!pendingContract&&!pendingCommon&&!pendingCredit&&!pendingMove&&!pendingTrade&&!pendingSquad&&!pendingSector;
    proposeMilitia.disabled=!(active&&candidate&&!commonProposals.some(p=>['pending','executing'].includes(p.status)&&p.x===candidate.x&&p.y===candidate.y));
    commonYes.disabled=!(active&&proposal?.status==='pending'&&ownVote&&ownVote.approve!==true);
    commonNo.disabled=!(active&&proposal?.status==='pending'&&ownVote);
    commonRetry.hidden=!pendingCommon;commonRetry.disabled=!(current?.commonEnabled&&ws===liveSocket&&ws.readyState===WebSocket.OPEN);
  }
  function showMilitia(value){
    const previous=militiaSelect.value;militia=value;militiaSelect.replaceChildren();
    for(const x of value.offers){const o=element('option',`#${x.actor} · ${sectorName(x.x,x.y)} · $${x.cost}`);o.value=militiaKey(x);militiaSelect.append(o);}
    if(value.offers.some(x=>militiaKey(x)===previous))militiaSelect.value=previous;
    commonControls();
  }
  async function refreshCommon(data){
    if(!data.commonEnabled||data.generation===commonGeneration)return;
    commonGeneration=data.generation;
    try{
      const R=await call('/'+c.id+'/common-proposals');
      if(ws!==liveSocket||current?.generation!==data.generation){commonGeneration=-1;return;}
      const previous=commonSelect.value;commonProposals=R.proposals;commonLoadedGeneration=data.generation;commonSelect.replaceChildren();
      for(const x of commonProposals){const label=({pending:'Pendente',executing:'A executar',applied:'Paga',rejected:'Recusada'})[x.status]||x.status;
        const o=element('option',sectorName(x.x,x.y)+' · $'+x.cost+' · '+label);o.value=x.id;commonSelect.append(o);}
      if(commonProposals.some(x=>x.id===previous&&x.status==='pending'))commonSelect.value=previous;
      else if(commonProposals.length)commonSelect.value=commonProposals[0].id;
      commonControls();
    }catch{commonGeneration=-1;commonLoadedGeneration=-1;commonProposals=[];commonSelect.replaceChildren();commonControls();}
  }
  const queueCommon=(action,data)=>{
    if(pendingCommon||pendingContract||pendingHire||pendingTransfer||pendingCredit||pendingMove||pendingTrade||pendingSquad||pendingSector)return;
    pendingCommon={epoch:current.epoch,requestId:crypto.randomUUID().replaceAll('-',''),generation:current.generation,
      action,proposalId:null,catalogueRev:0,actor:0,x:0,y:0,cost:0,approve:null,...data};
    persistCommon();sendCommon=true;commonResult.textContent='Voto ou proposta por confirmar…';walletControls();
  };
  proposeMilitia.addEventListener('click',()=>{if(!proposeMilitia.disabled){const x=militia.offers.find(x=>militiaKey(x)===militiaSelect.value);
    queueCommon('propose',{catalogueRev:militia.revision,actor:x.actor,x:x.x,y:x.y,cost:x.cost});}});
  commonYes.addEventListener('click',()=>{if(!commonYes.disabled)queueCommon('vote',{proposalId:commonSelect.value,approve:true});});
  commonNo.addEventListener('click',()=>{if(!commonNo.disabled)queueCommon('vote',{proposalId:commonSelect.value,approve:false});});
  commonRetry.addEventListener('click',()=>{if(pendingCommon){sendCommon=true;walletControls();}});
  militiaSelect.addEventListener('change',commonControls);commonSelect.addEventListener('change',commonControls);
  const renewPrice=(profile,days)=>{
    const x=catalog?.offers.find(o=>o.profile===profile);
    return x?({1:x.oneDay,7:x.oneWeek,14:x.twoWeeks}[days]||0)-x.deposit:0;
  };
  function contractControls(){
    contracts.hidden=!current?.recruitEnabled;
    const profile=Number(contractMerc.value),days=Number(contractDays.value),cost=renewPrice(profile,days);
    const offer=contractOffers.find(o=>o.id===offerSelect.value);
    const acceptedPrice=offer?renewPrice(offer.profile,offer.days):0;
    contractQuote.textContent=contractMerc.value!==''&&cost>0?`Renovação: $${cost} · sem novo depósito médico`:'Renovação: —';
    offerQuote.textContent=offer?`Proposta: ${offer.days} dia(s) · novo contrato $${acceptedPrice} · dias anteriores perdidos`:'Proposta: —';
    const active=current?.recruitEnabled&&!current.observer&&current.phase==='paused'&&current.paused&&current.online===current.required&&
      currentWallet?.generation===current.generation&&loadedRecruitGeneration===current.generation&&ws===liveSocket&&ws.readyState===WebSocket.OPEN&&!pendingTransfer&&!pendingHire&&!pendingContract&&!pendingCommon&&!pendingCredit&&!pendingMove&&!pendingTrade&&!pendingSquad&&!pendingSector;
    renew.disabled=!(active&&contractMerc.value!==''&&cost>0);
    propose.disabled=!(active&&contractMerc.value!==''&&recipient.value!==''&&cost>0);
    acceptOffer.disabled=!(active&&offer&&!offer.outgoing&&acceptedPrice>0);
    cancelOffer.disabled=!(active&&offer);
    contractRetry.hidden=!pendingContract;contractRetry.disabled=!(current?.recruitEnabled&&ws===liveSocket&&ws.readyState===WebSocket.OPEN);
  }
  function showContracts(){
    const previous=contractMerc.value,previousOffer=offerSelect.value;
    contractMerc.replaceChildren();offerSelect.replaceChildren();
    for(const x of ownRecruits){const o=element('option',catalog?.offers.find(y=>y.profile===x.profile)?.name||'#'+x.profile);o.value=String(x.profile);contractMerc.append(o);}
    for(const x of contractOffers){const o=element('option',(x.outgoing?'Enviada: ':'Recebida: ')+(catalog?.offers.find(y=>y.profile===x.profile)?.name||'#'+x.profile));o.value=x.id;offerSelect.append(o);}
    if(ownRecruits.some(x=>String(x.profile)===previous))contractMerc.value=previous;
    if(contractOffers.some(x=>x.id===previousOffer))offerSelect.value=previousOffer;
    contractControls();
  }
  const queueContract=(action,data)=>{
    if(pendingContract||pendingHire||pendingTransfer||pendingCommon||pendingCredit||pendingMove||pendingTrade||pendingSquad||pendingSector)return;
    pendingContract={epoch:current.epoch,requestId:crypto.randomUUID().replaceAll('-',''),generation:current.generation,
      action,profile:0,days:0,targetSlot:0,offerId:null,catalogueRev:0,total:0,...data};
    persistContract();sendContract=true;contractResult.textContent='Operação de contrato por confirmar…';walletControls();
  };
  renew.addEventListener('click',()=>{if(!renew.disabled){const profile=Number(contractMerc.value),days=Number(contractDays.value);queueContract('renew',{profile,days,catalogueRev:catalog.revision,total:renewPrice(profile,days)});}});
  propose.addEventListener('click',()=>{if(!propose.disabled)queueContract('offer',{profile:Number(contractMerc.value),days:Number(contractDays.value),targetSlot:Number(recipient.value)});});
  acceptOffer.addEventListener('click',()=>{if(!acceptOffer.disabled){const o=contractOffers.find(x=>x.id===offerSelect.value);queueContract('accept',{profile:o.profile,days:o.days,offerId:o.id,catalogueRev:catalog.revision,total:renewPrice(o.profile,o.days)});}});
  cancelOffer.addEventListener('click',()=>{if(!cancelOffer.disabled)queueContract('cancel',{offerId:offerSelect.value});});
  contractRetry.addEventListener('click',()=>{if(pendingContract){sendContract=true;walletControls();}});
  for(const x of [contractMerc,contractDays,recipient,offerSelect])x.addEventListener('change',contractControls);
  function showCatalogue(value){
    const previous=merc.value;catalog=value;merc.replaceChildren();
    for(const x of catalog.offers){const o=element('option',x.name+(x.available?'':' · Indisponível'));o.value=String(x.profile);o.disabled=!x.available;merc.append(o);}
    if(catalog.offers.some(x=>x.available&&String(x.profile)===previous))merc.value=previous;
    else{const x=catalog.offers.find(x=>x.available);if(x)merc.value=String(x.profile);}
    aimControls();
  }
  async function refreshRecruits(data){
    if(!data.recruitEnabled||data.generation===recruitGeneration)return;
    recruitGeneration=data.generation;
    try{
      const [R,O]=await Promise.all([call('/'+c.id+'/recruits'),call('/'+c.id+'/contract-offers')]);
      if(ws!==liveSocket||current?.generation!==data.generation){recruitGeneration=-1;return;}
      ownRecruits=R.recruits;contractOffers=O.offers;loadedRecruitGeneration=data.generation;owned.replaceChildren();
      for(const x of ownRecruits)owned.append(element('li',`${catalog?.offers.find(o=>o.profile===x.profile)?.name||'#'+x.profile} · ${x.days} dia(s) · $${x.amount}`));
      showContracts();
    }catch{recruitGeneration=-1;loadedRecruitGeneration=-1;owned.replaceChildren();contractControls();}
  }
  for(const el of [merc,duration,gear])el.addEventListener('change',aimControls);
  aimForm.addEventListener('submit',e=>{
    e.preventDefault();if(hireButton.disabled||pendingHire)return;
    const x=currentOffer();pendingHire={epoch:current.epoch,requestId:crypto.randomUUID().replaceAll('-',''),generation:current.generation,
      catalogueRev:catalog.revision,profile:x.profile,days:Number(duration.value),gear:gear.checked,total:price()};
    persistHire();sendHire=true;hireResult.textContent='Contratação por confirmar…';walletControls();
  });
  hireRetry.addEventListener('click',()=>{if(pendingHire){sendHire=true;walletControls();}});
  form.addEventListener('submit',e=>{
    e.preventDefault();if(submit.disabled||!form.reportValidity()||pendingTransfer)return;
    pendingTransfer={epoch:current.epoch,requestId:crypto.randomUUID().replaceAll('-',''),generation:current.generation,
      destinationSlot:Number(dest.value),amount:Number(amount.value)};
    persistTransfer();sendPending=true;walletResult.textContent='Transferência por confirmar…';walletControls();
  });
  walletRetry.addEventListener('click',()=>{if(pendingTransfer){sendPending=true;walletControls();}});
  const refreshWallet=async(data)=>{
    if(!data.financeEnabled||data.generation===walletGeneration)return;
    walletGeneration=data.generation;
    try{
      const w=await call('/'+c.id+'/economy');
      if(ws!==liveSocket||current?.generation!==w.generation){walletGeneration=-1;return;}
      currentWallet=w;balances.textContent=`Saldo pessoal: $${w.personal} · Tesouraria: $${w.treasury}`;
    }catch{walletGeneration=-1;currentWallet=null;balances.textContent='Saldo confirmado indisponível.';}
    finally{if(ws===liveSocket)walletControls();}
  };

  ws.addEventListener('open',()=>send('join'));
  ws.addEventListener('message',e=>{
    if(ws!==liveSocket)return;
    try{
      const data=JSON.parse(e.data);
      if(['parallel','normal'].includes(data.modeSwitch)&&data.campaign===c.id){location.assign('/coop?resume='+encodeURIComponent(c.id)+(data.modeSwitch==='parallel'?'&parallel=1':''));return;}
      current=data;comms.hidden=!data.communicationsEnabled;renderPlacement(data);
      parallelPanel.hidden=!data.parallelEligible;parallelVote.disabled=!!data.parallelVoted;parallelCancel.disabled=!data.parallelVoted;parallelInfo.textContent=`Aprovação dos jogadores: ${data.parallelVotes||0}/${data.required||2}. O relógio permanece em pausa.`;
      manualPanel.hidden=!data.manualSavesEnabled;if(data.manualSavesEnabled){manualControls();void refreshManual();}
      encounters.hidden=!data.encounterEnabled;
      if(data.multiBattleEnabled&&data.encounter?.stage==="tactical"&&!battleRequest&&!battleResult.textContent.includes('Turno'))battleResult.textContent="Entrada no combate confirmada.";
      roundInfo.hidden=!data.initiativeEnabled||!data.round;
      turnEnd.hidden=roundInfo.hidden;
      turnEnd.disabled=!(data.round?.owner===c.members.find(m=>m.isYou)?.slot&&data.online===data.required&&data.paused&&!data.permit&&data.phase==='paused'&&!battleRequest);
      if(data.round){
        turnEnd.textContent=data.round.interrupt?'Terminar interrupção':'Terminar turno';
        const label=t=>t.kind===1?'Jogador '+t.id:t.kind===3?'Aliados':'Inimigos';
        roundInfo.textContent='Ronda '+data.round.round+' · '+data.round.order.map(label).join(' → ')+' · Turno: '+(data.round.interrupt?'Interrupção original':label(data.round.order[data.round.index]));
      }
      const eSlot=c.members.find(m=>m.isYou)?.slot;
      if(surrenderRequest&&(surrenderRequest.epoch!==data.epoch||data.npcChoice?.requestId===surrenderRequest.requestId&&data.npcChoice.result!=='pending'))surrenderRequest=null;
      surrenderPanel.hidden=!data.surrender;
      surrenderStatus.textContent=data.surrender?.canVote?'A rendição só é aceite por unanimidade dos participantes.':'A aguardar a decisão dos participantes do combate.';
      surrenderYes.disabled=surrenderNo.disabled=!(data.surrender?.canVote&&data.online===data.required&&!surrenderRequest);
      battleEnter.hidden=!data.battleEntryEnabled||data.encounter?.stage!=='prebattle';
      const myBattleBit=eSlot?1<<(eSlot-1):0;
      battleEnter.disabled=!(data.battleEntryEnabled&&(data.encounter?.entryMask&myBattleBit)!==0&&!(data.battleReadyMask&myBattleBit)&&data.paused&&!data.permit&&!battleRequest&&data.online===data.required);
      if(data.multiBattleEnabled&&data.encounter?.stage==='prebattle')battleEnter.textContent=data.manualPlacementEnabled?'Entrar no posicionamento manual':data.groupPlacementEnabled?'Confirmar agrupamento automático e entrada':'Confirmar distribuição automática e entrada';
      battleAuto.hidden=!data.autoResolveEnabled||data.encounter?.stage!=='prebattle';
      battleAuto.disabled=!(data.autoResolveEnabled&&(data.encounter?.autoMask&myBattleBit)!==0&&!(data.autoReadyMask&myBattleBit)&&data.paused&&!data.permit&&!battleRequest&&data.online===data.required);
      autoInfo.hidden=!data.autoResolveEnabled;
      if(data.encounter?.stage==='prebattle'){const who=mask=>c.members.filter(m=>(mask&(1<<(m.slot-1)))!==0).map(m=>m.isYou?'Tu':'Jogador '+m.slot).join(', ')||'ninguém';autoInfo.textContent=data.encounter.autoMask?`Entrada: ${who(data.battleReadyMask||0)} · Resolução automática: ${who(data.autoReadyMask||0)}`:'A resolução automática não está disponível nesta batalha pelas regras originais.';}
      else if(data.autoResult){const names={victory:'Vitória',defeat:'Derrota',retreat:'Retirada',surrendered:'Rendição',captured:'Captura'};autoInfo.textContent='Última resolução automática: '+(names[data.autoResult.outcome]||data.autoResult.outcome);}
      else autoInfo.textContent='';
      if(battleRequest&&data.command?.requestId===battleRequest.requestId&&data.command.result!=='pending'){
        battleResult.textContent=data.command.result==='applied'?(battleRequest.action==='end-turn'?'Turno confirmado.':battleRequest.action==='battle-auto'?'Resolução automática confirmada.':'Entrada no combate confirmada.'):data.command.result==='ready'?'Pronto. A aguardar os restantes participantes.':'Entrada: '+data.command.result;
        battleRequest=null;try{sessionStorage.removeItem(battleKey);}catch{}
      }
      if(data.encounterEnabled){
        const e=data.encounter;
        const sector=(x,y)=>String.fromCharCode(64+y)+x;
        encounters.textContent=e?.active?(e.stage==='tactical'?'Combate ativo: ':'Encontro ativo: ')+sector(e.active.x,e.active.y)+(e.waiting.length?' · Em espera: '+e.waiting.map(w=>sector(w.x,w.y)).join(', '):''):e?.waiting?.length?'Chegadas em espera: '+e.waiting.map(w=>sector(w.x,w.y)).join(', '):'Sem encontro ativo.';
      }

      const names={restoring:'Restauro aprovado · a reiniciar motor',starting:'A carregar o motor',paused:'Pausa confirmada','checkpoint-pending':'Pausa confirmada · gravação pendente de ponto seguro',running:'Motor em execução','native-hold':'Motor a aguardar evento original',failed:'Worker interrompido'};
      phase.textContent=data.parallelReturnedToMap?'Checkpoint comum confirmado. A regressar ao mapa…':data.parallelClosing?'A reconciliar as alterações dos sectores. O relógio permanece em pausa…':data.parallelPreparing?'A carregar os sectores originais de cada equipa…':names[data.phase]||'Estado desconhecido';
      presence.textContent=`Jogadores ligados: ${data.online}/${data.required}`;
      const day=Math.floor(data.world/86400),seconds=data.world%86400;
      world.textContent=`Relógio: dia ${day} · ${String(Math.floor(seconds/3600)).padStart(2,'0')}:${String(Math.floor(seconds%3600/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
      permit.textContent=data.permit?'Todos os jogadores autorizaram o avanço.':'Aguardando todos os jogadores e a velocidade escolhida.';
      checkpoint.textContent='Checkpoint privado: revisão '+data.generation+' · sessão '+data.epoch;
      recovery.textContent=data.recovered?'Recuperado o último checkpoint confirmado após uma interrupção. As alterações posteriores podem não ter sido guardadas.':'';
      own.textContent='O teu IMP: '+data.profile+(data.own?.assignment===32?' · Prisioneiro · Saúde e localização desconhecidas':data.own?.present?' · Saúde '+data.own.life+'/'+data.own.maxLife+' · Agilidade '+data.own.agility:'');speed.disabled=data.phase==='failed'||data.observer;
      speed.textContent=data.observer?'Observador (sem controlo do relógio)':data.ready?'Pedir pausa':'Pedir avanço do relógio';
      clockLabel.hidden=clockInfo.hidden=!data.clockEnabled;
      clockSelect.disabled=!data.clockEnabled||data.observer||data.phase==='failed'||pendingMove!==null||pendingTrade!==null||pendingSquad!==null||pendingSector!==null;
      clockSelect.value=String(data.selectedSpeed);
      const clockNames={0:'Pausa',1:'tempo normal',2:'5 minutos',3:'30 minutos',4:'60 minutos'};
      clockInfo.textContent='Velocidade conjunta: '+clockNames[data.effectiveSpeed]+' · Motor: '+clockNames[data.actualSpeed];
      const notices={1:'Contrato terminado',2:'Tarefa concluída',3:'Mercenário de regresso à tarefa',4:'Descanso automático',5:'Aviso de fim de contrato'};
      if(data.actualSpeed===0&&notices[data.strategicNoticeCode])clockInfo.textContent+=' · '+notices[data.strategicNoticeCode]+' — relógio parado; escolham a velocidade para continuar.';
      if(!data.narrativeEnabled)narrativePanel.hidden=true;else if(data.narrative){narrativePanel.hidden=false;narrativeStatus.textContent=data.narrative.active?'Cena original em curso · tempo estratégico parado':'Cena original concluída';narrativeLines.replaceChildren();for(const line of data.narrative.lines)narrativeLines.append(element('li',`${line.speaker}: ${line.text}`));}
      journalPanel.hidden=!data.questHistoryEnabled;if(data.questHistory){journal.replaceChildren();for(const q of data.questHistory.entries){const day=Math.floor(q.minute/1440),m=q.minute%1440;const line=element('li',`Dia ${day} ${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')} · ${q.location} · ${q.completed?'Concluída':q.active?'Em curso':'Registada'}: ${q.text}`);line.dataset.active=String(q.active);journal.append(line);}}
      rosterPanel.hidden=!data.rosterEnabled;
      if(data.rosterPending){alliedList.replaceChildren();rosterList.replaceChildren();myRoster=[];myRosterRevision=0;refreshMoves();refreshSquads();refreshSectorActors();}
      if(Array.isArray(data.roster)){
        myRoster=data.roster;myRosterRevision=data.rosterRevision;refreshMoves();refreshSquads();refreshSectorActors();
        rosterList.replaceChildren();
        for(const m of data.roster){
          const status=m.state==='dead'?'Morto':m.state==='missing'?'Ausente (estado por reconciliar)':m.assignment===32?'Prisioneiro':m.assignment===24?'Em chegada':m.between?'Em deslocação':'Disponível';
          const route=m.destX&&m.destY?' · Destino '+sectorLabel(m.destX,m.destY)+(m.nextX&&m.nextY?' · Próximo sector '+sectorLabel(m.nextX,m.nextY)+' · chegada minuto '+m.eta:''):'';
          const item=element('li',m.assignment===32?`#${m.profile} · ${m.kind.toUpperCase()} · Prisioneiro · Saúde e localização desconhecidas`:`#${m.profile} · ${m.kind.toUpperCase()} · ${status} · Saúde ${m.life}/${m.maxLife} · Agilidade ${m.agility} · Grupo ${m.group}`+route);
          item.dataset.profile=String(m.profile);rosterList.append(item);
        }
      }
      inventoryPanel.hidden=!data.inventoryEnabled;
      if(data.inventoryPending){showInventory([]);privateInventoryRev=0;refreshTradeInventory();}
      if(Array.isArray(data.inventory)){showInventory(data.inventory);privateInventoryRev=data.inventoryRevision;refreshTradeInventory();}
      if(Array.isArray(data.tradeOffers))showTradeOffers(data.tradeOffers);
      if(pendingTrade&&data.trade?.requestId===pendingTrade.requestId){
        const result=data.trade.result;
        if(result==='pending')sendTrade=true;
        else{
          pendingTrade=null;sendTrade=false;persistTrade();
          tradeResult.textContent=({offered:'Proposta de objeto enviada.',cancelled:'Proposta de objeto cancelada.',applied:'Troca de objeto confirmada.',
            forbidden:'Consentimento ou propriedade inválida.',unavailable:'Troca indisponível pelas regras originais.',
            'stale-view':'Inventário alterado; confirma novamente.',abandoned:'Troca anterior não aplicada.',busy:'Outro pedido está em execução.'})[result]||'Troca recusada.';
        }
      }
      if(Array.isArray(data.alliedLocations)){
        alliedPanel.hidden=false;alliedList.replaceChildren();
        for(const m of data.alliedLocations){
          const name=c.members.find(x=>x.slot===m.slot)?.name||'Jogador '+m.slot;
          const text=name+' · Grupo '+m.group+' · '+sectorLabel(m.x,m.y)+(m.z?' subterrâneo '+m.z:'')+' · '+m.units+' elemento(s)'+
            (m.between?' · Em deslocação':'')+(m.destX&&m.destY?' · Destino '+sectorLabel(m.destX,m.destY):'');
          alliedList.append(element('li',text));
        }
      }
      if(pendingTransfer&&data.transfer?.requestId===pendingTransfer.requestId){
        const result=data.transfer.result;pendingTransfer=null;sendPending=false;persistTransfer();
        walletResult.textContent=({applied:'Transferência confirmada.',insufficient:'Saldo pessoal insuficiente.',
          'stale-view':'Saldo alterado; confirma novamente.',forbidden:'Transferência não autorizada.',absent:'A campanha aguarda os jogadores.',
          'stale-epoch':'Pedido de sessão anterior não aplicado.',conflict:'Pedido em conflito.',busy:'Campanha ocupada.',limit:'Limite de operações atingido.'})[result]||'Transferência recusada.';
      }
      if(data.catalogue)showCatalogue(data.catalogue);
      if(pendingHire&&data.hire?.requestId===pendingHire.requestId){
        const result=data.hire.result;
        if(result==='pending')sendHire=true;
        else{
          pendingHire=null;sendHire=false;persistHire();
          hireResult.textContent=({applied:'Contratação confirmada.',insufficient:'Saldo pessoal insuficiente para contratar.',
            unavailable:'Mercenário indisponível.',busy:'Outro pedido está em execução.', 'stale-view':'Campanha alterada; confirma novamente.',
            'stale-catalogue':'Cotação ou disponibilidade alterada.',absent:'A campanha aguarda os jogadores.',
            'stale-epoch':'Pedido da sessão anterior não aplicado.',abandoned:'Contratação anterior não aplicada.',conflict:'Pedido em conflito.'})[result]||'Contratação recusada.';
        }
      }
      if(pendingContract&&data.contract?.requestId===pendingContract.requestId){
        const result=data.contract.result;
        if(result==='pending')sendContract=true;
        else{
          pendingContract=null;sendContract=false;persistContract();
          contractResult.textContent=({applied:'Contrato confirmado.',offered:'Proposta enviada.',cancelled:'Proposta cancelada.',
            insufficient:'Saldo pessoal insuficiente.',unavailable:'Contrato indisponível.',forbidden:'Consentimento ou propriedade inválida.',
            'stale-view':'Campanha alterada; confirma novamente.','stale-catalogue':'Cotação alterada.',busy:'Outro pedido está em execução.',
            absent:'A campanha aguarda os jogadores.',abandoned:'Operação anterior não aplicada.'})[result]||'Operação recusada.';
        }
      }
      if(data.militia)showMilitia(data.militia);
      if(pendingCommon&&data.common?.requestId===pendingCommon.requestId){
        const result=data.common.result;
        if(result==='pending')sendCommon=true;
        else{
          pendingCommon=null;sendCommon=false;persistCommon();
          commonResult.textContent=({proposed:'Proposta registada e voto favorável.',voted:'Voto registado.',rejected:'Proposta recusada sem pagamento.',
            applied:'Despesa comum aprovada e paga.',insufficient:'Tesouraria insuficiente; sem pagamento.',
            unavailable:'Treino indisponível; sem pagamento.','stale-voters':'Jogadores ativos alterados; cria nova proposta.',
            'stale-catalogue':'Disponibilidade alterada; sem pagamento.','stale-view':'Campanha alterada; confirma novamente.',
            busy:'Outro pedido está em execução.',absent:'A campanha aguarda os jogadores.',abandoned:'Despesa anterior não aplicada.'})[result]||'Voto ou proposta recusados.';
        }
      }
      if(data.merc)showCreditCatalogue(data.merc);
      if(pendingCredit&&data.creditReply?.requestId===pendingCredit.requestId){
        const result=data.creditReply.result;
        if(result==='pending')sendCredit=true;
        else{
          pendingCredit=null;sendCredit=false;persistCredit();
          creditResult.textContent=({applied:'Operação MERC confirmada.',insufficient:'Saldo pessoal insuficiente.',unavailable:'Operação MERC indisponível.',forbidden:'Operação MERC não autorizada.',abandoned:'Operação MERC anterior não aplicada.','stale-view':'Campanha alterada; confirma novamente.','stale-catalogue':'Disponibilidade ou dívida alterada.',busy:'Outro pedido está em execução.'})[result]||'Operação MERC recusada.';
        }
      }
      if(pendingMove&&data.move?.requestId===pendingMove.requestId){
        const r=data.move;
        if(r.result==='pending')sendMove=true;
        else{
          pendingMove=null;sendMove=false;persistMove();
          moveResult.textContent=r.result==='applied'?'Deslocação confirmada. Próximo sector: '+sectorLabel(r.nextX,r.nextY)+' · Minuto de chegada: '+r.eta:
            ({forbidden:'Grupo não autorizado.',unavailable:'Deslocação indisponível pelas regras originais.','stale-view':'Campanha alterada; confirma novamente.',abandoned:'Deslocação anterior não aplicada.',busy:'Outro pedido está em execução.',absent:'A campanha aguarda os jogadores.'})[r.result]||'Deslocação recusada.';
        }
      }
      if(pendingSquad&&data.squad?.requestId===pendingSquad.requestId){
        const r=data.squad;
        if(r.result==='pending')sendSquad=true;
        else{
          pendingSquad=null;sendSquad=false;persistSquad();
          squadResult.textContent=r.result==='applied'?'Grupo confirmado: '+r.group+'.':({forbidden:'Grupo não autorizado.',unavailable:'Organização indisponível pelas regras originais.','stale-view':'Campanha alterada; confirma novamente.',abandoned:'Organização anterior não aplicada.',busy:'Outro pedido está em execução.'})[r.result]||'Organização recusada.';
        }
      }
      if(pendingSector&&data.sectorVisit?.requestId===pendingSector.requestId){
        const r=data.sectorVisit;
        if(r.result==='pending')sendSector=true;
        else{
          pendingSector=null;sendSector=false;persistSector();
          sectorResult.textContent=r.result==='applied'?'Transição de sector confirmada.':({forbidden:'Sector não autorizado.',unavailable:'Transição indisponível pelas regras originais.','stale-view':'Campanha alterada; confirma novamente.',abandoned:'Transição anterior não aplicada.',busy:'Outro pedido está em execução.'})[r.result]||'Transição recusada.';
        }
      }
      walletControls();void refreshWallet(data);void refreshRecruits(data);void refreshCommon(data);void refreshCredit(data);
      // Server-prompted heartbeat: no background-tab setInterval throttling.
      if(placementRequest)ws.send(JSON.stringify({account,op:'placement-choice',placementChoice:placementRequest}));
      else if(surrenderRequest)ws.send(JSON.stringify({account,op:'npc-choice',npcChoice:surrenderRequest}));
      else if(battleRequest&&data.battleEntryEnabled)ws.send(JSON.stringify({account,op:'command',command:battleRequest}));
      else if(pendingSector&&sendSector&&data.sectorEntryEnabled){sendSector=false;ws.send(JSON.stringify({account,op:'sector-visit',sector:pendingSector}));}
      else if(pendingSquad&&sendSquad&&data.squadEnabled){sendSquad=false;ws.send(JSON.stringify({account,op:'squad-assign',squad:pendingSquad}));}
      else if(pendingTrade&&sendTrade&&data.tradeEnabled){sendTrade=false;ws.send(JSON.stringify({account,op:'item-trade',trade:pendingTrade}));}
      else if(pendingMove&&sendMove&&data.moveEnabled){sendMove=false;ws.send(JSON.stringify({account,op:'group-move',move:pendingMove}));}
      else if(pendingCredit&&sendCredit&&data.creditEnabled){sendCredit=false;ws.send(JSON.stringify({account,op:'merc-credit',credit:pendingCredit}));}
      else if(pendingCommon&&sendCommon&&data.commonEnabled){sendCommon=false;ws.send(JSON.stringify({account,op:'common-militia',common:pendingCommon}));}
      else if(pendingContract&&sendContract&&data.recruitEnabled){sendContract=false;ws.send(JSON.stringify({account,op:'aim-contract',contract:pendingContract}));}
      else if(pendingHire&&sendHire&&data.recruitEnabled){sendHire=false;ws.send(JSON.stringify({account,op:'aim-hire',hire:pendingHire}));}
      else if(pendingTransfer&&sendPending&&data.financeEnabled){sendPending=false;ws.send(JSON.stringify({account,op:'wallet-transfer',transfer:pendingTransfer}));}
      else send('heartbeat');
    }catch{ws.close();}
  });
  speed.addEventListener('click',()=>{if(current&&!current.observer&&!pendingMove&&!pendingTrade&&!pendingSquad&&!pendingSector&&!pendingSquad&&ws===liveSocket){speed.disabled=true;send('speed',!current.ready);}});
  clockSelect.addEventListener('change',()=>{
    if(!clockSelect.disabled&&ws===liveSocket&&ws.readyState===WebSocket.OPEN)
      ws.send(JSON.stringify({account,op:'clock-speed',clockSpeed:Number(clockSelect.value)}));
  });
  ws.addEventListener('close',()=>{if(ws===liveSocket){phase.textContent='Ligação interrompida. A campanha aguarda o teu regresso.';rosterList.replaceChildren();alliedList.replaceChildren();showInventory([]);speed.disabled=true;clockSelect.disabled=true;retry.hidden=false;current=null;placementConfirm.disabled=placementGroup.disabled=true;for(const el of placementSelects.values())el.disabled=true;placementStatus.textContent='Campanha em pausa até regressarem os jogadores.';manualControls();currentWallet=null;sendPending=false;balances.textContent='Saldo confirmado indisponível.';submit.disabled=true;walletRetry.disabled=true;sendHire=false;hireButton.disabled=true;hireRetry.disabled=true;owned.replaceChildren();sendContract=false;renew.disabled=propose.disabled=acceptOffer.disabled=cancelOffer.disabled=contractRetry.disabled=true;sendCommon=false;proposeMilitia.disabled=commonYes.disabled=commonNo.disabled=commonRetry.disabled=true;sendCredit=false;creditOpen.disabled=creditHire.disabled=creditPay.disabled=creditRetry.disabled=true;sendMove=false;moveSubmit.disabled=moveRetry.disabled=true;sendTrade=false;tradeOffer.disabled=tradeAccept.disabled=tradeCancel.disabled=tradeRetry.disabled=true;showTradeOffers([]);refreshTradeInventory();sendSquad=false;squadSplit.disabled=squadJoin.disabled=squadRetry.disabled=true;sendSector=false;sectorEnter.disabled=sectorLeave.disabled=sectorRetry.disabled=true;}});
  ws.addEventListener('error',()=>{if(ws===liveSocket){phase.textContent='A ligação à sessão falhou.';}});
}
async function refresh(){
  const r=await call('');
  $('economy-options').hidden=!r.initialEconomy;
  $('common-percent').disabled=!r.initialEconomy;
  if(r.impCreation)for(const c of r.campaigns.filter(x=>x.locked)){
    try{
      const [d,checkpoint]=await Promise.all([call('/'+c.id+'/draft'),call('/'+c.id+'/checkpoint')]);
      c.creation={...d,checkpoint};
      if(r.initialEconomy&&checkpoint.status==='checkpoint'){
        try{c.initialEconomy=await call('/'+c.id+'/initial-economy');}catch{c.initialEconomy=null;}
      }
    }catch{c.creation=null;}
  }
  render(r.campaigns,r.impCreation,r.sessionProof,r.replicaProof,r.communications,r.parallelContext);
  const url=new URL(location.href),resume=url.searchParams.get('resume');if(resume){url.searchParams.delete('resume');history.replaceState(null,'',url);const c=r.campaigns.find(x=>x.id===resume&&x.locked&&x.creation?.checkpoint?.status==='checkpoint');if(c&&r.sessionProof&&!liveSocket)openSession(c);}
}
async function run(fn){
  if(busy||!account)return;busy=true;
  document.querySelectorAll('button:not(#session-panel button)').forEach(b=>b.disabled=true);
  try{await fn();await refresh();status('Atualizado.');}catch(e){status(e.message);try{await refresh();}catch{}}
  finally{busy=false;document.querySelectorAll('button:not(#session-panel button)').forEach(b=>b.disabled=false);}
}
$('refresh').addEventListener('click',()=>run(async()=>{}));
$('common-percent').addEventListener('input',()=>{$('personal-percent').textContent=(100-Number($('common-percent').value))+'% individual';});
$('create').addEventListener('submit',e=>{
  e.preventDefault();const name=$('name').value.trim();if(!name)return;
  const data={name};
  if(!$('common-percent').disabled)data.commonPercent=Number($('common-percent').value);
  const key=JSON.stringify(data);
  if(lastCreate!==key||!requestId){lastCreate=key;requestId=crypto.randomUUID().replaceAll('-','');}
  run(async()=>{await call('',{...data,requestId});requestId=null;$('name').value='';});
});
try{
  const r=await fetch('/api/auth/session',{cache:'no-store'});if(!r.ok)throw Error();
  const a=await r.json();account=a.id;$('identity').textContent='Sessão: '+a.username;await refresh();
}catch{status('Inicia sessão novamente no centro de comando.');document.querySelectorAll('button').forEach(b=>b.disabled=true);}
