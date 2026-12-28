const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const [base,password,cid,mode,artifact]=process.argv.slice(2);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
  const [owner,alice]=await Promise.all([browser.newContext(),browser.newContext()]);
  for(const ctx of [owner,alice])await ctx.addInitScript(()=>{
    const original=WebSocket.prototype.addEventListener;
    WebSocket.prototype.addEventListener=function(type,callback,...opts){
      if(type!=='message'||typeof callback!=='function')return original.call(this,type,callback,...opts);
      return original.call(this,type,function(e){window.qaState=JSON.parse(e.data);return callback.call(this,e);},...opts);
    };
  });
  for(const [ctx,username] of [[owner,'owner'],[alice,'Alice']]){
    assert.equal((await ctx.request.post(base+'/api/auth/login',{headers:{Origin:base,'X-SourCream-Sync':'1'},data:{username,password}})).status(),200);
  }
  const a=await owner.newPage(),b=await alice.newPage();
  async function enter(page){
    await page.goto(base+'/coop');
    await page.locator('article').filter({has:page.getByRole('heading',{name:'Tactical projection QA'})}).getByRole('button',{name:'Entrar na sessão'}).click();
    await page.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:90000});
    await page.getByText('Jogadores ligados: 2/2',{exact:true}).waitFor();
    await page.locator('#wallet-balances').getByText(/Saldo pessoal:/).waitFor();
  }
  const st=p=>p.evaluate(()=>window.qaState);
  const balance=async p=>{const s=await p.locator('#wallet-balances').textContent();const m=/Saldo pessoal: \$(\d+) · Tesouraria: \$(\d+)/.exec(s);assert(m,s);return [Number(m[1]),Number(m[2])];};
  await Promise.all([enter(a),enter(b)]);
  if(mode==='restart'){
    const final=JSON.parse(fs.readFileSync(artifact+'/mine-final.json','utf8'));
    assert.deepEqual(await balance(a),final.a);assert.deepEqual(await balance(b),final.b);
    assert.equal((await st(a)).world,final.world);assert.equal((await st(a)).generation,final.gen);
    console.log('PASS actual original mine income persisted on restart');return;
  }
  assert.deepEqual(await balance(a),[14625,9750]);assert.deepEqual(await balance(b),[14625,9750]);
  const start=(await st(a)).world;assert(start<118800);
  await a.getByLabel('Velocidade estratégica').selectOption('4');await b.getByLabel('Velocidade estratégica').selectOption('2');
  await a.waitForFunction(()=>window.qaState?.world>=118800,{},{timeout:100000});
  await a.getByLabel('Velocidade estratégica').selectOption('0');await b.getByLabel('Velocidade estratégica').selectOption('0');
  await a.getByText('Pausa confirmada',{exact:true}).waitFor({timeout:30000});await b.getByText('Pausa confirmada',{exact:true}).waitFor();
  await a.waitForFunction(()=>window.qaState?.generation>=1&&document.querySelector('#wallet-balances')?.textContent!=='Saldo pessoal: $14625 · Tesouraria: $9750');
  await b.waitForFunction(()=>window.qaState?.generation>=1&&document.querySelector('#wallet-balances')?.textContent!=='Saldo pessoal: $14625 · Tesouraria: $9750');
  const ba=await balance(a),bb=await balance(b);
  assert.equal(ba[1],bb[1]);const amount=ba[0]+bb[0]+ba[1]-39000;
  assert(amount>0);const common=Math.floor(amount/4),pool=amount-common;
  assert.deepEqual(ba,[14625+Math.ceil(pool/2),9750+common]);assert.deepEqual(bb,[14625+Math.floor(pool/2),9750+common]);
  const final={a:ba,b:bb,amount,world:(await st(a)).world,gen:(await st(a)).generation};
  fs.writeFileSync(artifact+'/mine-final.json',JSON.stringify(final));
  console.log('PASS actual scheduled mine income from original clock',JSON.stringify(final));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
