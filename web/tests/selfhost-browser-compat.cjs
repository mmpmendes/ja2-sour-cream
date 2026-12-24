const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const playwright = require('playwright');

(async()=>{
    const kind=process.argv[2]||'chromium';
    assert.ok(['chromium','firefox','webkit'].includes(kind));
    const url=new URL(process.argv[3]||'http://127.0.0.1:8085/');
    assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname));
    const username=process.env.SOURCREAM_TEST_USERNAME;
    const secret=process.env.SOURCREAM_TEST_PASSWORD_FILE;
    assert.ok(username&&secret,'Configure disposable private server credentials.');
    const password=(await fs.readFile(secret,'utf8')).trimEnd();
    const profile=await fs.mkdtemp(path.join(os.tmpdir(),'sour-cream-compat-'));
    const output=process.env.JA2_WEB_CAPTURE_DIR;
    let context,page;
    const unexpected=[],errors=[];
    let files=0,bytes=0;
    async function open(){
        context=await playwright[kind].launchPersistentContext(profile,{
            ...(kind==='chromium'&&process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),
            viewport:{width:1280,height:900},httpCredentials:{username,password,origin:url.origin}
        });
        await context.route(/^https?:/,r=>{
            const u=new URL(r.request().url());
            if(u.origin===url.origin&&r.request().method()==='GET')return r.continue();
            unexpected.push(u.origin);return r.abort();
        });
        page=context.pages()[0]||await context.newPage();
        page.on('pageerror',e=>errors.push(e.message));
        page.on('response',r=>{
            if(r.ok()&&new URL(r.url()).pathname.startsWith('/api/game/files/')){
                files++;bytes+=Number(r.headers()['content-length']||0);
            }
        });
        await page.goto(url.href);
        await page.waitForFunction(()=>!document.querySelector('#server-data').disabled,null,{timeout:60000});
    }
    async function load(automatic=false){
        if(!automatic)await page.locator('#server-data').click();
        await page.waitForFunction(()=>!document.querySelector('#play').disabled,null,{timeout:240000});
        const progress=await page.locator('#server-bar').evaluate(e=>({value:e.value,max:e.max}));
        assert.ok(progress.max>0);assert.equal(progress.value,progress.max);
        return progress.max;
    }
    try{
        await open();
        const persistent=(await page.locator('#save-status').textContent()).includes('ready');
        const started=Date.now();
        const total=await load();
        const cold={files,bytes,seconds:(Date.now()-started)/1000};
        const status=await page.locator('#server-cache-status').textContent();
        await page.locator('#autosave-minutes').selectOption('0');
        await page.locator('#play').click();
        await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Engine started'),null,{timeout:30000});
        await page.waitForTimeout(5000);
        if(output)await page.locator('#canvas').screenshot({path:path.join(output,kind+'-menu.png')});
        await context.close();context=null;files=0;bytes=0;
        const again=Date.now();
        await open();
        assert.equal(await load(true),total);
        const warm={files,bytes,seconds:(Date.now()-again)/1000};
        const warmStatus=await page.locator('#server-cache-status').textContent();
        assert.deepEqual(errors,[]);
        assert.deepEqual(unexpected,[]);
        console.log('SELFHOST_BROWSER_OK',JSON.stringify({kind,persistent,cold,warm,cache:status,warmCache:warmStatus,total}));
    }finally{
        if(context)await context.close();
        await fs.rm(profile,{recursive:true,force:true});
    }
})().catch(err=>{console.error(err.message);process.exitCode=1;});
