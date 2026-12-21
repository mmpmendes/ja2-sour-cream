const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {chromium} = require('playwright');

(async () => {
    const url = new URL(process.argv[2] || 'http://127.0.0.1:8752/');
    const fixture = process.argv[3];
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a loopback preview');
    assert.ok(fixture, 'Pass a synthetic WebM fixture as the second argument');
    const buffer = await fs.readFile(fixture);
    const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE || undefined});
    try {
        for (const hasTouch of [false, true]) {
            const context = await browser.newContext({hasTouch, viewport: {width: 800, height: 600}});
            try {
                const page = await context.newPage();
                const blocked = [], errors = [];
                await context.route('**/*', route => {
                    const request = route.request();
                    if (new URL(request.url()).origin === url.origin && request.method() === 'GET' && !request.postData()) {
                        return route.continue();
                    }
                    blocked.push({method: request.method(), url: request.url()});
                    return route.abort();
                });
                page.on('pageerror', error => errors.push(error.message));
                await page.goto(url.href);
                await page.waitForFunction(() => document.querySelector('#save-status').textContent === 'Browser save storage is ready.');
                const input = page.locator('#movie-files');
                const dialog = page.locator('#movie-dialog');
                const video = page.locator('#movie-player');
                const skip = page.getByRole('button', {name: 'Skip cutscene'});
                const start = filename => page.evaluate(name => Module.webMovie.start(name), filename);
                const stopped = async () => {
                    await dialog.waitFor({state: 'hidden'});
                    assert.equal(await page.evaluate(() => Module.webMovie.active()), false);
                    assert.equal(await video.getAttribute('src'), null);
                };
                const file = (name, data = buffer) => ({name, mimeType: 'video/webm', buffer: data});
                assert.equal(await start('INTRO/OMERTA.SMK'), false);
                await input.setInputFiles([file('omerta.webm'), file('OMERTA.webm')]);
                assert.equal(await start('INTRO/OMERTA.SMK'), false, 'Ambiguous names must not play');
                await input.setInputFiles(file('omerta.webm', Buffer.from('not a WebM stream')));
                assert.equal(await start('INTRO/OMERTA.SMK'), true);
                await stopped();
                await input.setInputFiles(file('omerta.webm'));
                await page.evaluate(() => {
                    const media = document.querySelector('#movie-player');
                    media.muted = true;
                    window.finishedNaturally = false;
                    media.addEventListener('ended', () => { window.finishedNaturally = true; }, {once: true});
                });
                assert.equal(await start('INTRO/OMERTA.SMK'), true);
                await dialog.waitFor({state: 'visible'});
                assert.match(await video.getAttribute('src'), /^blob:/);
                await video.evaluate(media => media.play());
                await stopped();
                assert.equal(await page.evaluate(() => window.finishedNaturally), true);
                assert.equal(await start('INTRO/OMERTA.SMK'), true);
                await dialog.waitFor({state: 'visible'});
                if (hasTouch) await skip.tap();
                else await skip.click();
                await stopped();
                assert.deepEqual(blocked, []);
                assert.deepEqual(errors, []);
            } finally {
                await context.close();
            }
        }
        console.log('CUTSCENES_OK: natural end, mouse and touch skip, missing/duplicate/corrupt files and zero external requests');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
