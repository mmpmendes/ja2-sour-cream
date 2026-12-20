const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
    const data = process.env.JA2_ORIGINAL_GAME_DIR;
    assert.ok(data, 'Set JA2_ORIGINAL_GAME_DIR to the local original Data directory');
    const url = new URL(process.argv[2] || 'http://127.0.0.1:8752/');
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a loopback preview');
    const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE || undefined});
    try {
        const page = await browser.newPage();
        const dialogs = [];
        const unwanted = [];
        let accept = false;
        page.on('dialog', async dialog => {
            dialogs.push(dialog.type());
            if (accept) await dialog.accept();
            else await dialog.dismiss();
        });
        await page.route('**/*', route => {
            const req = route.request();
            if (new URL(req.url()).origin === url.origin && req.method() === 'GET' && !req.postData()) return route.continue();
            unwanted.push(req.method() + ' ' + new URL(req.url()).origin);
            return route.abort();
        });

        const ready = () => page.waitForFunction(() => !document.querySelector('#game-directory').disabled);
        async function start() {
            await ready();
            await page.locator('#game-directory').setInputFiles(path.resolve(data));
            await page.locator('#play').click({timeout: 30000});
            await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Engine started'));
            assert.equal(await page.evaluate(() => navigator.userActivation.hasBeenActive), true);
            await page.locator('#canvas').click({position: {x: 4, y: 4}});
        }

        await page.goto(url.href);
        await ready();
        await page.locator('#status').click();
        await page.reload();
        assert.deepEqual(dialogs, [], 'No warning before play');

        await start();
        assert.equal(await page.evaluate(() => {
            const event = new Event('beforeunload', {cancelable: true});
            return !window.dispatchEvent(event) && event.defaultPrevented;
        }), true, 'An active session cancels the shared unload event');
        await Promise.all([page.waitForEvent('dialog', {timeout: 5000}), page.evaluate(() => setTimeout(() => location.reload(), 0))]);
        assert.equal(await page.locator('#canvas').isVisible(), true);
        assert.deepEqual(dialogs, ['beforeunload']);

        await page.locator('#reload').click();
        assert.equal(await page.locator('#canvas').isVisible(), true);
        assert.deepEqual(dialogs, ['beforeunload', 'confirm']);

        accept = true;
        await Promise.all([page.waitForEvent('domcontentloaded'), page.locator('#reload').click()]);
        await ready();
        assert.deepEqual(dialogs, ['beforeunload', 'confirm', 'confirm'], 'No duplicate prompt on confirmed launcher restart');

        await start();
        await Promise.all([page.waitForEvent('domcontentloaded'), page.evaluate(() => setTimeout(() => location.reload(), 0))]);
        await ready();
        assert.deepEqual(dialogs, ['beforeunload', 'confirm', 'confirm', 'beforeunload']);
        assert.deepEqual(unwanted, []);
        console.log('SC11_CLOSE_WARNING_OK: no pre-play prompt, native reload cancel/accept, single restart prompt');
    } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
