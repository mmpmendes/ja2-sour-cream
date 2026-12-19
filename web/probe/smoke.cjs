const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');

(async () => {
    const executablePath = process.env.CHROMIUM_EXECUTABLE || undefined;
    const browser = await chromium.launch({ executablePath });
    try {
        const page = await browser.newPage({ viewport: { width: 900, height: 650 }, deviceScaleFactor: 1 });
        const errors = [];
        const failures = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('requestfailed', request => failures.push(request.url()));
        const wasm = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/web-probe.wasm'));
        const ready = page.waitForEvent('console', { predicate: event => event.text() === 'SC11_PROBE_OK rust=42 fs=ok sdl_frames=3' });
        const [response] = await Promise.all([
            wasm, ready, page.goto(process.argv[2] || 'http://127.0.0.1:8765/web-probe.html'),
        ]);
        assert.equal(response.status(), 200);
        assert.match((await response.allHeaders())['content-type'], /^application\/wasm\b/);
        const canvas = page.locator('#canvas');
        assert.deepEqual(await canvas.evaluate(c => [c.width, c.height]), [320, 200]);
        const image = PNG.sync.read(await canvas.screenshot({ path: process.env.PROBE_SCREENSHOT }));
        const pixel = (x, y) => Array.from(image.data.subarray(4 * (y * image.width + x), 4 * (y * image.width + x) + 3));
        assert.deepEqual(pixel(160, 100), [38, 196, 123]);
        assert.deepEqual(pixel(10, 10), [17, 26, 43]);
        assert.deepEqual(errors, []);
        assert.deepEqual(failures, []);
        console.log('SC11_BROWSER_OK: WASM HTTP 200, Rust returned 42 and verified filesystem, SDL rendered 3 frames at 320x200');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
