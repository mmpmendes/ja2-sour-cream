const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {chromium, request} = require('playwright');
const {createHash} = require('node:crypto');

(async () => {
    const url = new URL(process.argv[2] || 'http://127.0.0.1:8085/');
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a private loopback test deployment.');
    const username = process.env.SOURCREAM_TEST_USERNAME;
    const secretPath = process.env.SOURCREAM_TEST_PASSWORD_FILE;
    assert.ok(username && secretPath, 'Configure a disposable test owner and password file.');
    const password = (await fs.readFile(secretPath, 'utf8')).trimEnd();
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'sour-cream-selfhost-'));
    const profileB = await fs.mkdtemp(path.join(os.tmpdir(), 'sour-cream-selfhost-b-'));
    const output = process.env.JA2_WEB_CAPTURE_DIR;
    const unauth = await request.newContext();
    try {
        for (const endpoint of ['/', '/api/game/manifest', '/ja2.wasm', '/api/saves']) {
            const response = await unauth.get(new URL(endpoint, url).href);
            assert.equal(response.status(),401,endpoint + ' must require authentication');
        }
    } finally { await unauth.dispose(); }
    const api=await request.newContext({httpCredentials:{username,password,origin:url.origin,send:'always'}});
    const getSaves=async()=>{
        const response=await api.get(new URL('/api/saves',url).href);
        assert.equal(response.status(),200);
        return (await response.json()).saves;
    };
    const syncSave=async (name,bytes)=>{
        let match;
        const hash=createHash('sha256').update(Buffer.from(bytes)).digest('hex');
        for(let i=0;i<60;i++){
            match=(await getSaves()).find(s=>s.name===name&&s.sha256===hash);
            if(match)break;
            await new Promise(resolve=>setTimeout(resolve,500));
        }
        assert.ok(match,'Save was not synchronized to server');
        const response=await api.get(new URL('/api/saves/'+match.id,url).href);
        assert.equal(response.status(),200);
        assert.deepEqual(await response.body(),Buffer.from(bytes));
        return match;
    };
    const unexpected=[], errors=[], delivered=new Set();
    let failSaves=false;
    let context, page;
    const open=async(directory=profile)=>{
        context=await chromium.launchPersistentContext(directory, {
            executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
            viewport:{width:1280,height:900},
            httpCredentials:{username,password,origin:url.origin}
        });
        await context.route(/^https?:/, route => {
            const r=route.request(), u=new URL(r.url());
            if(u.origin===url.origin && (u.pathname==='/api/saves'||u.pathname.startsWith('/api/saves/')) && failSaves) return route.abort();
            if (u.origin===url.origin && r.method()==='GET' && !r.postData()) return route.continue();
            if (u.origin===url.origin && u.pathname==='/api/saves' && r.method()==='PUT' &&
                r.headers()['x-sourcream-sync']==='1' && r.postDataBuffer()?.length<=8*1024*1024) return route.continue();
            unexpected.push(r.method()+' '+u.origin);return route.abort();
        });
        page=context.pages()[0];
        page.on('pageerror', err=>errors.push(err.message));
        page.on('response', r=>{
            const u=new URL(r.url()); if (r.ok() && u.pathname.startsWith('/api/game/files/')) delivered.add(u.pathname);
        });
    };
    try {
        assert.deepEqual(await getSaves(),[],'Use a fresh disposable server save volume.');
        await open();
        await page.goto(url.href);
        await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='Browser save storage is ready.');
        assert.equal(await page.locator('#server-data').isVisible(),true);
        assert.equal(await page.locator('#play').isDisabled(),true);
        const manifest = await page.evaluate(async()=> {
            const r=await fetch('/api/game/manifest',{credentials:'same-origin',cache:'no-store'});
            if(!r.ok) throw new Error('Manifest unavailable');
            return r.json();
        });
        assert.ok(manifest.files.length>0 && manifest.totalBytes>0);
        const began=Date.now();
        await page.locator('#server-data').click();
        await page.waitForFunction(()=>document.querySelector('#server-bar').value>0);
        const partial = await page.locator('#server-bar').evaluate(e=>({value:e.value,max:e.max}));
        assert.ok(partial.value>0 && partial.value<=manifest.totalBytes);
        await page.waitForFunction(()=>!document.querySelector('#play').disabled,null,{timeout:180000});
        const progress = await page.locator('#server-bar').evaluate(e=>({value:e.value,max:e.max}));
        assert.deepEqual(progress,{value:manifest.totalBytes,max:manifest.totalBytes});
        const unique=new Map(manifest.files.map(f=>[f.sha256,f.size]));
        assert.equal(delivered.size,unique.size);
        const networkBytes=manifest.files.filter(f=>delivered.has('/api/game/files/'+f.id)).reduce((sum,f)=>sum+f.size,0);
        assert.equal(networkBytes,[...unique.values()].reduce((sum,n)=>sum+n,0));
        const total = await page.evaluate(files => files.reduce((total,file)=>total+Module.FS.stat('/ja2-local/data/'+file.path).size,0),manifest.files);
        assert.equal(total,manifest.totalBytes);
        if(output) await page.locator('#server-progress').screenshot({path:path.join(output,'selfhost-progress.png')});
        console.log('SELFHOST_DATA_OK:', JSON.stringify({files:manifest.files.length,networkFiles:delivered.size,networkBytes,bytes:total,seconds:(Date.now()-began)/1000}));
        await page.locator('#autosave-minutes').selectOption('0');
        await page.locator('#play').click();
        await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Engine started'));
        await page.locator('#canvas').focus();
        await page.waitForTimeout(4800);
        const tap=async(x,y)=>{const b=await page.locator('#canvas').boundingBox();await page.mouse.click(b.x+x*b.width/640,b.y+y*b.height/480);await page.waitForTimeout(500);};
        const shot=async label=>{if(output)await page.locator('#canvas').screenshot({path:path.join(output,label+'.png')});};
        await shot('selfhost-menu');
        await tap(320,288); await tap(200,437); await tap(281,302);
        await page.waitForTimeout(4500); await tap(550,100); await tap(326,234); await tap(76,392); await page.waitForTimeout(1200);
        await tap(461,53); await shot('selfhost-map');
        await tap(491,385); await tap(110,451); await tap(320,64);
        await page.keyboard.type('SelfHostQA'); await page.keyboard.press('Enter');
        await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='Saved in this browser.');
        const saves=await page.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').filter(n=>/selfhostqa.*\.sav$/i.test(n)));
        assert.equal(saves.length,1);
        assert.deepEqual(unexpected,[]);
        assert.deepEqual(errors,[]);
        console.log('SELFHOST_CAMPAIGN_OK: authenticated remote data, actual new campaign, local save',saves[0]);
        const savedBytes=await page.evaluate(name=>Array.from(Module.FS.readFile('/ja2-profile/SavedGames/'+name)),saves[0]);
        const synced=await syncSave(saves[0],savedBytes);
        console.log('SELFHOST_SERVER_SAVE_OK: actual native bytes saved to server revision',synced.revision);
        await context.close(); context=null;
        delivered.clear();
        await open();
        await page.goto(url.href);
        await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='Browser save storage is ready.');
        assert.deepEqual(await page.evaluate(name=>Array.from(Module.FS.readFile('/ja2-profile/SavedGames/'+name)),saves[0]),savedBytes);
        const warmStart=Date.now();
        // Cached server data is prepared automatically on the next launch.
        await page.waitForFunction(()=>!document.querySelector('#play').disabled,null,{timeout:180000});
        const warm=await page.locator('#server-bar').evaluate(e=>({value:e.value,max:e.max}));
        assert.deepEqual(warm,progress);
        assert.equal(delivered.size,0,'Warm start must not download game files');
        assert.match(await page.locator('#server-detail').textContent(),/0.0 MB downloaded/);
        if(output)await page.locator('#server-progress').screenshot({path:path.join(output,'selfhost-warm.png')});
        console.log('SELFHOST_WARM_OK:',JSON.stringify({networkFiles:delivered.size,cachedBytes:total,seconds:(Date.now()-warmStart)/1000}));
        await page.locator('#autosave-minutes').selectOption('0');
        await page.locator('#play').click();
        await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Engine started'));
        await page.locator('#canvas').focus();
        await page.waitForTimeout(4800);
        await tap(320,326);await tap(330,64);await tap(215,452);
        await page.waitForTimeout(2500);await shot('selfhost-warm-loaded');
        assert.deepEqual(unexpected,[]);
        assert.deepEqual(errors,[]);
        console.log('SELFHOST_WARM_SAVE_OK: original saved bytes preserved across browser restart');

        // Simulate network loss for the saves API while an actual campaign is
        // running; the IDBFS save must still be stored, then synchronize on retry.
        failSaves=true;
        await tap(491,385);await tap(110,451);await tap(320,64);
        await page.keyboard.type('OfflineSyncQA');await page.keyboard.press('Enter');
        await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='Saved in this browser.');
        const offlineName=await page.evaluate(()=>Module.FS.readdir('/ja2-profile/SavedGames').find(n=>/offlinesyncqa.*\.sav$/i.test(n)));
        assert.ok(offlineName);
        const offlineBytes=await page.evaluate(name=>Array.from(Module.FS.readFile('/ja2-profile/SavedGames/'+name)),offlineName);
        assert.equal((await getSaves()).some(s=>s.name===offlineName),false);
        failSaves=false;
        await page.evaluate(()=>window.dispatchEvent(new Event('online')));
        await syncSave(offlineName,offlineBytes);
        console.log('SELFHOST_OFFLINE_SAVE_OK: local save synchronized after reconnection');

        // Fresh second browser profile with no cache or IDBFS. No manual import.
        await context.close(); context=null; delivered.clear();
        await open(profileB);
        await page.goto(url.href);
        await page.waitForFunction(()=>document.querySelector('#server-sync-status').textContent==='Saves are synchronized with the server.',null,{timeout:60000});
        assert.deepEqual(await page.evaluate(name=>Array.from(Module.FS.readFile('/ja2-profile/SavedGames/'+name)),saves[0]),savedBytes);
        assert.deepEqual(await page.evaluate(name=>Array.from(Module.FS.readFile('/ja2-profile/SavedGames/'+name)),offlineName),offlineBytes);
        await page.locator('#server-data').click();
        await page.waitForFunction(()=>!document.querySelector('#play').disabled,null,{timeout:180000});
        await page.locator('#autosave-minutes').selectOption('0');
        await page.locator('#play').click();
        await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Engine started'));
        await page.locator('#canvas').focus();
        await page.waitForTimeout(4800);
        await tap(320,326);await tap(330,64);await tap(215,452);
        await page.waitForTimeout(2500);await shot('selfhost-second-browser-loaded');
        assert.deepEqual(unexpected,[]);
        assert.deepEqual(errors,[]);
        console.log('SELFHOST_SECOND_PROFILE_OK: real campaign saves pulled automatically and load menu exercised');

    } finally { if(context)await context.close(); await api.dispose(); await fs.rm(profile,{recursive:true,force:true}); await fs.rm(profileB,{recursive:true,force:true}); }
})().catch(err=>{console.error(err);process.exitCode=1;});
