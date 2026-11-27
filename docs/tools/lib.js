const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('/tmp/claude-501/pw/node_modules/playwright-core');
const DIST = process.env.DIST;
const SHOTS = process.env.SHOTS || path.join(__dirname, 'shots');
const EXE = process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const types = { '.html': 'text/html', '.js': 'application/javascript', '.wasm': 'application/wasm' };
exports.start = async (opts = {}) => {
  const url = 'http://arcade.test/';
  const browser = await chromium.launch({ executablePath: EXE, args: (process.env.GLARGS||'--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist').split(' ') });
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 720 }, hasTouch: !!opts.touch, isMobile: !!opts.touch, deviceScaleFactor: opts.dpr || 1 });
  await ctx.route('**/*', route => {
    let p = new URL(route.request().url()).pathname; if (p.endsWith('/')) p += 'index.html';
    const f = path.join(DIST, p);
    if (!fs.existsSync(f)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: types[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
  });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', m => { logs.push(m.text()); if (m.type() === 'error') console.log('[console.error]', m.text()); });
  page.on('pageerror', e => console.log('[pageerror]', e.message));
  await page.goto(url); await page.waitForTimeout(opts.boot || 1500);
  return {
    page, url, logs,
    shot: async n => { const f = path.join(SHOTS, n + '.png'); await page.screenshot({ path: f }); return f; },
    ls: () => page.evaluate(() => Object.fromEntries(Object.entries(localStorage))),
    wait: ms => page.waitForTimeout(ms),
    close: async () => { await browser.close(); },
  };
};
