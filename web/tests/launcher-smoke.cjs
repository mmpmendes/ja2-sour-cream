const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ja2-web-test-'));
    const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE || undefined});
    try {
        const bad = path.join(root, 'Wrong');
        const game = path.join(root, 'Original');
        await fs.mkdir(bad);
        await fs.mkdir(path.join(game, 'Data'), {recursive: true});
        await fs.writeFile(path.join(bad, 'notes.txt'), 'not game data');
        // Explicitly invalid synthetic archive. It must not be accepted by the engine.
        await fs.writeFile(path.join(game, 'Data', 'fixture.slf'), 'SC11_LOCAL_TEST_ONLY');
        await fs.writeFile(path.join(game, 'outside.txt'), 'must not be staged or sent');
        const page = await browser.newPage();
        const errors = [];
        const lines = [];
        page.on('console', event => lines.push(event.text()));
        const unexpected = [];
        const url = new URL(process.argv[2] || 'http://127.0.0.1:8765/');
        page.on('pageerror', err => errors.push(err.message));
        page.on('request', req => {
            const u = new URL(req.url());
            if (u.origin !== url.origin || req.method() !== 'GET' ||
                /fixture\.slf|outside\.txt|SC11_LOCAL_TEST_ONLY/.test(req.url()) || req.postData()) {
                unexpected.push(req.url());
            }
        });
        await page.goto(url.href);
        const input = page.locator('#game-directory');
        const play = page.locator('#play');
        await page.waitForFunction(() => !document.querySelector('#game-directory').disabled);
        assert.equal(await play.isDisabled(), true);
        await input.setInputFiles(bad);
        await page.waitForFunction(() => document.querySelector('#status').textContent.includes('No game archives'));
        assert.equal(await play.isDisabled(), true);
        await input.setInputFiles(game);
        await page.waitForFunction(() => !document.querySelector('#play').disabled);
        assert.equal(await page.evaluate(() => new TextDecoder().decode(Module.FS.readFile('/ja2-local/data/fixture.slf'))),
            'SC11_LOCAL_TEST_ONLY');
        assert.equal(await page.evaluate(() => Module.FS.analyzePath('/ja2-local/outside.txt').exists), false);
        assert.equal(await page.locator('#canvas').isHidden(), true);
        assert.deepEqual(errors, []);
        assert.deepEqual(unexpected, []);
        await play.click();
        await page.waitForFunction(() => {
            const status = document.querySelector('#status').textContent;
            return !document.querySelector('#reload').hidden &&
                status !== 'Starting the engine…';
        });
        const status = await page.locator('#status').textContent();
        assert.equal(await page.locator('#canvas').isHidden(), true, status);
        assert.doesNotMatch(status, /Engine started/);
        assert.ok(lines.some(line => line.includes('Logging to file')), lines.join('\n'));
        assert.deepEqual(unexpected, []);
        console.log('SC11_LAUNCHER_OK: invalid folder rejected, Data staged exactly, outside file excluded, no uploads');
        console.log('SC11_INVALID_ARCHIVE_OK:', status);
    } finally {
        await browser.close();
        await fs.rm(root, {recursive:true, force:true});
    }
})().catch(err => { console.error(err); process.exitCode = 1; });
