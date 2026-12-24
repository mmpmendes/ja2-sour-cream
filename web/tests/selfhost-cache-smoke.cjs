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
let version=1, buildId='000000000001', authorized=true, failSecond=false, slowSecond=false, downloads=[], manifests=0;
const staticTypes = new Map([
    ['/style.css','text/css'], ['/launcher.mjs','text/javascript'], ['/i18n.mjs','text/javascript'],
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
            res.end(JSON.stringify({version:String(version),buildId,totalBytes:files.reduce((s,f)=>s+f.size,0),files}));return;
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
        downloads=[];
        await page.goto(base);
        await page.waitForFunction(()=>!document.querySelector('#server-data').disabled);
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
                const keys=[];for await(const key of dir.keys())if(/^[0-9a-f]{64}$/.test(key))keys.push(key);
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
        await page.locator('#server-auto').uncheck();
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
        await page.locator('#server-cache').check();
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
        // A separate IndexedDB blob cache is the fallback when OPFS is absent.
        await close();await open(()=>{Object.defineProperty(navigator.storage,'getDirectory',{value:undefined});});
        await load(['a','b']);
        assert.match(await page.locator('#server-cache-status').textContent(),/Compatible game cache/);
        await close();await open(()=>{Object.defineProperty(navigator.storage,'getDirectory',{value:undefined});});
        await load([]);
        // Replace a same-size blob with corrupt bytes: exactly one network repair.
        await page.evaluate(async({hash,size})=>{
            const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('sourcream-game-blobs-v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
            await new Promise((resolve,reject)=>{const t=db.transaction('files','readwrite');t.objectStore('files').put(new Blob([new Uint8Array(size)]),hash);t.oncomplete=resolve;t.onabort=reject;});
            db.close();
            await new Promise((resolve,reject)=>{const r=indexedDB.open('unrelated-db',1);r.onupgradeneeded=()=>r.result.createObjectStore('unrelated');r.onsuccess=()=>{r.result.close();resolve();};r.onerror=reject;});
        },{hash:digest(assets.get('a').bytes),size:assets.get('a').bytes.length});
        await reload();await load(['a']);
        // If a browser cannot persist a save, free reconstructable cache and
        // retry the local write once. The existing save profile remains intact.
        await page.evaluate(()=>{
            const oldSync=Module.FS.syncfs.bind(Module.FS);let first=true;
            Module.FS.syncfs=(populate,cb)=>{
                if(!populate&&first){first=false;queueMicrotask(()=>cb(new Error('Simulated quota')));}
                else oldSync(populate,cb);
            };
            Module.FS.writeFile('/ja2-profile/SavedGames/EmergencyQA.sav',new Uint8Array(512).fill(37));
            Module.onSaveWritten();
        });
        await page.waitForFunction(()=>document.querySelector('#server-cache-status').textContent.includes('cleared to recover'));
        await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='Saved in this browser.');
        assert.equal(await page.evaluate(()=>indexedDB.databases().then(dbs=>dbs.some(db=>db.name==='sourcream-game-blobs-v1'))),false);
        await reload();await load(['a','b']);
        assert.deepEqual(Buffer.from(await page.evaluate(()=>Array.from(Module.FS.readFile('/ja2-profile/SavedGames/EmergencyQA.sav')))),Buffer.alloc(512,37));
        await page.locator('#server-cache-clear').click();
        await page.waitForFunction(()=>document.querySelector('#server-cache-status').textContent.startsWith('Game cache cleared'));
        const databases=await page.evaluate(()=>indexedDB.databases().then(dbs=>dbs.map(db=>db.name)));
        assert.ok(databases.includes('unrelated-db'));assert.ok(!databases.includes('sourcream-game-blobs-v1'));
        await checkSave();
        // Both game cache APIs unavailable: still play from the server.
        await close();await open(()=>{
            Object.defineProperty(navigator.storage,'getDirectory',{value:undefined});
            const open=IDBFactory.prototype.open;
            IDBFactory.prototype.open=function(name,...args){
                if(name==='sourcream-game-blobs-v1')throw new Error('Simulated unavailable game cache');
                return open.call(this,name,...args);
            };
        });
        await load(['a','b']);
        assert.match(await page.locator('#server-cache-status').textContent(),/unavailable/);
        await checkSave();
        // Restore normal browser APIs, enable automatic loading, and verify
        // hash work independently from the network and the game FS contents.
        await close();await open(()=>{
            window.gameHashCalls=0;
            const digest=crypto.subtle.digest.bind(crypto.subtle);
            crypto.subtle.digest=(algorithm,buffer)=>{
                if([131072,98304].includes(buffer.byteLength))window.gameHashCalls++;
                return digest(algorithm,buffer);
            };
        });
        await page.locator('#server-cache-clear').click();
        await page.waitForFunction(()=>document.querySelector('#server-cache-status').textContent.startsWith('Game cache cleared'));
        await page.locator('#server-auto').check();
        await load(['a','b']);
        async function automatic(expectedHashes,expectedDownloads=[]){
            const before=manifests;
            await reload();
            await page.waitForFunction(()=>!document.querySelector('#play').disabled);
            assert.equal(manifests,before+1);
            assert.deepEqual(downloads,expectedDownloads);
            assert.equal(await page.evaluate(()=>window.gameHashCalls),expectedHashes);
            await checkSave();
        }
        await automatic(0);
        // Existing caches created before source preference are auto-discovered.
        await page.evaluate(()=>localStorage.removeItem('sour-cream-server-source-v1'));
        await automatic(0);
        // A new server build with unchanged Data must verify, not download.
        buildId='000000000002';await automatic(2);await automatic(0);
        await page.evaluate(async n=>{
            const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(n);
            const handle=await dir.getFileHandle('verification-v1.json');
            const records=JSON.parse(await (await handle.getFile()).text());
            for(const record of Object.values(records))record.verifiedAt-=8*24*60*60*1000;
            const stream=await handle.createWritable();await stream.write(JSON.stringify(records));await stream.close();
        },cacheName);
        await automatic(2);await automatic(0);
        // A changed file timestamp triggers an immediate check, even during
        // the seven-day window; only the corrupt asset is downloaded.
        await page.evaluate(async({n,hash,size})=>{
            const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(n);
            const handle=await dir.getFileHandle(hash);
            const stream=await handle.createWritable();
            await stream.write(new Uint8Array(size));await stream.close();
        },{n:cacheName,hash:digest(assets.get('a').bytes),size:assets.get('a').bytes.length});
        await automatic(2,['a']);await automatic(0);
        // An explicit check still always hashes, even before the interval.
        const before=await page.evaluate(()=>window.gameHashCalls);
        await page.locator('#server-data').click();
        await page.waitForFunction(()=>!document.querySelector('#play').disabled);
        assert.equal(await page.evaluate(()=>window.gameHashCalls),before+2);
        // The manifest still must authorize every automatic load.
        authorized=false;await reload();
        assert.equal(await page.locator('#play').isDisabled(),true);
        assert.equal(await page.locator('#server-stage').textContent(),'Download failed.');
        assert.deepEqual(downloads,[]);
        authorized=true;
        await automatic(0);
        await page.locator('#server-auto').uncheck();
        await reload();
        assert.equal(await page.locator('#play').isDisabled(),true);
        assert.deepEqual(downloads,[]);
        // The compatible blob cache has the same verification schedule.
        await page.locator('#server-cache-clear').click();
        await page.waitForFunction(()=>document.querySelector('#server-cache-status').textContent.startsWith('Game cache cleared'));
        await page.locator('#server-auto').check();
        await close();await open(()=>{
            Object.defineProperty(navigator.storage,'getDirectory',{value:undefined});
            window.gameHashCalls=0;
            const digest=crypto.subtle.digest.bind(crypto.subtle);
            crypto.subtle.digest=(algorithm,buffer)=>{
                if([131072,98304].includes(buffer.byteLength))window.gameHashCalls++;
                return digest(algorithm,buffer);
            };
        });
        await load(['a','b']);
        await automatic(0);
        buildId='000000000003';await automatic(2);await automatic(0);
        await page.evaluate(async()=>{
            const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('sourcream-game-blobs-v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
            await new Promise((resolve,reject)=>{
                const tx=db.transaction('files','readwrite');
                const cursor=tx.objectStore('files').openCursor();
                cursor.onsuccess=()=>{const c=cursor.result;if(c){const record=c.value;record.verifiedAt-=8*24*60*60*1000;c.update(record);c.continue();}};
                tx.oncomplete=resolve;tx.onabort=reject;
            });
            db.close();
        });
        await automatic(2);await automatic(0);
        assert.deepEqual(errors,[]);
        console.log('AUTOMATIC_CACHE_OK: prior preference, legacy discovery, build change, seven-day interval, manual verification, auth and opt-out');
        console.log('BROWSER_GAME_CACHE_OK: restart, delta, corrupt repair, auth, lock, opt-out, clear, cancel/retry, quota and write error, compatible cache fallback, cache recovery of a failed local save, unavailable, save isolation');
    }finally{
        if(context)await close();
        await fs.rm(profile,{recursive:true,force:true});
        server.close();
    }
})().catch(err=>{console.error(err);server.close();process.exitCode=1;});
