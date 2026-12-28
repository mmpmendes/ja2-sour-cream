// The same modal is used by the campaign lobby and each independent tactical
// viewport. It never navigates the page or acquires/relinquishes a game turn.
const el=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
let opened=null;
export function openCommunications(campaign,account){
 if(opened?.open)return;
 const endpoint='/api/coop/campaigns/'+campaign+'/communications';
 const headers={'X-SourCream-Account':account,'X-SourCream-Sync':'1'};
 const key='sc13-chat:'+account+':'+campaign;
 const d=el('dialog');d.className='coop-communications';d.setAttribute('aria-labelledby','chat-title');
 const h=el('h2','COMUNICAÇÕES / Rede da campanha');h.id='chat-title';
 const close=el('button','Fechar');close.type='button';close.className='chat-close';
 const head=el('header');head.append(h,close);
 const hint=el('p','Canal de texto do grupo. Não altera o relógio nem os turnos.');
 const log=el('ol');log.id='chat-log';log.setAttribute('role','log');log.setAttribute('aria-label','Mensagens da campanha');
 const form=el('form');const input=el('textarea');input.id='chat-input';input.rows=2;input.maxLength=500;input.required=true;
 const label=el('label','Mensagem');label.htmlFor=input.id;
 const send=el('button','Enviar');send.type='submit';send.id='chat-send';
 const status=el('p','A ligar…');status.id='chat-status';status.setAttribute('role','status');
 form.append(label,input,send);d.append(head,hint,log,form,status);document.body.append(d);opened=d;
 let cursor=null,polling=false,sending=false,pending=null,timer;
 const save=()=>{try{if(pending)sessionStorage.setItem(key,JSON.stringify(pending));else sessionStorage.removeItem(key);}catch{}};
 try{const p=JSON.parse(sessionStorage.getItem(key)||'null');if(p&&/^[a-f0-9]{32}$/.test(p.requestId)&&typeof p.text==='string'&&p.text.length<=500){pending=p;input.value=p.text;send.textContent='Repetir envio';}}catch{}
 function controls(){input.readOnly=!!pending;send.disabled=sending;send.textContent=pending?'Repetir envio':'Enviar';}
 function append(m){
   if(!Number.isSafeInteger(m.seq)||m.seq<=0||typeof m.text!=='string'||typeof m.name!=='string'||!Number.isSafeInteger(m.sentAt))throw Error('Mensagem inválida.');
   if(cursor!==null&&m.seq<=cursor)return;
   const nearBottom=log.scrollHeight-log.scrollTop-log.clientHeight<60;
   const li=el('li');li.dataset.seq=String(m.seq);
   const from=el('strong',m.name+' · ');const time=el('time',new Date(m.sentAt).toLocaleTimeString('pt-PT',{hour:'2-digit',minute:'2-digit'}));
   time.dateTime=new Date(m.sentAt).toISOString();
   const body=el('p',m.text);li.append(from,time,body);log.append(li);
   while(log.children.length>200)log.firstElementChild.remove();
   cursor=m.seq;if(nearBottom)log.scrollTop=log.scrollHeight;
 }
 async function refresh(){
   if(polling||!d.open)return;polling=true;
   try{
     let more=true;
     for(let i=0;i<5&&more&&d.open;i++){
       const r=await fetch(endpoint+(cursor===null?'':'?after='+cursor),{headers,cache:'no-store'});
       if(!r.ok)throw Error(r.status===403||r.status===404?'Canal indisponível para esta conta.':'Ligação indisponível.');
       const data=await r.json();if(!Array.isArray(data.messages))throw Error('Resposta inválida.');
       for(const m of data.messages)append(m);if(cursor===null)cursor=0;more=data.more===true;
     }
     if(!pending&&!sending)status.textContent='Canal ativo';
   }catch(e){if(!pending&&!sending)status.textContent=e.message;}finally{polling=false;}
 }
 form.addEventListener('submit',async e=>{
   e.preventDefault();if(sending)return;
   const message=input.value.trim();if(!pending&&!message)return;
   if(!pending){pending={requestId:crypto.randomUUID().replaceAll('-',''),text:message};save();}
   sending=true;controls();status.textContent='A enviar…';
   try{
     const r=await fetch(endpoint,{method:'POST',headers:{...headers,'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(pending)});
     if(r.ok){pending=null;input.value='';save();status.textContent='Mensagem enviada';await refresh();}
     else if(r.status===429)status.textContent='Muitas mensagens. Aguarda alguns segundos e repete.';
     else if(r.status===507)status.textContent='Limite de histórico do canal atingido.';
     else if(r.status>=500)status.textContent='Envio por confirmar. Podes repetir sem duplicar.';
     else {pending=null;save();status.textContent='Mensagem recusada. Confirma a tua sessão ou o texto.';}
   }catch{status.textContent='Envio por confirmar. Podes repetir sem duplicar.';}
   finally{sending=false;controls();}
 });
 close.addEventListener('click',()=>d.close());
 d.addEventListener('close',()=>{clearInterval(timer);if(opened===d)opened=null;d.remove();});
 controls();d.showModal();timer=setInterval(refresh,2000);refresh();
}
