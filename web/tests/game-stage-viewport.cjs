// No original assets required: a labelled edge-pattern framebuffer exposes crop,
// viewport/toolbar overflow and hit-testing regressions without a golden image.
const assert = require('node:assert/strict');
const playwright = require('playwright');

(async () => {
    const base = new URL(process.argv[2]);
    assert.equal(base.hostname, '127.0.0.1');
    const kind = process.argv[3] || 'chromium';
    const browser = await playwright[kind].launch(kind === 'chromium' ? {executablePath: process.env.CHROMIUM_EXECUTABLE || undefined} : {});
    try {
        for (const locale of ['en-US','pt-PT']) {
            for (const touch of [false,true]) {
                const context = await browser.newContext({locale, viewport: {width: 390, height: 844},
                    deviceScaleFactor: touch ? 2 : 1, hasTouch: touch, isMobile: touch && kind !== 'firefox'});
                const page = await context.newPage();
                await page.goto(base.href);
                await page.waitForFunction(() => !document.querySelector('#game-directory').disabled);
                await page.evaluate(() => {
                    const c = document.querySelector('#canvas');
                    c.width = 640; c.height = 480; c.hidden = false;
                    document.body.classList.add('game-active');
                    for (const id of ['reload','fullscreen-game','game-save-indicator']) document.getElementById(id).hidden=false;
                    const g = c.getContext('2d');
                    g.fillStyle = '#224466'; g.fillRect(0,0,640,480);
                    g.fillStyle = '#00ff00'; g.fillRect(0,464,320,16);
                    g.fillStyle = '#ff00ff'; g.fillRect(320,464,320,16);
                    c.focus({preventScroll:true});
                    document.querySelector('#game-stage').scrollIntoView({block:'nearest', inline:'nearest'});
                });
                const sizes = touch ? [[390,844],[915,412],[844,320],[740,280],[360,280],[390,640],[390,500]] :
                    [[1440,900],[1366,600],[1024,450],[640,320],[390,280],[1024,768]];
                const check = async (label, capture = () => page.screenshot({scale:'css'})) => {
                    await page.waitForTimeout(300);
                    const f = await page.evaluate(() => {
                        const c = document.querySelector('#canvas');
                        const r = c.getBoundingClientRect();
                        const t = document.querySelector('.game-toolbar').getBoundingClientRect();
                        const stage = document.querySelector('#game-stage').getBoundingClientRect();
                        const v = window.visualViewport;
                        const fits = r.left >= -1 && r.top >= -1 && r.right <= innerWidth+1 && r.bottom <= innerHeight+1 &&
                            (!v || (r.bottom <= v.offsetTop + v.height + 1 && r.right <= v.offsetLeft + v.width + 1));
                        const points = [0.25,0.75].map(x => ({x:r.left+r.width*x, y:r.top+r.height*0.983}));
                        return {rect:{x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom}, viewport:{width:innerWidth,height:innerHeight},
                            rail:{top:t.top,bottom:t.bottom,right:t.right,stageTop:stage.top,stageBottom:stage.bottom,stageRight:stage.right}, fits, points,
                            hits:points.map(p=>document.elementFromPoint(p.x,p.y)?.id)};
                    });
                    assert.ok(f.fits, label+' clipped: '+JSON.stringify(f));
                    assert.ok(f.rail.top >= f.rail.stageTop-1 && f.rail.bottom <= f.rail.stageBottom+1 && f.rail.right <= f.rail.stageRight+1, label+' rail exceeds stage: '+JSON.stringify(f));
                    assert.ok(Math.abs(f.rect.width/f.rect.height-4/3)<0.02, label+' aspect ratio');
                    assert.deepEqual(f.hits,['canvas','canvas'],label+' bottom edge is not interactive');
                    // A viewport screenshot (not a locator screenshot, which can auto-scroll)
                    // proves the bottom markers are actually visible in the composited page.
                    const png = await capture();
                    const pixels = await page.evaluate(async ({data, points}) => {
                        const i = new Image(); i.src='data:image/png;base64,'+data; await i.decode();
                        const c = document.createElement('canvas'); c.width=i.width; c.height=i.height;
                        const g=c.getContext('2d');g.drawImage(i,0,0);
                        return points.map(p=>Array.from(g.getImageData(Math.floor(p.x),Math.floor(p.y),1,1).data));
                    }, {data:png.toString('base64'), points:f.points});
                    assert.deepEqual(pixels,[[0,255,0,255],[255,0,255,255]],label+' bottom markers were cropped');
                    console.log('GAME_STAGE_FIT_OK', kind, locale, touch, label, f.rect);
                    return f.rect;
                };
                const railToggle = page.locator('#game-toolbar-toggle');
                const railActions = page.locator('#game-toolbar-actions');
                const collapseAndRestore = async(label) => {
                    const before = await check(label+' expanded');
                    assert.equal(await railToggle.getAttribute('aria-expanded'), 'true');
                    await railToggle.click();
                    await page.waitForFunction(()=>document.querySelector('#game-toolbar-actions').inert && getComputedStyle(document.querySelector('#game-toolbar-actions')).visibility==='hidden');
                    assert.equal(await railToggle.getAttribute('aria-expanded'), 'false');
                    assert.equal(await railToggle.getAttribute('title'), locale==='pt-PT'?'Mostrar comandos do jogo':'Show game controls');
                    assert.equal(await page.evaluate(()=>localStorage.getItem('sour-cream-game-rail-collapsed-v1')), '1');
                    // A hidden save warning remains announced by the toggle.
                    await page.evaluate(async () => {
                        const {setText} = await import('./i18n.mjs');
                        setText(document.querySelector('#save-status'), 'Browser save storage is unavailable or in use in another tab. This session is temporary.');
                    });
                    await page.waitForFunction(()=>document.querySelector('.game-toolbar').dataset.saveState==='warning');
                    assert.ok((await railToggle.getAttribute('aria-label')).includes(locale==='pt-PT'?'Gravações: verifica o registo':'Saves: check log'));
                    const after = await check(label+' collapsed');
                    assert.deepEqual(after,before,label+' collapsing must not resize or move the game');
                    await railToggle.click();
                    await page.waitForFunction(()=>!document.querySelector('#game-toolbar-actions').inert && getComputedStyle(document.querySelector('#game-toolbar-actions')).visibility==='visible');
                    assert.equal(await railToggle.getAttribute('aria-expanded'), 'true');
                    assert.equal(await railActions.locator('button:visible').count(),3);
                    assert.equal(await page.evaluate(()=>localStorage.getItem('sour-cream-game-rail-collapsed-v1')), '0');
                    await page.locator('#canvas').focus({preventScroll:true});
                    await check(label+' restored');
                    console.log('GAME_RAIL_OK',kind,locale,touch,label);
                };
                for (const [width,height] of sizes) {
                    await page.setViewportSize({width,height});
                    await check(width+'x'+height+' windowed');
                    // Firefox/WebKit headless fullscreen can report a different screen size than
                    // Playwright's screenshot viewport. Exercise real fullscreen in Chromium.
                    if (kind === 'chromium' && await page.evaluate(()=>document.fullscreenEnabled)) {
                        await page.locator('#fullscreen-game').click();
                        await page.waitForFunction(()=>document.fullscreenElement?.id==='game-stage');
                        await check(width+'x'+height+' fullscreen');
                        await page.locator('#fullscreen-game').click();
                        await page.waitForFunction(()=>!document.fullscreenElement);
                        await check(width+'x'+height+' exit');
                    }
                }
                // Collapse with the game filling the available height; the rail
                // must never change the canvas rectangle or hide the bottom.
                await page.setViewportSize({width:740,height:280});
                await collapseAndRestore('740x280 windowed rail');
                await page.emulateMedia({reducedMotion:'reduce'});
                assert.equal(await railActions.evaluate(e=>getComputedStyle(e).transitionDuration),'0s');
                await collapseAndRestore('740x280 reduced-motion rail');
                await page.emulateMedia({reducedMotion:null});
                if (kind==='chromium' && await page.evaluate(()=>document.fullscreenEnabled)) {
                    await page.locator('#fullscreen-game').click();
                    await page.waitForFunction(()=>document.fullscreenElement?.id==='game-stage');
                    await collapseAndRestore('740x280 fullscreen rail');
                    await page.locator('#fullscreen-game').click();
                    await page.waitForFunction(()=>!document.fullscreenElement);
                }
                // The rail has icons and accessible labels, not text-dependent sizing.
                await page.setViewportSize({width:640,height:320});
                await page.evaluate(()=>document.documentElement.style.fontSize='20px');
                await check('640x320 enlarged text');
                if (kind === 'chromium' && await page.evaluate(()=>document.fullscreenEnabled)) {
                    await page.locator('#fullscreen-game').click();
                    await page.waitForFunction(()=>document.fullscreenElement?.id==='game-stage');
                    // Headless shell forbids resizing a native fullscreen window.
                    // Emulate the screen metrics instead, the same browser-level
                    // resize event a rotation produces, and capture the actual
                    // resized viewport (Playwright's stored size is still 640x320).
                    const cdp = await context.newCDPSession(page);
                    const width=740, height=280, deviceScaleFactor=touch?2:1;
                    try {
                        await cdp.send('Emulation.setDeviceMetricsOverride', {
                            width,height,screenWidth:width,screenHeight:height,deviceScaleFactor,mobile:touch
                        });
                        await page.waitForFunction(({width,height})=>innerWidth===width && innerHeight===height &&
                            document.fullscreenElement?.id==='game-stage',{width,height});
                        await check('740x280 fullscreen resize enlarged text', async()=>{
                            const {data} = await cdp.send('Page.captureScreenshot', {format:'png',captureBeyondViewport:true,
                                clip:{x:0,y:0,width,height,scale:1/deviceScaleFactor}});
                            const png=Buffer.from(data,'base64');
                            assert.equal(png.readUInt32BE(16),width);
                            assert.equal(png.readUInt32BE(20),height);
                            return png;
                        });
                        await page.locator('#fullscreen-game').click();
                        await page.waitForFunction(()=>!document.fullscreenElement);
                        // Re-synchronize Playwright's own viewport bookkeeping
                        // once the native shell is no longer fullscreen.
                        await page.setViewportSize({width,height});
                        await check('740x280 fullscreen exit enlarged text');
                    } finally { await cdp.detach(); }
                }
                await context.close();
            }
        }
        console.log('GAME_STAGE_VIEWPORT_OK');
    } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
