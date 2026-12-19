const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
    const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE || undefined});
    try {
        const page = await browser.newPage();
        const lines = [];
        const errors = [];
        page.on('console', event => lines.push(event.text()));
        page.on('pageerror', error => errors.push(error.message));
        const done = page.waitForEvent('console', {predicate: event => event.text().startsWith('SC11_FRAME_OK:')});
        const [result] = await Promise.all([
            done, page.goto(process.argv[2] || 'http://127.0.0.1:8765/frame-check.html'),
        ]);
        assert.ok(lines.indexOf('SC11_FRAME_MAIN_RETURNED') >= 0);
        assert.ok(lines.indexOf('SC11_FRAME_MAIN_RETURNED') < lines.indexOf(result.text()));
        assert.deepEqual(errors, []);
        console.log(result.text());
    } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
