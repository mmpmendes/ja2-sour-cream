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
                const check = async (label) => {
                    await page.waitForTimeout(300);
                    const f = await page.evaluate(() => {
                        const c = document.querySelector('#canvas');
                        const r = c.getBoundingClientRect();
                        const t = document.querySelector('.game-toolbar').getBoundingClientRect();
                        const v = window.visualViewport;
                        const fits = r.left >= -1 && r.top >= -1 && r.right <= innerWidth+1 && r.bottom <= innerHeight+1 &&
                            (!v || (r.bottom <= v.offsetTop + v.height + 1 && r.right <= v.offsetLeft + v.width + 1));
                        const points = [0.25,0.75].map(x => ({x:r.left+r.width*x, y:r.top+r.height*0.983}));
                        return {rect:{x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom}, viewport:{width:innerWidth,height:innerHeight},
                            toolbar:t.height, toolbarBottom:t.bottom, toolbarTop:t.top, fits, points,
                            hits:points.map(p=>document.elementFromPoint(p.x,p.y)?.id)};
                    });
                    assert.ok(f.fits, label+' clipped: '+JSON.stringify(f));
                    assert.ok(f.toolbarTop >= -1 && f.toolbarBottom <= f.rect.y + 1, label+' toolbar hidden or overlapping the game: '+JSON.stringify(f));
                    assert.ok(Math.abs(f.rect.width/f.rect.height-4/3)<0.02, label+' aspect ratio');
                    assert.deepEqual(f.hits,['canvas','canvas'],label+' bottom edge is not interactive');
                    // A viewport screenshot (not a locator screenshot, which can auto-scroll)
                    // proves the bottom markers are actually visible in the composited page.
                    const png = await page.screenshot({scale:'css'});
                    const pixels = await page.evaluate(async ({data, points}) => {
                        const i = new Image(); i.src='data:image/png;base64,'+data; await i.decode();
                        const c = document.createElement('canvas'); c.width=i.width; c.height=i.height;
                        const g=c.getContext('2d');g.drawImage(i,0,0);
                        return points.map(p=>Array.from(g.getImageData(Math.floor(p.x),Math.floor(p.y),1,1).data));
                    }, {data:png.toString('base64'), points:f.points});
                    assert.deepEqual(pixels,[[0,255,0,255],[255,0,255,255]],label+' bottom markers were cropped');
                    console.log('GAME_STAGE_FIT_OK', kind, locale, touch, label, f.rect);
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
                // Text scaling can wrap the toolbar even at unchanged width.
                await page.setViewportSize({width:640,height:320});
                await page.evaluate(()=>document.documentElement.style.fontSize='20px');
                await check('640x320 enlarged text');
                if (kind === 'chromium' && await page.evaluate(()=>document.fullscreenEnabled)) {
                    await page.locator('#fullscreen-game').click();
                    await page.waitForFunction(()=>document.fullscreenElement?.id==='game-stage');
                    await page.setViewportSize({width:740,height:280});
                    await check('740x280 fullscreen resize enlarged text');
                    await page.locator('#fullscreen-game').click();
                    await page.waitForFunction(()=>!document.fullscreenElement);
                    await check('740x280 fullscreen exit enlarged text');
                }
                await context.close();
            }
        }
        console.log('GAME_STAGE_VIEWPORT_OK');
    } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
