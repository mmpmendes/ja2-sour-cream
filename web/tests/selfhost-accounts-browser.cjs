const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const fs = require('node:fs/promises');

(async()=>{
    const base=new URL(process.argv[2]||'http://127.0.0.1:8085/');
    assert.equal(base.hostname,'127.0.0.1');
    const owner=process.env.SOURCREAM_TEST_USERNAME;
    const secret=(await fs.readFile(process.env.SOURCREAM_TEST_PASSWORD_FILE,'utf8')).trim();
    const password='test-account-password-123';
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
    try{
        const context=await browser.newContext({viewport:{width:1280,height:900}});
        const page=await context.newPage();
        const errors=[], unexpected=[];
        context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
        context.on('page',p=>p.on('console',m=>{if(/content security policy|violates the following.*directive/i.test(m.text())) errors.push(m.text());}));
        page.on('console',m=>{if(/content security policy|violates the following.*directive/i.test(m.text())) errors.push(m.text());});
        page.on('pageerror',e=>errors.push(e.message));
        await context.route(/^https?:/, async r=>{
            const url=new URL(r.request().url());
            if(url.origin===base.origin) {
                // Exercise slow initial server synchronization: local IDBFS
                // can be ready before the save list has been rendered.
                if(url.pathname==='/api/saves' && r.request().method()==='GET')
                    await new Promise(resolve=>setTimeout(resolve,250));
                return r.continue();
            }
            unexpected.push(r.request().url());return r.abort();
        });
        let buildId;
        async function login(p,user,pw) {
            await p.goto(base.href);
            const displayedBuild = await p.locator('#build-id').textContent();
            assert.match(displayedBuild,/^[a-f0-9]{12}$/i);
            if (buildId) assert.equal(displayedBuild,buildId,'Build ID remains constant across accounts');
            buildId=displayedBuild;
            await p.locator('#username').fill(user);
            await p.locator('#password').fill(pw);
            await p.locator('#login button').click();
            await p.waitForFunction(()=>document.querySelector('meta[name="sourcream-account"]'),null,{timeout:60000});
            await p.waitForFunction(()=>document.querySelector('#save-status').textContent==='Browser save storage is ready.',null,{timeout:60000});
            // Runtime startup restores local storage, awaits initial server
            // sync, then marks the launcher ready and renders recent saves.
            await p.waitForFunction(()=>document.querySelector('#server-sync-status').textContent==='Saves are synchronized with the server.'
                && !document.querySelector('#backup-import').disabled,null,{timeout:60000});
        }
        async function importSave(p,name,byte) {
            await p.locator('#backup-import').setInputFiles({name,mimeType:'application/octet-stream',buffer:Buffer.alloc(512,byte)});
            await p.waitForFunction(n=>document.querySelector('#recent-saves').textContent.includes(n),name);
            await p.waitForFunction(()=>document.querySelector('#server-sync-status').textContent==='Saves are synchronized with the server.');
        }
        async function logout(p) {
            await p.locator('#account-logout').click();
            await p.locator('#login').waitFor();
        }
        async function getSaves(p) {
            return p.evaluate(async()=>{
                const id=document.querySelector('meta[name="sourcream-account"]').content;
                const r=await fetch('/api/saves',{headers:{'X-SourCream-Account':id}});
                return r.json();
            });
        }
        await login(page,owner,secret);
        await page.locator('#manage-accounts').click();
        await page.locator('#new-username').fill('browser-alice');
        await page.locator('#new-password').fill(password);
        await page.locator('#account-create button').click();
        await page.waitForFunction(()=>document.querySelector('#account-list').textContent.includes('browser-alice'));
        await page.locator('#security-audit-refresh').click();
        await page.waitForFunction(()=>document.querySelector('#security-audit-list').textContent.includes('account-created'));
        assert.ok(!((await page.locator('#security-audit-list').textContent()).includes(password)));
        await page.locator('#accounts-close').click();
        await page.waitForFunction(()=>document.querySelector('#security-audit-list').children.length===0);

        const audit=await page.evaluate(async()=>{
            const r=await fetch('/api/security/audit',{headers:{'X-SourCream-Account':'owner'}});
            return [r.status,await r.json()];
        });
        assert.equal(audit[0],200);
        assert.ok(audit[1].events.some(e=>e.kind==='login' && e.outcome==='success'));
        assert.ok(audit[1].events.some(e=>e.kind==='account-created' && e.outcome==='success'));
        assert.ok(!JSON.stringify(audit).includes(password));
        await importSave(page,'OwnerFixture.sav',11);
        assert.equal((await getSaves(page)).saves.length,1);
        await logout(page);
        await login(page,'browser-alice',password);
        assert.ok(await page.locator('#manage-accounts').isHidden());
        assert.equal(await page.evaluate(async()=>{
            const id=document.querySelector('meta[name="sourcream-account"]').content;
            return (await fetch('/api/security/audit',{headers:{'X-SourCream-Account':id}})).status;
        }),403);
        assert.ok(await page.locator('#android-devices-open').isHidden());
        assert.equal(await page.locator('#recent-saves').isHidden(),true);
        assert.deepEqual((await getSaves(page)).saves,[]);
        await importSave(page,'AliceFixture.sav',22);
        assert.deepEqual((await getSaves(page)).saves.map(s=>s.name),['AliceFixture.sav']);
        const aliceId=await page.locator('meta[name="sourcream-account"]').getAttribute('content');
        await logout(page);
        await login(page,owner,secret);
        assert.deepEqual((await getSaves(page)).saves.map(s=>s.name),['OwnerFixture.sav']);
        assert.ok((await page.locator('#recent-saves').textContent()).includes('OwnerFixture'));
        assert.equal(await page.locator('#recent-saves').textContent().then(t=>t.includes('AliceFixture')),false);
        // Change shared browser session in another tab. The first tab's immutable
        // account header must prevent any upload to the newly logged-in account.
        const tab=await context.newPage();
        await tab.goto(base.href);
        const changed=await tab.evaluate(async password=>{
            return (await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json','X-SourCream-Sync':'1'},
                body:JSON.stringify({username:'browser-alice',password,remember:false})})).status;
        },password);
        assert.equal(changed,200);
        await page.locator('#backup-import').setInputFiles({name:'OwnerAfterSwitch.sav',mimeType:'application/octet-stream',buffer:Buffer.alloc(512,33)});
        await page.locator('#reauth-dialog').waitFor({state:'visible'});
        const other=await tab.evaluate(async id=>{
            const r=await fetch('/api/saves',{headers:{'X-SourCream-Account':id}});
            return (await r.json()).saves.map(s=>s.name);
        },aliceId);
        assert.deepEqual(other,['AliceFixture.sav']);
        await tab.close();
        await page.locator('#reauth-user').fill(owner);
        await page.locator('#reauth-password').fill(secret);
        await page.locator('#reauth-form button[type=submit]').click();
        await page.locator('#reauth-dialog').waitFor({state:'hidden'});
        await page.waitForFunction(()=>document.querySelector('#server-sync-status').textContent==='Saves are synchronized with the server.');
        assert.deepEqual(new Set((await getSaves(page)).saves.map(s=>s.name)),new Set(['OwnerFixture.sav','OwnerAfterSwitch.sav']));
        await logout(page);
        await login(page,'browser-alice',password);
        assert.equal(await page.locator('#recent-saves').textContent().then(t=>t.includes('AliceFixture')),true);
        assert.ok(!(await page.locator('#recent-saves').textContent()).includes('OwnerFixture'));
        // Actual game uses the unchanged /ja2-profile engine path but maps it
        // to the current account's independent IDBFS.
        if(process.env.SOURCREAM_REAL_GAME==='1'){
            await page.locator('#server-cache').uncheck();
            await page.locator('#server-data').click();
            await page.waitForFunction(()=>!document.querySelector('#play').disabled,null,{timeout:180000});
            await page.locator('#autosave-minutes').selectOption('0');
            await page.locator('#play').click();
            await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Engine started'));
            await page.waitForTimeout(4800);
            const tap=async(x,y)=>{const b=await page.locator('#canvas').boundingBox();await page.mouse.click(b.x+x*b.width/640,b.y+y*b.height/480);await page.waitForTimeout(500);};
            await tap(320,288);await tap(200,437);await tap(281,302);
            await page.waitForTimeout(4500);await tap(550,100);await tap(326,234);await tap(76,392);await page.waitForTimeout(1200);
            await tap(461,53);await tap(491,385);await tap(110,451);await tap(320,64);
            await page.keyboard.type('AliceRealQA');await page.keyboard.press('Enter');
            await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='Saved in this browser.');
            await page.waitForFunction(()=>document.querySelector('#server-sync-status').textContent==='Saves are synchronized with the server.');
            assert.ok((await getSaves(page)).saves.some(s=>/alicerealqa/i.test(s.name)));
            const listener=await context.newPage();
            await listener.goto(base.href);
            assert.equal(await listener.evaluate(async id=>(await fetch('/api/auth/revoke-all',{
                method:'POST',headers:{'X-SourCream-Sync':'1','X-SourCream-Account':id}
            })).status,aliceId),204);
            await listener.close();
            await page.evaluate(()=>window.dispatchEvent(new Event('online')));
            await page.locator('#reauth-dialog').waitFor({state:'visible'});
            await page.locator('#reauth-password').fill(password);
            await page.locator('#reauth-form button[type=submit]').click();
            await page.locator('#reauth-dialog').waitFor({state:'hidden'});
            assert.ok(await page.locator('#canvas').isVisible());
            await page.waitForFunction(()=>document.querySelector('#server-sync-status').textContent==='Saves are synchronized with the server.');
            assert.ok((await getSaves(page)).saves.some(s=>/alicerealqa/i.test(s.name)));

        }
        // A separate phone-sized Portuguese browser context can read the
        // admin audit without overflow or exposing its contents to members.
        const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'pt-PT'});
        try {
            const mp=await mobile.newPage();
            await mp.goto(base.href+'?lang=pt-PT');
            await mp.locator('#username').fill(owner);
            await mp.locator('#password').fill(secret);
            await mp.locator('#login button').click();
            await mp.locator('#manage-accounts').click();
            await mp.locator('#security-audit-refresh').click();
            await mp.waitForFunction(()=>document.querySelector('#security-audit-list').textContent.includes('Início de sessão'));
            assert.equal(await mp.locator('#security-audit-title').textContent(),'Auditoria de segurança');
            const dialog=await mp.locator('#accounts-dialog').boundingBox();
            assert.ok(dialog.x>=0 && dialog.x+dialog.width<=391);
            assert.ok(await mp.locator('#security-audit-list').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
            await mp.locator('#accounts-close').click();
            await mp.waitForFunction(()=>document.querySelector('#security-audit-list').children.length===0);
        } finally {await mobile.close();}
        assert.deepEqual(errors,[]);
        assert.deepEqual(unexpected,[]);
        console.log('ACCOUNT_BROWSER_OK: login, admin creation, local and server isolation, cross-tab switch blocked, in-place reauthentication'+(process.env.SOURCREAM_REAL_GAME==='1'?', real campaign saved':''));
    }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
