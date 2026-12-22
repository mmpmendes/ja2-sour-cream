const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
    const source = process.env.JA2_PORTABLE_SAVE;
    const data = process.env.JA2_ORIGINAL_GAME_DIR;
    assert.ok(source && data, 'Set JA2_PORTABLE_SAVE to a disposable native tactical save and JA2_ORIGINAL_GAME_DIR to local game data');
    const origin = new URL(process.argv[2] || 'http://127.0.0.1:8796/');
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname));
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'ja2-portable-'));
    const output = process.env.JA2_WEB_CAPTURE_DIR;
    const bytes = await fs.readFile(source);
    const name = path.basename(source);
    const errors = [], unexpected = [];
    let context, page;
    const open = async () => {
        context = await chromium.launchPersistentContext(profile, {
            executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
            viewport: {width: 1280, height: 900}, acceptDownloads: true,
        });
        await context.route(/^https?:/, route => {
            const req = route.request();
            if (new URL(req.url()).origin === origin.origin && req.method() === 'GET' && !req.postData()) return route.continue();
            unexpected.push(req.method() + ' ' + new URL(req.url()).origin);
            return route.abort();
        });
        page = context.pages()[0];
        page.on('pageerror', err => errors.push(err.message));
        await page.goto(origin.href);
        await page.waitForFunction(() => document.querySelector('#save-status').textContent === 'Browser save storage is ready.');
    };
    const savedBytes = file => page.evaluate(file => Array.from(Module.FS.readFile('/ja2-profile/SavedGames/' + file)), file);
    const exportSelected = async (file, destination) => {
        await page.locator('#save-export-name').selectOption(file);
        const pending = page.waitForEvent('download');
        await page.locator('#save-export').click();
        const download = await pending;
        assert.equal(download.suggestedFilename(), file);
        await download.saveAs(destination);
    };
    const tap = async (x,y) => {
        const b = await page.locator('#canvas').boundingBox();
        await page.mouse.click(b.x+x*b.width/640,b.y+y*b.height/480);
        await page.waitForTimeout(500);
    };
    const shot = async name => {
        if (output) await page.locator('#canvas').screenshot({path: path.join(output, name + '.png')});
    };
    try {
        await open();
        const input = page.locator('#backup-import');
        await input.setInputFiles({name:'invalid.sav',mimeType:'application/octet-stream',buffer:Buffer.alloc(10)});
        await page.waitForFunction(() => document.querySelector('#backup-status').textContent.includes('incomplete'));
        await input.setInputFiles(source);
        await page.waitForFunction(() => document.querySelector('#backup-status').textContent.startsWith('Imported 1'));
        assert.deepEqual(Buffer.from(await savedBytes(name)), bytes);
        const altered = Buffer.from(bytes);
        altered[altered.length - 1] ^= 1;
        await input.setInputFiles({name:name.toUpperCase(),mimeType:'application/octet-stream',buffer:altered});
        await page.waitForFunction(() => document.querySelector('#backup-status').textContent.includes('Nothing was replaced'));
        assert.deepEqual(Buffer.from(await savedBytes(name)), bytes);
        const exported = path.join(profile,'roundtrip.sav');
        await exportSelected(name, exported);
        assert.deepEqual(await fs.readFile(exported), bytes);
        await context.close(); context = null;

        await open();
        assert.deepEqual(Buffer.from(await savedBytes(name)), bytes);
        await page.locator('#autosave-minutes').selectOption('0');
        await page.locator('#game-directory').setInputFiles(data);
        await page.locator('#play').click({timeout:30000});
        await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Engine started'));
        await page.locator('#canvas').focus();
        await page.waitForTimeout(4800);
        await tap(320,326); await shot('portable-load-menu');
        await tap(330,64); await tap(215,452);
        await page.waitForTimeout(2500); await shot('portable-native-loaded');
        assert.equal(await page.locator('#backup-import').isDisabled(), true);
        await page.keyboard.press('o');
        await page.waitForTimeout(500);
        await shot('portable-options');
        await tap(110,452); await tap(320,64);
        await page.keyboard.type('WebCrossQA'); await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelector('#save-status').textContent === 'Saved in this browser.');
        await page.waitForFunction(() => [...document.querySelector('#save-export-name').options].some(o => /webcrossqa/i.test(o.value)));
        const fresh = await page.locator('#save-export-name').evaluate(el => [...el.options].map(o=>o.value).find(n=>/webcrossqa/i.test(n)));
        const target = output ? path.join(output,fresh) : path.join(profile,fresh);
        await exportSelected(fresh, target);
        assert.deepEqual(await fs.readFile(target), Buffer.from(await savedBytes(fresh)));
        assert.deepEqual(Buffer.from(await savedBytes(name)), bytes);
        assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
        console.log('PORTABLE_SAVE_OK: native import, same-name rejection, byte-exact download, restart, load, new Web save and export:', fresh);
    } finally {
        if (context) await context.close();
        await fs.rm(profile,{recursive:true,force:true});
    }
})().catch(err => {console.error(err); process.exitCode = 1;});
