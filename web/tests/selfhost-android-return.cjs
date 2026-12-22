const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {chromium, request} = require('playwright');
const {createHash}=require('node:crypto');

(async()=>{
    const url=new URL(process.argv[2]||'http://127.0.0.1:8085/');
    assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname));
    const username=process.env.SOURCREAM_TEST_USERNAME;
    const secret=process.env.SOURCREAM_TEST_PASSWORD_FILE;
    const expected=process.env.SOURCREAM_ANDROID_SAVE_NAME;
    const sha=process.env.SOURCREAM_ANDROID_SAVE_SHA256;
    assert.ok(username&&secret&&expected&&/^[0-9a-f]{64}$/.test(sha));
    const password=(await fs.readFile(secret,'utf8')).trimEnd();
    const api=await request.newContext({httpCredentials:{username,password,origin:url.origin,send:'always'}});
    const profile=await fs.mkdtemp(path.join(os.tmpdir(),'sour-cream-android-return-'));
    const output=process.env.JA2_WEB_CAPTURE_DIR;
    let context;
    try{
        const list=await api.get(new URL('/api/saves',url).href);
        assert.equal(list.status(),200);
        const saves=(await list.json()).saves;
        const native=saves.find(s=>s.name===expected);
        assert.ok(native,'Android save has not reached the server');
        assert.equal(native.sha256,sha,'Server metadata differs from native Android bytes');
        const res=await api.get(new URL('/api/saves/'+native.id+'?revision='+native.revision,url).href);
        assert.equal(res.status(),200);
        const body=await res.body();
        assert.equal(createHash('sha256').update(body).digest('hex'),sha);
        context=await chromium.launchPersistentContext(profile,{
            executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,
            viewport:{width:1280,height:900},httpCredentials:{username,password,origin:url.origin}
        });
        const page=context.pages()[0],errors=[];
        page.on('pageerror',err=>errors.push(err.message));
        await context.route(/^https?:/,route=>{
            assert.equal(new URL(route.request().url()).origin,url.origin);
            assert.equal(route.request().method(),'GET');
            return route.continue();
        });
        await page.goto(url.href);
        await page.waitForFunction(()=>!document.querySelector('#server-data').disabled,null,{timeout:60000});
        const local=await page.evaluate(async name=>{
            const bytes=Module.FS.readFile('/ja2-profile/SavedGames/'+name);
            return {hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join(''),
                length:bytes.length,mtime:Module.FS.stat('/ja2-profile/SavedGames/'+name).mtime.getTime(),
                files:Module.FS.readdir('/ja2-profile/SavedGames').filter(n=>/\.sav$/i.test(n)).map(n=>({name:n,mtime:Module.FS.stat('/ja2-profile/SavedGames/'+n).mtime.getTime()}))};
        },expected);
        assert.equal(local.hash,sha);
        assert.equal(local.length,native.size);
        assert.equal(local.mtime,Math.max(...local.files.map(s=>s.mtime)),'Most recent server save must be first in Load Game');
        await page.locator('#server-data').click();
        await page.waitForFunction(()=>!document.querySelector('#play').disabled,null,{timeout:180000});
        await page.locator('#autosave-minutes').selectOption('0');
        await page.locator('#play').click();
        await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Engine started'));
        await page.locator('#canvas').focus();
        await page.waitForTimeout(4800);
        const tap=async(x,y)=>{const b=await page.locator('#canvas').boundingBox();await page.mouse.click(b.x+x*b.width/640,b.y+y*b.height/480);await page.waitForTimeout(500);};
        const shot=async label=>{if(output)await page.locator('#canvas').screenshot({path:path.join(output,label+'.png')});};
        await tap(320,326);await shot('android-return-load-list');
        await tap(330,64);await tap(215,452);
        await page.waitForTimeout(2500);await shot('android-return-map');
        assert.deepEqual(errors,[]);
        console.log('ANDROID_SERVER_RETURN_OK:',JSON.stringify({name:native.name,bytes:native.size,sha256:sha,revision:native.revision,
            profile:'fresh Chrome',newest:true,downloadVerified:true}));
    }finally{
        if(context)await context.close();
        await api.dispose();
        await fs.rm(profile,{recursive:true,force:true});
    }
})().catch(err=>{console.error(err.message);process.exitCode=1;});
