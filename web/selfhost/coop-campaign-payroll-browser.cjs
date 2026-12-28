const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const [base,password,data,artifact,rawManifest,qaRoot]=process.argv.slice(2),manifest=JSON.parse(rawManifest);
 assert(qaRoot&&path.basename(qaRoot)==='state'&&path.basename(path.dirname(qaRoot)).startsWith('sc13-projection-qa-'));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const ownerSlot=Number(process.env.SOURCREAM_COOP_INTEGRATED_PAYROLL_SLOT||1),actorProfile=ownerSlot===1?38:14;assert([1,2].includes(ownerSlot));
  const peers=[];
  for(const [index,username] of ['owner','Alice'].entries()){
   const ctx=await browser.newContext({viewport:{width:1080,height:840}});
   const auth=await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}});assert.equal(auth.status(),200);
   await ctx.addInitScript(()=>{const send=WebSocket.prototype.send;WebSocket.prototype.send=function(data){try{const m=JSON.parse(data);if(m.account&&m.op){window.qaCoopSocket=this;window.qaCoopAccount=m.account;}}catch{}return send.call(this,data);};});
   const id=(await auth.json()).id,page=await ctx.newPage(),peer={ctx,id,page,slot:index+1,latest:null};
   page.on('websocket',ws=>ws.on('framereceived',f=>{try{const d=JSON.parse(f.payload.toString());if(Number.isInteger(d.generation)&&d.epoch===manifest.epoch+1)peer.latest=d;}catch{}}));peers.push(peer);
  }
  const actor=peers[ownerSlot-1],peer=peers[2-ownerSlot],page=actor.page;
  const lobby=async p=>{p.latest=null;await p.page.goto(base+'/coop');await p.page.locator('article').filter({has:p.page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();};
  const all=async(predicate,timeout=60000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(peers.some(p=>p.latest?.phase==='failed'))throw Error('original worker failed');const r=await predicate();if(r)return r;await sleep(150);}throw Error('timed out waiting for original payroll proof');};
  const wallet=async p=>{const r=await p.ctx.request.get(base+'/api/coop/campaigns/'+manifest.cid+'/economy',{headers:{Origin:base,'X-SourCream-Sync':'1','X-SourCream-Account':p.id}});assert.equal(r.status(),200);return r.json();};
  const wallets=()=>Promise.all(peers.map(wallet));
  const stable=()=>all(()=>peers.every(p=>p.latest?.phase==='paused'&&p.latest.paused&&p.latest.online===2)&&peers[0].latest.generation===peers[1].latest.generation?peers[0].latest:null);
  await Promise.all(peers.map(lobby));await stable();assert(peers.every(p=>p.latest.generation===manifest.generation&&p.latest.scene===1&&p.latest.rpcSalaryEnabled));
  const original=await wallets();await page.getByLabel('Mercenário no sector').selectOption(String(actorProfile));await page.getByRole('button',{name:'Entrar no sector',exact:true}).click();
  await page.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:45000});await stable();
  await page.locator('article').filter({has:page.getByRole('heading',{name:'Integrated campaign QA'})}).getByRole('link',{name:'Vista tática local (prova)'}).click();
  await page.locator('#replica-folder').waitFor({timeout:30000});await page.waitForFunction(()=>!document.querySelector('#replica-folder').disabled,{},{timeout:120000});
  await page.locator('#replica-folder').setInputFiles(data,{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#replica-start').disabled,{},{timeout:180000});
  await page.locator('#replica-start').click();await page.waitForFunction(()=>window.coopReplica?.get().lastDraw!==null||window.coopReplica?.get().error!==null,{},{timeout:150000});
  await page.getByText(/Ligados: 2\/2/).waitFor();
  const view=()=>page.evaluate(()=>window.coopReplica.get());
  const before=await view();assert(before.state&&before.view===ownerSlot&&before.world===manifest.world);
  await page.locator('#replica-actor').selectOption(String(actorProfile));
  const dirs=fs.readdirSync(qaRoot).filter(n=>n.startsWith('session-proof-'+manifest.cid+'-')&&fs.existsSync(path.join(qaRoot,n,'ipc','roster')));assert.equal(dirs.length,1);
  const ipc=path.join(qaRoot,dirs[0],'ipc');
  fs.writeFileSync(path.join(ipc,'qa-payroll-npc'),actorProfile+'\n',{flag:'wx'});
  const name=t=>Buffer.from(t.name,'hex').toString('utf8');
  const contact=s=>s.state?.actors.find(t=>t.team===4&&t.owner===0&&/Conrad/i.test(name(t)));
  let s=await all(async()=>{const v=await view();if(v.error||peer.latest?.phase==="failed")throw Error(v.error||"original worker failed during paid dialogue");return v.generation>before.generation&&contact(v)?v:null;},60000);
  console.log('QA profile insertion confirmed through original visible view',contact(s).grid);
  const originalChoices=['1','5','7'];
  const dialogue=[],offers=[];let forgedChecked=false;
  const negotiate=process.env.SOURCREAM_COOP_INTEGRATED_PAYROLL_NEGOTIATE==='1';
  async function talk(start,choices){
    const t=contact(start),prior=start.lastCommand?.requestId??null;assert(t);
    await page.locator('#replica-npc').selectOption(String(t.id));await page.locator('#replica-npc-talk').click();
    let revision=-1,index=0;const until=Date.now()+140000;
    while(Date.now()<until){
      const v=await view();if(v.error||peer.latest?.phase==="failed")throw Error(v.error||"original worker failed during paid dialogue");
      if(v.npcView?.active&&v.npcView.revision!==revision){
        const n=v.npcView;const choice=n.salary>0?(negotiate&&offers.length===0?'12':'11'):n.talking?'8':n.ready?(choices[index]??'7'):null;
        if(choice){const button=page.locator(`[data-npc-choice="${choice}"]`);
          if(await button.isEnabled()&&await button.isVisible()){
            if(n.subtitle&&!dialogue.includes(n.subtitle)){dialogue.push(n.subtitle);console.log('Original dialogue:',n.subtitle);}
            if(n.salary>0){
              if(!forgedChecked){
                assert(!peer.latest?.npc,'private salary offer leaked to the other player');
                const forged=await peer.page.evaluate(({epoch,operation,revision})=>new Promise((resolve,reject)=>{
                  const ws=window.qaCoopSocket,account=window.qaCoopAccount,requestId=crypto.randomUUID().replaceAll('-','');
                  if(!ws||!account)return reject(Error('test peer socket not ready'));
                  const timer=setTimeout(()=>{ws.removeEventListener('message',onMessage);reject(Error('missing unauthorized salary reply'));},15000);
                  function onMessage(e){const data=JSON.parse(e.data);if(data.npcChoice?.requestId===requestId){clearTimeout(timer);ws.removeEventListener('message',onMessage);resolve(data.npcChoice.result);}}
                  ws.addEventListener('message',onMessage);ws.send(JSON.stringify({account,op:'npc-choice',npcChoice:{epoch,operation,revision,requestId,choice:11}}));
                }),{epoch:v.epoch,operation:n.operation,revision:n.revision});
                assert.equal(forged,'forbidden');forgedChecked=true;console.log('PASS authenticated peer cannot accept another player salary');
              }
              offers.push({salary:n.salary,choice:Number(choice)});console.log('Original daily offer '+n.salary+' '+(choice==='11'?'accepted':'refused'));
            }
            revision=n.revision;if(choice!=='8'&&n.salary===0)index++;await button.click();
          }
        }
      }
      if(v.lastCommand&&v.lastCommand.requestId!==prior){assert.equal(v.lastCommand.result,'applied',JSON.stringify(v.lastCommand));await page.waitForFunction(g=>window.coopReplica.get().generation===g&&window.coopReplica.get().state,v.lastCommand.generation,{timeout:30000});return view();}
      await sleep(150);
    }throw Error('original paid RPC dialogue did not finish');
  }
  s=await talk(s,originalChoices);
  if(negotiate&&!s.state.privates.some(p=>p.profile===70))s=await talk(s,['1','5','7']);
  assert(s.state.privates.some(p=>p.profile===70),'original paid RPC was not recruited');
  assert(forgedChecked);if(negotiate){assert.equal(offers[0].choice,12);assert(offers.some(o=>o.choice===11&&o.salary<offers[0].salary));}
  assert.equal(s.world,manifest.world);assert(s.state.actors.some(t=>t.id===70&&t.owner===ownerSlot));
  const afterRecruit=await wallets();assert.deepEqual(afterRecruit.map(w=>[w.personal,w.treasury]),original.map(w=>[w.personal,w.treasury]));
  console.log('PASS original paid RPC recruitment and no initial salary debit');
  const checkpointProof=()=>{
    const files=fs.readdirSync(ipc).map(f=>[f,/^checkpoint-(\d+)\.qa-payroll$/.exec(f)]).filter(x=>x[1]).sort((a,b)=>Number(b[1][1])-Number(a[1][1]));
    assert(files.length);return fs.readFileSync(path.join(ipc,files[0][0]),'utf8').trim().split(' ').map(Number);
  };
  const hireProof=checkpointProof();assert(hireProof[1]===ownerSlot&&hireProof[2]>0&&hireProof[3]===0);
  await lobby(actor);await stable();
  await page.getByLabel('Mercenário no sector').selectOption(String(actorProfile));await page.getByRole('button',{name:'Voltar ao mapa estratégico',exact:true}).click();await page.getByText('Transição de sector confirmada.',{exact:true}).waitFor({timeout:45000});await stable();
  const speed=p=>p.page.getByLabel('Velocidade estratégica',{exact:true});
  await Promise.all(peers.map(p=>speed(p).selectOption('4')));
  let last='';await all(()=>{const q=peers[0].latest;if(!q)return null;
    const k=JSON.stringify([q.world,q.phase,q.clockHoldReason,q.encounter?.stage]);if(k!==last){last=k;console.log('Strategic original clock',k);}
    return q.world>=172800?q:null;
  },130000);
  await Promise.all(peers.map(p=>speed(p).selectOption('0')));const final=await stable();
  const after=await wallets(),proof=checkpointProof();assert.equal(proof[0],final.world);assert.equal(proof[1],ownerSlot);assert.equal(proof[2],hireProof[2]);assert(proof[4]>hireProof[4],'original daily update did not increment service days');
  const due=proof[2],available=afterRecruit[ownerSlot-1].personal,paid=available>=due;
  assert.equal(after[ownerSlot-1].personal,available-(paid?due:0));
  assert.equal(after[2-ownerSlot].personal,afterRecruit[2-ownerSlot].personal);
  assert.equal(after[0].treasury,afterRecruit[0].treasury);assert.equal(proof[3],paid?0:-due);
  fs.writeFileSync(path.join(artifact,'integrated-resume-final.json'),JSON.stringify({generation:final.generation,epoch:final.epoch,world:final.world,payroll:{ownerSlot,profile:70,due,available,paid,offers,forgedChecked,debt:proof[3],serviceBefore:hireProof[4],serviceAfter:proof[4],before:afterRecruit.map(w=>({personal:w.personal,treasury:w.treasury})),after:after.map(w=>({personal:w.personal,treasury:w.treasury}))}}));
  console.log('PASS actual original daily payroll and personal affordability',JSON.stringify({ownerSlot,due,available,paid,debt:proof[3]}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
