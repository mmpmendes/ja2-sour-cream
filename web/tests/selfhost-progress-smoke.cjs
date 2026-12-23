const {chromium} = require('playwright');
const {createServer} = require('node:http');
const {createHash} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const assert = require('node:assert/strict');
const path = require('node:path');
const engine = process.argv[2];
assert.ok(engine, 'Pass the staged Web preview directory.');
const bytes = Buffer.alloc(1048576, 42);
let api = 0;
const staticTypes = new Map([
    ['/style.css','text/css'], ['/launcher.mjs','text/javascript'], ['/i18n.mjs','text/javascript'],
    ['/backup.mjs','text/javascript'], ['/sync.mjs','text/javascript'], ['/devices.mjs','text/javascript'], ['/import.mjs','text/javascript'],
    ['/ja2.js','text/javascript'], ['/ja2.wasm','application/wasm'],
    ['/ja2.data','application/octet-stream'],
]);
const server = createServer(async (req, res) => {
    try {
        if (req.method !== 'GET') {res.writeHead(405);res.end();return;}
        if (req.url === '/api/saves') {res.end(JSON.stringify({saves:[]}));return;}
        if (req.url === '/api/game/manifest') {
            ++api;
            res.setHeader('content-type','application/json');
            res.end(JSON.stringify({version:'v',totalBytes:bytes.length,files:[{
                id:'a',path:'Binarydata.slf',size:bytes.length,
                sha256:createHash('sha256').update(bytes).digest('hex'),
            }]})); return;
        }
        if (req.url === '/api/game/files/a') {
            let offset=0;
            res.setHeader('Content-Type','application/octet-stream');
            const timer=setInterval(()=>{
                res.write(bytes.subarray(offset,offset+65536));
                offset+=65536;
                if(offset===bytes.length){clearInterval(timer);res.end();}
            },140);
            res.on('close',()=>clearInterval(timer));return;
        }
        if (req.url==='/'||req.url==='/local') {
            res.setHeader('content-type','text/html');
            let source=await readFile(path.join(engine,'index.html'),'utf8');
            if(req.url==='/')source=source.replace('<head>','<head><meta name="sourcream-selfhost" content="enabled">');
            res.end(source);return;
        }
        const type=staticTypes.get(req.url);
        if(!type){res.writeHead(404);res.end();return;}
        res.setHeader('content-type',type);
        res.end(await readFile(path.join(engine,req.url.slice(1))));
    }catch{res.writeHead(500);res.end();}
});
(async()=>{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
    try{
        const page=await b.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
        const base='http://127.0.0.1:'+server.address().port;
        const unexpected=[];
        await page.route(/^https?:/, r=>{
            const q=r.request();
            if(new URL(q.url()).origin===base&&q.method()==='GET')return r.continue();
            unexpected.push(q.url());return r.abort();
        });
        await page.goto(base+'/local');
        await page.waitForFunction(()=>!document.querySelector('#game-directory').disabled);
        assert(await page.locator('#server-data').isHidden());
        assert.equal(api,0);
        await page.goto(base+'/');
        await page.locator('#server-data').click();
        await page.waitForFunction(()=>{const p=document.querySelector('#server-bar');return p.value>0&&p.value<p.max;});
        assert(await page.locator('#play').isDisabled());
        assert(await page.locator('#game-directory').isDisabled());
        await page.locator('#server-cancel').click();
        await page.waitForFunction(()=>document.querySelector('#server-stage').textContent==='Download canceled.');
        assert(await page.locator('#play').isDisabled());
        assert.equal(await page.evaluate(()=>Module.FS.analyzePath('/ja2-local').exists),false);
        await page.locator('#server-retry').click();
        await page.waitForFunction(()=>document.querySelector('#server-stage').textContent==='Ready to play');
        assert(!(await page.locator('#play').isDisabled()));
        assert.equal(await page.evaluate(()=>Module.FS.readFile('/ja2-local/data/Binarydata.slf').length),bytes.length);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
        assert.deepEqual(unexpected,[]);
        // The server mode must not depend on the directory picker API.
        const noPicker=await b.newPage();
        await noPicker.addInitScript(()=>{delete HTMLInputElement.prototype.webkitdirectory;});
        await noPicker.goto(base+'/');
        await noPicker.waitForFunction(()=>!document.querySelector('#server-data').disabled);
        assert.equal(await noPicker.evaluate(()=>'webkitdirectory' in document.querySelector('#game-directory')),false);
        assert(await noPicker.locator('#game-directory').isDisabled());
        await noPicker.locator('#server-data').click();
        await noPicker.waitForFunction(()=>document.querySelector('#server-stage').textContent==='Ready to play');
        assert(!(await noPicker.locator('#play').isDisabled()));
        await noPicker.close();
        console.log('BROWSER_SERVER_PROGRESS_OK');
    }finally{await b.close();server.close();}
})().catch(err=>{console.error(err);server.close();process.exitCode=1;});
