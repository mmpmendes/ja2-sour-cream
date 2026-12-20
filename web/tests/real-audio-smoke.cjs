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
        const page = await browser.newPage({viewport: {width: 1280, height: 850}});
        const problems = [];
        const unexpected = [];
        page.on('pageerror', err => problems.push(err.message));
        page.on('console', msg => {
            if (/SoundInitHardware|Music Play Error|Error processing audio stream/.test(msg.text())) {
                problems.push(msg.text());
            }
        });
        await page.route('**/*', route => {
            const req = route.request();
            if (new URL(req.url()).origin === url.origin && req.method() === 'GET' && !req.postData()) {
                return route.continue();
            }
            unexpected.push(req.method() + ' ' + new URL(req.url()).origin);
            return route.abort();
        });
        await page.addInitScript(() => {
            const proto = ScriptProcessorNode.prototype;
            const prop = Object.getOwnPropertyDescriptor(proto, 'onaudioprocess');
            const result = window.audioSmoke = {callbacks: 0, nonSilent: 0};
            Object.defineProperty(proto, 'onaudioprocess', {...prop, set(fn) {
                prop.set.call(this, typeof fn !== 'function' ? fn : function (e) {
                    fn.call(this, e);
                    result.callbacks++;
                    if (e.outputBuffer.getChannelData(0).some(sample => Math.abs(sample) > 0.0001)) {
                        result.nonSilent++;
                    }
                });
            }});
        });
        await page.goto(url.href);
        const choose = page.locator('#game-directory');
        await page.waitForFunction(() => !document.querySelector('#game-directory').disabled);
        await choose.setInputFiles(path.resolve(data));
        await page.waitForFunction(() => !document.querySelector('#play').disabled, null, {timeout: 30000});
        await page.locator('#play').click();
        await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Engine started'));
        const canvas = page.locator('#canvas');
        await canvas.focus();
        await page.waitForTimeout(5000);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(2000);
        if (process.env.JA2_WEB_CAPTURE_DIR) {
            await canvas.screenshot({path: path.join(process.env.JA2_WEB_CAPTURE_DIR, 'web-audio-menu.png')});
        }
        // Confirm playback lasts well beyond the initially primed ring (131072 frames).
        const first = await page.evaluate(() => window.audioSmoke.nonSilent);
        assert.ok(first > 0, 'No non-silent audio callbacks');
        await page.waitForTimeout(6500);
        const result = await page.evaluate(() => window.audioSmoke);
        assert.ok(result.nonSilent > first + 8, JSON.stringify({first, ...result}));
        assert.deepEqual(problems, []);
        assert.deepEqual(unexpected, []);
        console.log('SC11_REAL_AUDIO_OK:', JSON.stringify({first, ...result}));
    } finally {
        await browser.close();
    }
})().catch(err => { console.error(err); process.exitCode = 1; });
