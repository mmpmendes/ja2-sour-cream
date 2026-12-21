const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const origin = new URL(process.argv[2] || 'http://127.0.0.1:8769/');
assert.equal(origin.hostname, '127.0.0.1', 'Run tests against the local reference');
(async () => {
    const executablePath = process.env.CHROMIUM_EXECUTABLE;
    const browser = await chromium.launch(executablePath ? {executablePath} : {});
    try {
        for (const [label, viewport, touch, expectedWidth, expectedHeight] of [
            ['touch landscape', {width: 915, height: 412}, true, 528, 396],
            ['touch short landscape', {width: 740, height: 360}, true, 458.67, 344],
            ['touch portrait', {width: 412, height: 860}, true, 380, 285],
            ['desktop', {width: 1280, height: 850}, false, 640, 480]
        ]) {
            const ctx = await browser.newContext({viewport, isMobile: touch, hasTouch: touch});
            try {
                await ctx.route(/^https?:/, r => {
                    const u = new URL(r.request().url());
                    return u.origin === origin.origin && r.request().method() === 'GET' ? r.continue() : r.abort();
                });
                const page = await ctx.newPage();
                await page.goto(origin.href);
                const result = await page.locator('#canvas').evaluate(canvas => {
                    canvas.width = 640;
                    canvas.height = 480;
                    canvas.hidden = false;
                    canvas.scrollIntoView({block: 'center'});
                    const rect = canvas.getBoundingClientRect();
                    return {width: rect.width, height: rect.height, top: rect.top, bottom: rect.bottom, portHeight: innerHeight, bodyWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth};
                });
                const close = (x, y) => Math.abs(x - y) < 1;
                assert.ok(close(result.width, expectedWidth) && close(result.height, expectedHeight), label + ': ' + JSON.stringify(result));
                assert.equal(result.bodyWidth, result.viewportWidth, label + ': no horizontal overflow');
                if (touch) assert.ok(result.top >= -1 && result.bottom <= result.portHeight + 1, label + ': entire canvas visible');
                console.log(label + ': ' + result.width + '×' + result.height);
            } finally { await ctx.close(); }
        }
    } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
