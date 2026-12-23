const assert = require('node:assert/strict');
const playwright = require('playwright');
const path = require('node:path');

(async () => {
    const url = new URL(process.argv[2] || 'http://127.0.0.1:8765/');
    assert.equal(url.hostname, '127.0.0.1');
    const kind = process.argv[3] || 'chromium';
    const locale = process.argv[4] || 'en-US';
    assert.ok(['en-US','pt-PT'].includes(locale));
    assert.ok(['chromium','firefox','webkit'].includes(kind));
    const browser = await playwright[kind].launch(kind === 'chromium' ? {executablePath: process.env.CHROMIUM_EXECUTABLE || undefined} : {});
    try {
        for (const [width, height, touch] of [[1440,900,false],[1024,768,false],[390,844,true],[915,412,true]]) {
            const page = await browser.newPage({locale, viewport:{width,height}, hasTouch:touch, isMobile:touch && kind !== 'firefox'});
            const errors = [];
            page.on('pageerror', e => errors.push(e.message));
            await page.goto(url.href);
            await page.waitForFunction(() => !document.querySelector('#game-directory').disabled);
            assert.equal(await page.locator('#canvas').isHidden(), true);
            assert.equal(await page.evaluate(()=>document.documentElement.lang),locale==='pt-PT'?'pt-PT':'en');
            assert.equal(await page.locator('#play').textContent(),locale==='pt-PT'?'Jogar':'Play');
            assert.equal(await page.locator('.identity h1').textContent(),'JAGGED ALLIANCE 2');
            assert.equal(await page.locator('.codename').textContent(),locale==='pt-PT'?'NOME DE CÓDIGO: SOUR CREAM':'CODENAME: SOUR CREAM');
            assert.match(await page.title(), /^Jagged Alliance 2 \|/);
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
            assert.ok(await page.locator('#save-summary').textContent().then(t=>t.includes(locale==='pt-PT'?'1 gravação de campanha':'1 campaign file')));

            if (process.env.JA2_UI_CAPTURE_DIR) {
                await page.screenshot({path:path.join(process.env.JA2_UI_CAPTURE_DIR, kind+'-'+width+'-launcher.png'), fullPage:true});
            }

            // Durable visual affordances: enabled controls are raised, inactive
            // controls are unmistakably recessed, and interaction does not shift layout.
            const play = page.locator('#play');
            const exportSave = page.locator('#save-export');
            const visual = el => el.evaluate(e => { const s = getComputedStyle(e); return {background:s.backgroundImage, color:s.backgroundColor, shadow:s.boxShadow, height:e.getBoundingClientRect().height, outline:s.outlineStyle}; });
            const inactive = await visual(play);
            const normal = await visual(exportSave);
            assert.equal(inactive.background,'none');
            assert.ok(normal.background.startsWith('linear-gradient'));
            assert.ok(normal.background.includes('repeating-linear-gradient'));
            assert.equal(await exportSave.evaluate(e=>getComputedStyle(e).borderTopWidth),'3px');
            assert.ok(await page.locator('.localized-file-button').first().evaluate(e=>e.getBoundingClientRect().height >=44));
            assert.ok(normal.height >= 44);
            if (!touch) {
                await page.locator('#save-export-name').focus();
                await page.keyboard.press('Tab');
                assert.equal(await page.evaluate(()=>document.activeElement.id),'save-export');
                assert.equal((await visual(exportSave)).outline,'solid');
                await exportSave.hover();
                const hovered = await visual(exportSave);
                assert.notEqual(hovered.background,normal.background);
                const rect = await exportSave.boundingBox();
                await page.mouse.move(rect.x + rect.width/2, rect.y + rect.height/2);
                await page.mouse.down();
                const pressed = await visual(exportSave);
                assert.notEqual(pressed.shadow,hovered.shadow);
                assert.equal(pressed.height,normal.height);
                await page.mouse.move(1,1);
                await page.mouse.up();
            }

            // Exercise the stage layout without needing proprietary game data.
            await page.evaluate(() => {
                const canvas = document.querySelector('#canvas');
                canvas.width=640; canvas.height=480; canvas.hidden=false;
                document.body.classList.add('game-active');
                document.querySelector('#reload').hidden=false;
                document.querySelector('#fullscreen-game').hidden=false;
                document.querySelector('#game-save-indicator').hidden=false;
                canvas.focus({preventScroll:true});
                // Match frameActiveGame() after the launcher-to-stage transition.
                canvas.scrollIntoView({block:'center',inline:'nearest'});
            });
            const rect = await page.locator('#canvas').boundingBox();
            assert.ok(Math.abs(rect.width / rect.height - 4/3) < 0.02, JSON.stringify(rect));
            assert.ok(rect.y >= 0 && rect.y + rect.height <= height + 1, JSON.stringify(rect));
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
            // Exercise the real launcher fullscreen handler in Chromium:
            // leaving fullscreen must restore focus and frame the canvas,
            // not keep the scroll offset of a now-hidden viewport.
            if (kind === 'chromium' && touch && width > height) {
                await page.locator('#fullscreen-game').click();
                await page.waitForFunction(() => document.fullscreenElement?.id === 'game-stage');
                await page.locator('#fullscreen-game').click();
                await page.waitForFunction(() => {
                    const c = document.querySelector('#canvas');
                    const r = c.getBoundingClientRect();
                    return !document.fullscreenElement && document.activeElement === c &&
                        r.top >= -1 && r.bottom <= innerHeight + 1;
                });
            }
            assert.deepEqual(errors, []);
            if (process.env.JA2_UI_CAPTURE_DIR) {
                await page.screenshot({path:path.join(process.env.JA2_UI_CAPTURE_DIR, kind+'-'+width+'-stage.png')});
            }
            await page.close();
            console.log('COMMAND_CENTER_LAYOUT_OK', kind, locale, width, height, rect.width, rect.height);
        }
    } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
