const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {createServer} = require('node:http');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const launcher = path.join(__dirname,'../launcher');
const fixture = {id:'ab',name:'Pixel <8>',createdUtc:'2026-01-01T00:00:00Z'};
const testToken = 'A'.repeat(43);
let requests = [], issued = false, reject = false;
const server = createServer(async (req,res)=>{
    try {
        if (req.url === '/api/devices' || req.url === '/api/devices/ab') {
            requests.push(req.method);
            if (reject) {res.writeHead(401);res.end();return;}
            if (req.method === 'GET') return res.end(JSON.stringify({devices:issued?[fixture]:[]}));
            assert.equal(req.headers['x-sourcream-sync'],'1');
            assert.equal(req.headers.origin,'http://127.0.0.1:'+server.address().port);
            if (req.method === 'POST') {
                const chunks=[];
                for await(const part of req) chunks.push(part);
                assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString()),{name:fixture.name});
                issued = true;
                res.writeHead(201);
                return res.end(JSON.stringify({device:fixture,token:testToken}));
            }
            assert.equal(req.method,'DELETE');
            issued = false;
            res.writeHead(204);res.end();return;
        }
        if (req.url === '/' || req.url === '/local') {
            const html=await readFile(path.join(launcher,'index.html'),'utf8');
            res.setHeader('content-type','text/html');
            return res.end(req.url==='/'?html.replace('<head>',
                '<head><meta name="sourcream-selfhost" content="enabled">'):html);
        }
        if (/^\/(?:launcher|devices|backup|import|sync|i18n)\.mjs$/.test(req.url)) {
            res.setHeader('content-type','text/javascript');
            return res.end(await readFile(path.join(launcher,req.url.slice(1))));
        }
        if (req.url === '/style.css') {
            res.setHeader('content-type','text/css');
            return res.end(await readFile(path.join(launcher,'style.css')));
        }
        res.writeHead(404);res.end();
    } catch {res.writeHead(500);res.end();}
});
(async()=>{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE || undefined});
    try {
        const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
        await page.addInitScript(()=>{
            Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}});
        });
        const base='http://127.0.0.1:'+server.address().port;
        await page.goto(base+'/local');
        assert(await page.locator('#android-devices-open').isHidden());
        assert.deepEqual(requests,[]);
        await page.goto(base);
        assert(await page.locator('#android-devices-open').isVisible());
        assert.deepEqual(requests,[]);
        const open=()=>page.locator('#android-devices-open').click();
        const status=text=>page.waitForFunction(t=>document.querySelector('#android-device-status').textContent.includes(t),text);
        await open();await status('No Android devices');
        assert.equal(await page.locator('#android-device-origin').inputValue(),base);
        await page.locator('#android-device-name').fill(fixture.name);
        await page.locator('#android-device-add').click();
        await status('Copy the token now');
        assert.equal(await page.locator('#android-device-token').inputValue(),testToken);
        assert(await page.getByRole('button',{name:'Revoke '+fixture.name,exact:true}).isVisible());
        await page.locator('#android-device-copy').click();await status('Token copied');
        assert.equal(await page.evaluate(()=>window.copied),testToken);
        assert.equal(await page.evaluate(t=>JSON.stringify([localStorage,sessionStorage]).includes(t),testToken),false);
        await page.locator('#android-devices-close').click();
        assert.equal(await page.locator('#android-device-token').inputValue(),'');
        await open();await status('Devices with access');
        assert(await page.locator('#android-device-secret').isHidden());
        let ordinary=page.getByRole('button',{name:'Revoke '+fixture.name,exact:true});
        page.once('dialog',d=>d.dismiss());await ordinary.click();
        assert.equal(requests.filter(x=>x==='DELETE').length,0);
        page.once('dialog',d=>d.accept());await ordinary.click();await status('Device access revoked');
        assert.equal(issued,false);
        reject=true;
        await page.locator('#android-devices-refresh').click();
        await status('Sign in as the server owner');
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
        console.log('BROWSER_ANDROID_DEVICES_OK: no static/API requests until opened, issue, copy, clear, revoke, auth and mobile layout');
    } finally {await browser.close();server.close();}
})().catch(err=>{console.error(err);server.close();process.exitCode=1;});
