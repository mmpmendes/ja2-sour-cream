const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
  const [base,password,mode,partner,campaign,epoch,generation]=process.argv.slice(2);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
  try{
    const contexts=await Promise.all([browser.newContext(),browser.newContext()]);
    const names=['owner',partner];
    const panels=[];
    for(let i=0;i<2;i++){
      const c=contexts[i],login=await c.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username:names[i],password}});
      assert.equal(login.status(),200);
      const page=await c.newPage();await page.goto(base+'/coop');
      const card=page.locator('article').filter({has:page.getByRole('heading',{name:campaign,exact:true})});
      await card.getByRole('button',{name:'Entrar na sessão'}).click();
      panels.push(page.locator('#session-panel'));
    }
    const a=panels[0],b=panels[1];
    await a.getByText('Jogadores ligados: 2/2').waitFor();
    await b.getByText('Jogadores ligados: 2/2').waitFor();
    await a.getByText('Checkpoint privado: revisão '+generation+' · sessão '+epoch,{exact:true}).waitFor({timeout:90000});
    await a.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});
    await a.getByText('Aguardando todos os jogadores e a velocidade escolhida.').waitFor();
    if(mode==='recovery'){
      await a.getByText(/Recuperado o último checkpoint confirmado/).waitFor();
      console.log('PASS forced server failure: prior durable generation recovered, new epoch, warning, clock paused');
    }else if(mode==='stable'){
      await a.getByRole('button',{name:'Pedir avanço do relógio'}).click();
      await b.getByRole('button',{name:'Pedir avanço do relógio'}).click();
      await a.getByText('Todos os jogadores autorizaram o avanço.').waitFor();
      await a.getByText(/Motor em execução|Motor a aguardar evento original/).waitFor();
      await a.getByRole('button',{name:'Pedir pausa'}).click();
      await a.getByText('Checkpoint privado: revisão '+(Number(generation)+1)+' · sessão '+epoch,{exact:true}).waitFor({timeout:30000});
      await a.getByText('Pausa confirmada',{exact:true}).waitFor();
      console.log('PASS isolated stable fixture: native autosave committed to durable runtime generation');
    }else if(mode==='stable-restart'){
      assert.equal(await a.getByText(/Recuperado o último checkpoint confirmado/).count(),0);
      console.log('PASS stable fixture restart: durable revision and new epoch recovered paused');
    }
    for(const panel of panels)await panel.getByRole('button',{name:'Sair da sessão'}).click();
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
