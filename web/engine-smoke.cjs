const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const base = new URL(process.argv[2] || 'http://127.0.0.1:8765/');
const timeout = 20000;

async function start(browser, args) {
    const page = await browser.newPage();
    try {
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const fixture = new URL('sc11-cli-check.html', base).href;
        await page.route(fixture, route => route.fulfill({
            contentType: 'text/html',
            body: `<!doctype html><meta charset="utf-8"><canvas id="canvas"></canvas>
<script>
window.result = {output:[]};
var Module = {
    arguments: ${JSON.stringify(args)},
    canvas: document.getElementById('canvas'),
    print: msg => result.output.push(String(msg)),
    printErr: msg => result.output.push(String(msg)),
    onAbort: fault => { result.fault=String(fault); result.done=true; },
    postRun: [() => { result.done=true; }],
};
</script><script src="ja2.js"></script>`,
        }));
        const wasm = page.waitForResponse(r => r.url() === new URL('ja2.wasm', base).href, { timeout });
        const [response] = await Promise.all([wasm, page.goto(fixture, {timeout})]);
        assert.equal(response.status(), 200);
        assert.match((await response.allHeaders())['content-type'], /^application\/wasm\b/);
        await page.waitForFunction(expectMissing => {
            const result = window.result;
            return result?.done || (expectMissing && result?.output.some(
                line => line.includes('The gamedir') && line.includes('does not exist')
            ));
        }, !args.includes('-help'), {timeout});
        const result = await page.evaluate(() => window.result);
        assert.equal(result.fault, undefined, result.output.join('\n'));
        assert.deepEqual(errors, []);
        return result.output.join('\n');
    } finally {
        await page.close();
    }
}

(async () => {
    const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE || undefined});
    try {
        const help = await start(browser, ['-gamedir', '/tmp', '-help']);
        assert.match(help, /Usage: ja2 \[options\]/);
        assert.match(help, /-gamedir/);
        assert.doesNotMatch(help, /\[ERROR\]/);
        const missing = await start(browser, ['-gamedir', '/sc11-intentionally-not-present']);
        assert.match(missing, /The gamedir .*sc11-intentionally-not-present.* does not exist/);
        assert.doesNotMatch(missing, /Could not find home directory/);
        console.log('SC11_ENGINE_OK: help and missing-data diagnostic passed in separate Chromium contexts');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
