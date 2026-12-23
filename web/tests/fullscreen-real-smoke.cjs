// Optional real-data regression; use the isolated selfhost-accounts-browser.sh
// with SOURCREAM_REAL_GAME=1. Never attach to a production server or profile.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require('playwright');

(async () => {
    const base = new URL(process.argv[2]);
    assert.equal(base.hostname, '127.0.0.1');
    assert.equal(process.env.SOURCREAM_REAL_GAME, '1');
    const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE || undefined});
    try {
        const ctx = await browser.newContext({
            locale: 'pt-PT', viewport: {width: 412, height: 915},
            screen: {width: 412, height: 915}, deviceScaleFactor: 2.24, isMobile: true, hasTouch: true
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.on('console', m => {
            if (/unrecoverable error|Game has been terminated|Invalid character given|unexpected WASM exception/i.test(m.text())) errors.push(m.text());
        });
        await ctx.route(/^https?:/, r => new URL(r.request().url()).origin === base.origin ? r.continue() : r.abort());
        await page.goto(base.href);
        await page.locator('#username').fill(process.env.SOURCREAM_TEST_USERNAME);
        await page.locator('#password').fill((await fs.readFile(process.env.SOURCREAM_TEST_PASSWORD_FILE, 'utf8')).trim());
        await page.locator('#login button').click();
        await page.waitForFunction(() => document.querySelector('#save-status')?.textContent === 'Armazenamento de gravações do navegador pronto.', null, {timeout: 60000});
        await page.locator('#engine-language').selectOption('pt-PT');
        await page.locator('#server-cache').uncheck();
        await page.locator('#server-data').click();
        await page.waitForFunction(() => !document.querySelector('#play').disabled, null, {timeout: 240000});
        await page.locator('#autosave-minutes').selectOption('0');
        await page.locator('#play').click();
        await page.waitForFunction(() => document.querySelector('#server-stage')?.textContent === 'Jogo iniciado.', null, {timeout: 90000});
        // Wait for the opening movie fallback/main menu as in actual campaign QA.
        await page.waitForTimeout(22000);
        const canvas = page.locator('#canvas');
        const tap = async (x,y) => {
            const b = await canvas.boundingBox();
            assert.ok(Math.abs(b.width/b.height - 4/3) < 0.02, JSON.stringify(b));
            await page.touchscreen.tap(b.x + x*b.width/640, b.y + y*b.height/480);
            await page.waitForTimeout(650);
        };
        // Compare the entire normalized frame, not just its CSS bounding box.
        // On the old renderer the cropped setup shifts by ~8% average RGB error.
        const sample = async (tag) => {
            await page.waitForFunction(() => {
                const b = document.querySelector('#canvas').getBoundingClientRect();
                return b.top >= -1 && b.bottom <= innerHeight + 1 &&
                    b.left >= -1 && b.right <= innerWidth + 1;
            });
            const backing = await canvas.evaluate(c => ({width:c.width,height:c.height}));
            assert.ok(backing.width >= 640 && backing.height >= 480,
                tag + ' backing framebuffer must not shrink: ' + JSON.stringify(backing));
            const png = await canvas.screenshot();
            if (process.env.JA2_UI_CAPTURE_DIR) {
                await fs.writeFile(process.env.JA2_UI_CAPTURE_DIR+'/'+tag+'-canvas.png',png);
                await page.screenshot({path:process.env.JA2_UI_CAPTURE_DIR+'/'+tag+'-stage.png'});
            }
            return page.evaluate(async data => {
                const im = new Image();
                im.src = 'data:image/png;base64,' + data;
                await im.decode();
                const c = document.createElement('canvas');
                c.width=80; c.height=60;
                const g = c.getContext('2d');
                g.drawImage(im,0,0,80,60);
                return Array.from(g.getImageData(0,0,80,60).data);
            }, png.toString('base64'));
        };
        const distance = (a,b) => a.reduce((sum,x,i) => sum + (i%4 === 3 ? 0 : Math.abs(x-b[i])),0) / (80*60*3*255);
        const menu = await sample('menu');
        await tap(320,290); // New game opens initial settings, not a saved campaign.
        await page.waitForTimeout(1200);
        const baseline = await sample('setup-portrait');
        assert.ok(distance(menu,baseline)>0.05, 'New game setup opened');
        const check = async tag => {
            const d = distance(baseline,await sample(tag));
            console.log(tag, 'normalized frame difference:', d);
            assert.ok(d<0.035, tag+' should preserve the full setup image, including OK and Cancel');
        };
        await page.setViewportSize({width:915,height:412});
        await page.waitForTimeout(1000);
        await check('setup-landscape');
        await page.locator('#fullscreen-game').click();
        await page.waitForFunction(() => document.fullscreenElement?.id === 'game-stage');
        await page.waitForTimeout(1000);
        await check('setup-fullscreen');
        await tap(440,438); // The bottom-right Cancel action must still be reachable.
        await page.waitForTimeout(900);
        assert.ok(distance(menu,await sample('menu-fullscreen'))<0.035, 'Cancel returned to the main menu');
        await tap(320,290);
        await page.waitForTimeout(900);
        await check('setup-reopened');
        await page.locator('#fullscreen-game').click();
        await page.waitForFunction(() => !document.fullscreenElement);
        await check('setup-exit-fullscreen');
        await page.setViewportSize({width:1280,height:940});
        await page.waitForTimeout(800);
        await check('setup-desktop');
        assert.deepEqual(errors,[]);
        console.log('REAL_FULLSCREEN_OK: portrait, rotation, fullscreen, Cancel, exit and desktop fit');
    } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
