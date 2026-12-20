const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
    const data = process.env.JA2_ORIGINAL_GAME_DIR;
    assert.ok(data, 'Set JA2_ORIGINAL_GAME_DIR to the local original Data directory');
    const url = new URL(process.argv[2] || 'http://127.0.0.1:8752/');
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a loopback preview');
    const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'ja2-web-profile-'));
    const blocked = [];
    const errors = [];
    let context;
    let page;
    const profileFiles = () => Module.FS.readdir('/ja2-profile/SavedGames').filter(s => s.endsWith('.sav'));
    const open = async () => {
        context = await chromium.launchPersistentContext(userData, {
            executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
            viewport: {width: 1280, height: 900},
        });
        await context.route('**/*', route => {
            const req = route.request();
            if (new URL(req.url()).origin === url.origin && req.method() === 'GET' && !req.postData()) return route.continue();
            blocked.push(req.method() + ' ' + new URL(req.url()).origin);
            return route.abort();
        });
        page = context.pages()[0];
        page.on('pageerror', err => errors.push(err.message));
        await page.goto(url.href);
        await page.waitForFunction(() => document.querySelector('#save-status').textContent === 'Browser save storage is ready.');
    };
    const shot = async label => {
        if (process.env.JA2_WEB_CAPTURE_DIR) {
            await page.locator('#canvas').screenshot({path: path.join(process.env.JA2_WEB_CAPTURE_DIR, 'web-autosave-' + label + '.png')});
        }
    };
    const tap = async (x,y) => {
        const b = await page.locator('#canvas').boundingBox();
        await page.mouse.click(b.x+x*b.width/640,b.y+y*b.height/480);
        await page.waitForTimeout(500);
    };
    const start = async () => {
        await page.locator('#game-directory').setInputFiles(path.resolve(data));
        await page.locator('#play').click({timeout:30000});
        await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Engine started'));
        await page.locator('#canvas').focus();
        await page.waitForTimeout(3500);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(1500);
    };
    const saved = () => page.waitForFunction(() => document.querySelector('#save-status').textContent === 'Saved in this browser.');
    try {
        await open();
        const duplicate = await context.newPage();
        await duplicate.goto(url.href);
        await duplicate.waitForFunction(() => document.querySelector('#save-status').textContent.includes('another tab'));
        await duplicate.close();
        await page.bringToFront();
        await page.locator('#autosave-minutes').selectOption('1');
        await start();
        await tap(320,288); await tap(200,437); await tap(281,302);
        await page.waitForTimeout(2500); await page.keyboard.press('Escape'); await page.waitForTimeout(1500);
        await tap(550,100); await tap(326,234); await tap(76,392); await page.waitForTimeout(1000);
        await tap(461,53);

        await page.evaluate(() => {
            const {FS} = Module;
            const sync = FS.syncfs;
            FS.syncfs = function(populate, callback) {
                FS.syncfs = sync;
                queueMicrotask(() => callback(new Error('Synthetic IndexedDB failure for testing')));
            };
        });
        await tap(491,385); await tap(110,451); await tap(320,64);
        await page.keyboard.type('WebManual');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelector('#save-status').textContent.startsWith('Save not stored'));
        await page.locator('#save-retry').click();
        await saved();
        const manual = (await page.evaluate(profileFiles)).find(s=>s.includes('webmanual'));
        assert.ok(manual);
        await page.evaluate(name => {
            window.manualBaseline = Module.FS.readFile('/ja2-profile/SavedGames/' + name);
        }, manual);
        await page.waitForFunction(() => {
            const files = Module.FS.readdir('/ja2-profile/SavedGames');
            return files.filter(s=>/^auto\d+\.sav$/i.test(s)).length === 2;
        }, null, {timeout: 185000});
        await saved();
        const files = (await page.evaluate(profileFiles)).sort();
        assert.equal(files.length, 3);
        assert.equal(await page.evaluate(name => {
            const fresh = Module.FS.readFile('/ja2-profile/SavedGames/' + name);
            return fresh.length === window.manualBaseline.length && fresh.every((v,i)=>v===window.manualBaseline[i]);
        }, manual), true);
        await context.close();
        context = undefined;

        await open();
        assert.deepEqual((await page.evaluate(profileFiles)).sort(), files);
        await start();
        await tap(320,326);
        await shot('load-menu');
        await tap(330,64); await tap(215,452);
        await page.waitForTimeout(2000);
        await shot('loaded');
        assert.deepEqual(blocked, []);
        assert.deepEqual(errors, []);
        console.log('SC11_AUTOSAVE_OK: two automatic slots, unchanged manual save, failed sync recovery, real restart');
    } finally {
        if (context) await context.close();
        await fs.rm(userData, {recursive:true,force:true});
    }
})().catch(err => { console.error(err); process.exitCode = 1; });
