const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const url = new URL(process.argv[2] || 'http://127.0.0.1:8765/');
    assert.equal(url.hostname, '127.0.0.1');
    const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE || undefined});
    try {
        for (const [width, height, touch] of [[1440,900,false],[1024,768,false],[390,844,true],[915,412,true]]) {
            const page = await browser.newPage({viewport:{width,height}, hasTouch:touch, isMobile:touch});
            const errors = [];
            page.on('pageerror', e => errors.push(e.message));
            await page.goto(url.href);
            await page.waitForFunction(() => !document.querySelector('#game-directory').disabled);
            assert.equal(await page.locator('#canvas').isHidden(), true);
            assert.equal(await page.locator('#play').isDisabled(), true);
            assert.equal(await page.locator('#server-data').isHidden(), true);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
            assert.ok(await page.locator('#save-summary').textContent());
            assert.equal(await page.locator('#recent-saves').isHidden(), true);
            await page.locator('#backup-import').setInputFiles({
                name:'HQ-QA.sav', mimeType:'application/octet-stream', buffer:Buffer.alloc(512, 7)
            });
            await page.waitForFunction(() => document.querySelector('#recent-saves').textContent.includes('HQ-QA.sav'));
            assert.equal(await page.locator('#recent-saves li').count(), 1);
            assert.ok(await page.locator('#recent-saves time').getAttribute('datetime'));
            assert.ok(await page.locator('#save-summary').textContent().then(t=>t.includes('1 campaign file')));

            // Exercise the stage layout without needing proprietary game data.
            await page.evaluate(() => {
                const canvas = document.querySelector('#canvas');
                canvas.width=640; canvas.height=480; canvas.hidden=false;
                document.body.classList.add('game-active');
                document.querySelector('#reload').hidden=false;
                document.querySelector('#fullscreen-game').hidden=false;
                document.querySelector('#game-save-indicator').hidden=false;
                canvas.focus({preventScroll:true});
            });
            const rect = await page.locator('#canvas').boundingBox();
            assert.ok(Math.abs(rect.width / rect.height - 4/3) < 0.02, JSON.stringify(rect));
            assert.ok(rect.y >= 0 && rect.y + rect.height <= height + 1, JSON.stringify(rect));
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
            assert.deepEqual(errors, []);
            await page.close();
            console.log('COMMAND_CENTER_LAYOUT_OK', width, height, rect.width, rect.height);
        }
    } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
