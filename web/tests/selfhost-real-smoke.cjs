const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {chromium, request} = require('playwright');

(async () => {
    const url = new URL(process.argv[2] || 'http://127.0.0.1:8085/');
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a private loopback test deployment.');
    const username = process.env.SOURCREAM_TEST_USERNAME;
    const secretPath = process.env.SOURCREAM_TEST_PASSWORD_FILE;
    assert.ok(username && secretPath, 'Configure a disposable test owner and password file.');
    const password = (await fs.readFile(secretPath, 'utf8')).trimEnd();
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'sour-cream-selfhost-'));
    const output = process.env.JA2_WEB_CAPTURE_DIR;
    const unauth = await request.newContext();
    try {
        for (const endpoint of ['/', '/api/game/manifest', '/ja2.wasm']) {
            const response = await unauth.get(new URL(endpoint, url).href);
            assert.equal(response.status(),401,endpoint + ' must require authentication');
        }
    } finally { await unauth.dispose(); }
    const context = await chromium.launchPersistentContext(profile, {
        executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
        viewport:{width:1280,height:900},
        httpCredentials:{username,password,origin:url.origin}
    });
    const unexpected=[], errors=[], delivered=new Set();
    try {
        await context.route(/^https?:/, route => {
            const r=route.request(), u=new URL(r.url());
            if (u.origin===url.origin && r.method()==='GET' && !r.postData()) return route.continue();
            unexpected.push(r.method()+' '+u.origin);return route.abort();
        });
        const page=context.pages()[0];
        page.on('pageerror', err=>errors.push(err.message));
        page.on('response', r=>{
            const u=new URL(r.url()); if (r.ok() && u.pathname.startsWith('/api/game/files/')) delivered.add(u.pathname);
        });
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
        assert.equal(delivered.size,manifest.files.length);
        const total = await page.evaluate(files => files.reduce((total,file)=>total+Module.FS.stat('/ja2-local/data/'+file.path).size,0),manifest.files);
        assert.equal(total,manifest.totalBytes);
        if(output) await page.locator('#server-progress').screenshot({path:path.join(output,'selfhost-progress.png')});
        console.log('SELFHOST_DATA_OK:', JSON.stringify({files:delivered.size,bytes:total,seconds:(Date.now()-began)/1000}));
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
    } finally { await context.close(); await fs.rm(profile,{recursive:true,force:true}); }
})().catch(err=>{console.error(err);process.exitCode=1;});
