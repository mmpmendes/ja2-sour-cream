const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {createServer} = require('node:http');
const {createHash} = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const engine = process.argv[2];
assert.ok(engine, 'Pass the staged Web preview directory.');
const cacheName = 'sourcream-game-cache-v1';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const assets = new Map([
    ['a', {path:'Binarydata.slf', bytes:Buffer.alloc(131072, 42)}],
    ['b', {path:'maps.slf', bytes:Buffer.alloc(98304, 17)}],
]);
let version=1, authorized=true, failSecond=false, slowSecond=false, downloads=[], manifests=0;
const staticTypes = new Map([
    ['/style.css','text/css'], ['/launcher.mjs','text/javascript'],
    ['/backup.mjs','text/javascript'], ['/sync.mjs','text/javascript'], ['/devices.mjs','text/javascript'], ['/import.mjs','text/javascript'],
    ['/ja2.js','text/javascript'], ['/ja2.wasm','application/wasm'],
    ['/ja2.data','application/octet-stream'],
]);
const server = createServer(async (req,res)=>{
    try {
        res.setHeader('Cache-Control','no-store');
        if(req.method!=='GET'){res.writeHead(405);res.end();return;}
        if(req.url.startsWith('/api/')&&!authorized){res.writeHead(401);res.end();return;}
        if(req.url==='/api/saves'){res.end(JSON.stringify({saves:[]}));return;}
        if(req.url==='/api/game/manifest'){
            manifests++;
            res.setHeader('Content-Type','application/json');
            const files=[...assets].map(([id,a])=>({id,path:a.path,size:a.bytes.length,sha256:digest(a.bytes)}));
            res.end(JSON.stringify({version:String(version),totalBytes:files.reduce((s,f)=>s+f.size,0),files}));return;
        }
        const id=req.url.split('/').at(-1);
        if(req.url.startsWith('/api/game/files/')&&assets.has(id)){
            downloads.push(id);
            if(id==='b'&&failSecond){res.writeHead(503);res.end();return;}
            res.setHeader('Content-Type','application/octet-stream');
            const bytes=assets.get(id).bytes;
            if(id==='b'&&slowSecond){
                let offset=0;
                const timer=setInterval(()=>{
                    res.write(bytes.subarray(offset,offset+4096));
                    offset+=4096;
                    if(offset>=bytes.length){clearInterval(timer);res.end();}
                },100);
                res.on('close',()=>clearInterval(timer));return;
            }
            res.end(bytes);return;
        }
        if(req.url==='/'){
            res.setHeader('Content-Type','text/html');
            res.end((await fs.readFile(path.join(engine,'index.html'),'utf8')).replace('<head>','<head><meta name="sourcream-selfhost" content="enabled">'));return;
        }
        const type=staticTypes.get(req.url);
        if(!type){res.writeHead(404);res.end();return;}
        res.setHeader('Content-Type',type);
        res.end(await fs.readFile(path.join(engine,req.url.slice(1))));
    }catch{res.writeHead(500);res.end();}
});
(async()=>{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    const profile=await fs.mkdtemp(path.join(os.tmpdir(),'sour-cream-cache-'));
    const errors=[];
    let context,page;
    async function open(init){
        context=await chromium.launchPersistentContext(profile,{executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,viewport:{width:390,height:844}});
        if(init)await context.addInitScript(init);
        await context.route(/^https?:/,r=>{
            assert.equal(new URL(r.request().url()).origin,base);
            return r.continue();
        });
        page=context.pages()[0];
        page.on('pageerror',err=>errors.push(err.message));
        await reload();
    }
    async function reload(){
        await page.goto(base);
        await page.waitForFunction(()=>!document.querySelector('#server-data').disabled);
        downloads=[];
    }
    async function close(){await context.close();context=null;}
    async function load(expected){
        const previous=manifests;
        await page.locator('#server-data').click();
        await page.waitForFunction(()=>document.querySelector('#server-stage').textContent==='Ready to play');
        assert.equal(manifests,previous+1);
        assert.deepEqual(downloads,expected);
        assert.equal(await page.locator('#play').isDisabled(),false);
        for(const a of assets.values()){
            const sha=await page.evaluate(async p=>{
                const bytes=Module.FS.readFile('/ja2-local/data/'+p);
                return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
            },a.path);
            assert.equal(sha,digest(a.bytes));
        }
    }
    async function cacheKeys(){
        return page.evaluate(async n=>{
            const root=await navigator.storage.getDirectory();
            try{
                const dir=await root.getDirectoryHandle(n);
                const keys=[];for await(const key of dir.keys())keys.push(key);
                return keys.sort();
            }catch(e){if(e.name==='NotFoundError')return [];throw e;}
        },cacheName);
    }
    const save=Buffer.alloc(512,11);
    async function checkSave(){
        assert.deepEqual(Buffer.from(await page.evaluate(()=>Array.from(Module.FS.readFile('/ja2-profile/SavedGames/CacheQA.sav')))),save);
    }
    try{
        await open();
        await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='Browser save storage is ready.');
        await page.locator('#backup-import').setInputFiles({name:'CacheQA.sav',mimeType:'application/octet-stream',buffer:save});
        await page.waitForFunction(()=>document.querySelector('#backup-status').textContent.startsWith('Imported 1'));
        await load(['a','b']);
        assert.deepEqual(await cacheKeys(),[...assets.values()].map(a=>digest(a.bytes)).sort());
        await checkSave();
        await close();await open();
        await load([]);
        assert.match(await page.locator('#server-detail').textContent(),/0.0 MB downloaded/);
        await checkSave();
        // One changed file reuses all unchanged hashes and prunes the obsolete hash.
        assets.get('b').bytes=Buffer.alloc(98304,25);version++;
        await reload();await load(['b']);
        assert.deepEqual(await cacheKeys(),[...assets.values()].map(a=>digest(a.bytes)).sort());
        // Corruption of identical size is caught by SHA-256, not just file length.
        await page.evaluate(async({n,hash,size})=>{
            const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(n);
            const handle=await dir.getFileHandle(hash);
            const w=await handle.createWritable();await w.write(new Uint8Array(size));await w.close();
        },{n:cacheName,hash:digest(assets.get('a').bytes),size:assets.get('a').bytes.length});
        await reload();await load(['a']);
        // Authentication is required even if every asset is present locally.
        authorized=false;await reload();await page.locator('#server-data').click();
        await page.waitForFunction(()=>document.querySelector('#server-stage').textContent==='Download failed.');
        assert.equal(await page.locator('#play').isDisabled(),true);
        assert.equal(downloads.length,0);
        authorized=true;
        // A competing tab's lock forces direct loading; clear must not race it.
        await reload();
        await page.evaluate(n=>new Promise(resolve=>{
            navigator.locks.request(n,async()=>{resolve();await new Promise(r=>{window.releaseCacheTestLock=r;});});
        }),cacheName);
        await load(['a','b']);
        assert.match(await page.locator('#server-cache-status').textContent(),/unavailable or busy/);
        await page.locator('#server-cache-clear').click();
        await page.waitForFunction(()=>document.querySelector('#server-cache-status').textContent.includes('Could not clear'));
        await page.evaluate(()=>window.releaseCacheTestLock());
        assert.deepEqual(await cacheKeys(),[...assets.values()].map(a=>digest(a.bytes)).sort());
        // Opt-out never reads or modifies cached entries.
        await reload();await page.locator('#server-cache').uncheck();await load(['a','b']);
        assert.deepEqual(await cacheKeys(),[...assets.values()].map(a=>digest(a.bytes)).sort());
        // Clear only the game cache, retain unrelated OPFS and IDBFS data.
        await page.evaluate(async()=>{await (await navigator.storage.getDirectory()).getDirectoryHandle('unrelated',{create:true});});
        await page.locator('#server-cache-clear').click();
        await page.waitForFunction(()=>document.querySelector('#server-cache-status').textContent.startsWith('Game cache cleared'));
        assert.deepEqual(await cacheKeys(),[]);
        await checkSave();
        assert.equal(await page.evaluate(async()=>Boolean(await (await navigator.storage.getDirectory()).getDirectoryHandle('unrelated'))),true);
        // Failed later download keeps earlier verified entry; retry reuses it.
        await reload();failSecond=true;await page.locator('#server-data').click();
        await page.waitForFunction(()=>document.querySelector('#server-stage').textContent==='Download failed.');
        assert.deepEqual(await cacheKeys(),[digest(assets.get('a').bytes)]);
        assert.equal(await page.evaluate(()=>Module.FS.analyzePath('/ja2-local').exists),false);
        failSecond=false;slowSecond=true;downloads=[];
        await page.locator('#server-retry').click();
        await page.waitForFunction(size=>document.querySelector('#server-bar').value>size,assets.get('a').bytes.length);
        await page.locator('#server-cancel').click();
        await page.waitForFunction(()=>document.querySelector('#server-stage').textContent==='Download canceled.');
        assert.deepEqual(await cacheKeys(),[digest(assets.get('a').bytes)]);
        assert.equal(await page.evaluate(()=>Module.FS.analyzePath('/ja2-local').exists),false);
        slowSecond=false;downloads=[];await load(['b']);
        // Storage quota too close to the save reserve: no cache writes.
        await page.locator('#server-cache-clear').click();
        await page.waitForFunction(()=>document.querySelector('#server-cache-status').textContent.startsWith('Game cache cleared'));
        await close();await open(()=>{navigator.storage.estimate=async()=>({quota:32*1024*1024,usage:0});});
        await load(['a','b']);assert.deepEqual(await cacheKeys(),[]);
        assert.match(await page.locator('#server-cache-status').textContent(),/Could not write/);
        await checkSave();
        await close();await open(()=>{FileSystemFileHandle.prototype.createWritable=async()=>{throw new DOMException('Test quota error','QuotaExceededError');};});
        await load(['a','b']);assert.deepEqual(await cacheKeys(),[]);
        assert.match(await page.locator('#server-cache-status').textContent(),/Could not write/);
        await checkSave();
        // Cache Storage is a compatibility fallback when OPFS is absent.
        await close();await open(()=>{Object.defineProperty(navigator.storage,'getDirectory',{value:undefined});});
        await load(['a','b']);
        assert.match(await page.locator('#server-cache-status').textContent(),/Compatible game cache/);
        await close();await open(()=>{Object.defineProperty(navigator.storage,'getDirectory',{value:undefined});});
        await load([]);
        await page.evaluate(async()=>{await caches.open('unrelated-cache');});
        await page.locator('#server-cache-clear').click();
        await page.waitForFunction(()=>document.querySelector('#server-cache-status').textContent.startsWith('Game cache cleared'));
        assert.equal(await page.evaluate(()=>caches.has('unrelated-cache')),true);
        assert.equal(await page.evaluate(()=>caches.has('sourcream-game-responses-v1')),false);
        await checkSave();
        // Both storage APIs unavailable: still play from the server.
        await close();await open(()=>{
            Object.defineProperty(navigator.storage,'getDirectory',{value:undefined});
            Object.defineProperty(window,'caches',{value:undefined});
        });
        await load(['a','b']);
        assert.match(await page.locator('#server-cache-status').textContent(),/unavailable/);
        await checkSave();
        assert.deepEqual(errors,[]);
        console.log('BROWSER_GAME_CACHE_OK: restart, delta, corrupt repair, auth, lock, opt-out, clear, cancel/retry, quota and write error, compatible cache fallback, unavailable, save isolation');
    }finally{
        if(context)await close();
        await fs.rm(profile,{recursive:true,force:true});
        server.close();
    }
})().catch(err=>{console.error(err);server.close();process.exitCode=1;});
