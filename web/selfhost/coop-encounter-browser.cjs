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

  const [first,second,eta]=process.env.SOURCREAM_COOP_M2_ENCOUNTER_EXPECT.split(' ').map(Number);
  assert.deepEqual(await balance(a),[14625,9750]);assert.deepEqual(await balance(b),[14625,9750]);
  const start=(await st(a)).world;assert(start<eta);
  await a.getByLabel('Velocidade estratégica').selectOption('4');await b.getByLabel('Velocidade estratégica').selectOption('2');
  await a.waitForFunction(()=>window.qaState?.encounter?.active!==null&&window.qaState?.encounter?.active!==undefined,{},{timeout:130000});
  await b.waitForFunction(()=>window.qaState?.encounter?.active!==null&&window.qaState?.encounter?.active!==undefined,{},{timeout:30000});
  const sa=await st(a),sb=await st(b);
  assert.equal(sa.world,eta);assert.equal(sb.world,eta);
  assert(sa.paused&&sb.paused);assert.equal(sa.actualSpeed,0);assert.equal(sb.actualSpeed,0);
  assert.deepEqual(sa.encounter.active,{group:first,x:14,y:2,z:0});
  assert.deepEqual(sa.encounter.waiting,[{group:second,slot:2,x:13,y:3,z:0,due:eta}]);
  assert.deepEqual(sa.encounter,sb.encounter);
  await a.getByText('Encontro ativo: B14 · Em espera: C13',{exact:true}).waitFor();
  await new Promise(r=>setTimeout(r,3500));
  const later=await st(a);assert.deepEqual(later.encounter,sa.encounter);assert.equal(later.world,eta);
  assert.equal(later.generation,sa.generation);
  assert.deepEqual(await balance(a),[14625,9750]);assert.deepEqual(await balance(b),[14625,9750]);
  fs.writeFileSync(artifact+'/encounter-'+mode+'.json',JSON.stringify({world:eta,generation:later.generation,encounter:later.encounter}));
  console.log('PASS original prebattle interface first B14; second original due arrival C13 remains queued without strategic time advance',JSON.stringify(later.encounter));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
