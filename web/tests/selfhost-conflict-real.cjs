const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {chromium, request} = require('playwright');
const {createHash} = require('node:crypto');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const name='SyncConflictQA.sav';
const bytes=n=>Buffer.alloc(512,n);

(async()=>{
    const url=new URL(process.argv[2]||'http://127.0.0.1:8085/');
    assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname));
    const username=process.env.SOURCREAM_TEST_USERNAME;
    const secret=process.env.SOURCREAM_TEST_PASSWORD_FILE;
    assert.ok(username&&secret,'Configure disposable server owner credentials.');
    const password=(await fs.readFile(secret,'utf8')).trimEnd();
    const api=await request.newContext({httpCredentials:{username,password,origin:url.origin,send:'always'}});
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'sour-cream-conflict-'));
    const contexts=[];
    const getSaves=async()=>{
        const r=await api.get(new URL('/api/saves',url).href);
        assert.equal(r.status(),200);
        return (await r.json()).saves;
    };
    const waitFor=async(predicate,label)=>{
        for(let i=0;i<100;i++){const value=await predicate();if(value)return value;await new Promise(r=>setTimeout(r,200));}
        throw new Error('Timed out: '+label);
    };
    const open=async(label)=>{
        const profile=path.join(root,label);
        const context=await chromium.launchPersistentContext(profile,{
            executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,
            viewport:{width:950,height:750},httpCredentials:{username,password,origin:url.origin}
        });
        contexts.push(context);
        const p=context.pages()[0], state={blocked:false,page:p};
        await context.route(/^https?:/,r=>{
            const u=new URL(r.request().url());
            assert.equal(u.origin,url.origin);
            if(state.blocked&&u.pathname.startsWith('/api/saves'))return r.abort();
            return r.continue();
        });
        await p.goto(url.href);
        await p.waitForFunction(()=>!document.querySelector('#server-data').disabled);
        return state;
    };
    const read=async(p,n)=>Buffer.from(await p.evaluate(name=>Array.from(Module.FS.readFile('/ja2-profile/SavedGames/'+name)),n));
    const edit=async(p,n)=>{
        // This is the same durable-save callback the engine invokes after a write.
        // Synthetic bytes are never offered to the game engine.
        await p.evaluate(({name,n})=>{
            Module.FS.writeFile('/ja2-profile/SavedGames/'+name,new Uint8Array(512).fill(n));
            Module.onSaveWritten();
        },{name,n});
        await p.waitForFunction(()=>document.querySelector('#save-status').textContent==='Saved in this browser.');
    };
    try{
        assert.deepEqual(await getSaves(),[],'Use a fresh disposable state volume.');
        const a=await open('a');
        await a.page.locator('#backup-import').setInputFiles({name,mimeType:'application/octet-stream',buffer:bytes(1)});
        await waitFor(async()=> (await getSaves()).some(s=>s.name===name&&s.revision===1&&s.sha256===hash(bytes(1))),'first sync');
        const b=await open('b');
        assert.deepEqual(await read(b.page,name),bytes(1));
        a.blocked=true;b.blocked=true;
        await Promise.all([edit(a.page,2), edit(b.page,3)]);
        assert.deepEqual(await read(a.page,name),bytes(2));
        assert.deepEqual(await read(b.page,name),bytes(3));
        assert.equal((await getSaves())[0].revision,1);
        a.blocked=false;b.blocked=false;
        await Promise.all([a.page.evaluate(()=>dispatchEvent(new Event('online'))), b.page.evaluate(()=>dispatchEvent(new Event('online')))]);
        const saved=await waitFor(async()=>{
            const rows=await getSaves();
            return rows.length===2&&rows.some(s=>s.name===name&&s.revision===2)&&rows.some(s=>s.name.includes('[conflict '))?rows:null;
        },'preserve both conflicting versions');
        assert.deepEqual(saved.map(s=>s.sha256).sort(),[hash(bytes(2)),hash(bytes(3))].sort());
        const conflicted=await waitFor(async()=>{
            for(const p of [a.page,b.page])if((await p.locator('#server-sync-status').textContent()).includes('Save conflict:'))return p;
            return null;
        },'conflict UI');
        assert.ok(conflicted);
        const c=await open('c');
        for(const row of saved){
            assert.equal(hash(await read(c.page,row.name)),row.sha256);
        }
        // Reload the losing profile: re-sync must not create spurious aliases.
        await conflicted.reload();
        await conflicted.waitForFunction(()=>!document.querySelector('#server-data').disabled);
        assert.deepEqual((await getSaves()).map(s=>s.sha256).sort(),saved.map(s=>s.sha256).sort());
        console.log('SELFHOST_CONFLICT_OK: two independent Chrome profiles edited the same revision offline; both exact versions on server, explicit conflict status, third profile restored both, retry created no extra copies');
    }finally{
        for(const c of contexts)await c.close().catch(()=>{});
        await api.dispose();
        await fs.rm(root,{recursive:true,force:true});
    }
})().catch(err=>{console.error(err);process.exitCode=1;});
