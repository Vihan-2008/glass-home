// Goes through the home screen with a remote and the phone page with taps, against the pretend monitor.
// Needs playwright-core and Chrome; .github/workflows/tests.yml shows how.
const { chromium } = require('playwright-core');
const { spawn } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const PICTURES = path.join(ROOT, 'walk-pictures');
const URL_ = 'http://127.0.0.1:4403/';
let bad = 0;
const check =
  (tag) =>
  (name, good, seen = '') => {
    console.log(good ? 'ok  ' : 'BAD ', `[${tag}]`, name, good ? '' : seen);
    if (!good) bad++;
  };
// Chrome as installed, or the one named in CHROME.
const browser = () => chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });
async function serve() {
  const server = spawn(process.execPath, ['bridge/server.js', '--demo', '--port', '4403'], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 240; i++) {
    if (
      await fetch(URL_).then(
        (r) => r.ok,
        () => false,
      )
    )
      return server;
    if (server.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  server.kill();
  throw new Error('the app did not start');
}

const B = URL_.slice(0, -1);

async function walk(b, tag) {
  const ok = check(tag),
    says = (good, name, seen) => ok(name, good, seen);
  const tvc = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const t = await tvc.newPage();
  const pc = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await pc.newPage();
  const errs = [];
  for (const [n, x] of [
    ['tv', t],
    ['phone', p],
  ]) {
    x.on('pageerror', (e) => errs.push(n + ' ' + e.message));
    x.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('/favicon.ico') && errs.push(n + ' ' + m.text().slice(0, 160)));
    x.on('response', (r) => r.status() >= 400 && errs.push(n + ' ' + r.status() + ' ' + r.url()));
  }
  const S = (x, n) => x.screenshot({ path: path.join(PICTURES, `${n}.png`) });
  const W = (ms) => t.waitForTimeout(ms);
  const K = async (k, n = 1) => {
    for (let i = 0; i < n; i++) {
      await t.keyboard.press(k);
      await W(130);
    }
  };
  const cls = () => t.evaluate(() => document.documentElement.className);
  const vis = (x, s) => x.locator(s).evaluate((e) => e.classList.contains('on'));
  await t.goto(B + '/launcher/index.html?screen=ws://127.0.0.1:8001/screen&bridge=ws://127.0.0.1:4403/ws');
  await W(1500);
  const hour = new Date().getHours(),
    want = 's-' + (hour < 5 ? 'night' : hour < 9 ? 'dawn' : hour < 17 ? 'day' : hour < 20 ? 'dusk' : 'night');
  says((await cls()) === want, 'the sky fits the time', await cls());
  await S(t, 'tv');
  const imgs = await t.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((r) => /wallpapers/.test(r.name))
      .map((r) => r.name.split('/').pop()),
  );
  says(imgs.length === 2, 'only the current scene is loaded', imgs.join());
  await p.goto(B + '/');
  await p.waitForTimeout(1500);
  await S(p, 'ph');
  says((await p.locator('#tvLabel').innerText()).includes('Glass Demo'), 'phone connected');
  says((await p.evaluate(() => document.documentElement.className)) === want, 'phone has the same sky');
  // scenes
  await K('ArrowUp');
  await K('Enter');
  await W(500);
  await S(t, 'set');
  for (const s of ['dawn', 'day', 'dusk', 'night']) {
    await K('Enter');
    await W(3300);
    says((await cls()) === 's-' + s, 'scene ' + s, await cls());
    says(await t.locator('#wall').evaluate((e, s) => e.classList.contains(s), s), '  picture ' + s);
    await p.waitForTimeout(150);
    says((await p.evaluate(() => document.documentElement.className)) === 's-' + s, '  phone follows');
    await S(p, 'ph_' + s);
    await K('Escape');
    await K('ArrowDown');
    await W(700);
    await S(t, 'tv_' + s);
    await K('ArrowUp');
    await K('Enter');
    await W(300);
  }
  await K('Enter');
  await W(3000);
  says((await cls()) === want, 'back to following the day');
  // clock
  const c0 = await t.locator('#clock').innerText();
  await K('ArrowDown');
  await K('Enter');
  const c1 = await t.locator('#clock').innerText();
  says(c0 !== c1 || (new Date().getHours() < 13 && new Date().getHours() > 9), 'clock style changes', c0 + ' ' + c1);
  console.log('    ', c0, '->', c1);
  await K('Enter');
  // link
  await K('ArrowDown');
  await K('Enter');
  await W(700);
  says(await vis(t, '#link'), 'code for the phone shows');
  const url = await t.locator('#linkUrl').innerText();
  says(/^http:\/\/[\d.a-z]+:4403$/.test(url), 'address is this PC');
  const qr = await t.locator('#linkCode').evaluate((c) => c.width);
  says(qr > 200, 'code is drawn', qr);
  await t.locator('#linkCode').screenshot({ path: path.join(PICTURES, 'qr.png') });
  await S(t, 'link');
  await K('Escape');
  says(await vis(t, '#settings'), 'Back returns to Settings');
  // screensaver value etc
  await K('Escape');
  await K('ArrowDown');
  await W(400);
  // open
  await K('ArrowRight', 2);
  await t.keyboard.press('Enter');
  await W(180);
  await S(t, 'open0');
  await W(900);
  await S(t, 'open1');
  says(await vis(t, '#opening'), 'app opens full screen');
  await W(2000);
  says(!(await vis(t, '#opening')), 'and gets out of the way');
  await K('Enter');
  await W(300);
  await K('Escape');
  await W(400);
  says(!(await vis(t, '#opening')), 'Back cancels it');
  // hold OK
  await t.keyboard.down('Enter');
  await W(800);
  await t.keyboard.up('Enter');
  await W(400);
  says(await vis(t, '#menu'), 'holding OK opens the menu');
  await S(t, 'menu');
  await K('ArrowDown');
  await K('Enter');
  await W(700);
  const first = () => t.evaluate(() => JSON.parse(localStorage['glass.prefs.v1']).order[0]);
  says((await first()) === 'demo.youtube', 'moved to the front', await first());
  await p.waitForTimeout(400);
  const names = () => p.locator('.apps-inline .app .label').allTextContents();
  says((await names())[0] === 'YouTube', 'phone shows the same order', (await names()).join());
  // hide
  await t.keyboard.down('Enter');
  await W(800);
  await t.keyboard.up('Enter');
  await W(300);
  await K('ArrowDown', 2);
  await K('Enter');
  await W(500);
  says(!(await t.locator('#grid').innerText()).includes('YouTube'), 'app hidden');
  await S(t, 'hid');
  await p.waitForTimeout(300);
  says((await names()).slice(-1)[0] === 'YouTube', 'hidden app goes last on the phone', (await names()).join());
  // move
  await t.keyboard.down('Enter');
  await W(800);
  await t.keyboard.up('Enter');
  await W(300);
  await K('Enter');
  await K('ArrowRight');
  await K('Enter');
  await W(500);
  says((await first()) === 'demo.prime', 'arranged by hand', await first());
  // reset
  await K('ArrowUp');
  await K('Enter');
  await K('ArrowDown', 6);
  await W(200);
  await K('Enter');
  await W(150);
  await S(t, 'reset');
  await K('Enter');
  await W(500);
  says((await t.evaluate(() => JSON.parse(localStorage['glass.prefs.v1']).order.length)) === 0, 'layout reset after two presses');
  says((await t.locator('#toast').innerText()) === 'Home layout reset', 'and says so');
  await K('Escape', 1);
  await K('ArrowDown');
  // sleep
  await p.tap('#sleepBtn');
  await p.waitForTimeout(600);
  await S(p, 'slsheet');
  await p.tap('[data-sleep="30"]');
  await p.waitForTimeout(700);
  says((await p.locator('#sleepLeft').innerText()) === '30 min', 'sleep timer set');
  console.log('     ', await p.locator('#toast').innerText());
  await S(p, 'sleepset');
  await W(200);
  says(/^Turns off at/.test(await t.locator('#sleepNote').innerText()), 'the screen says when it turns off');
  await S(t, 'sleep');
  await p.reload();
  await p.waitForTimeout(1200);
  says((await p.locator('#sleepLeft').innerText()) === '30 min', 'timer still there after reopening the phone page');
  await p.tap('#sleepBtn');
  await p.waitForTimeout(500);
  await p.tap('#sleepOff');
  await p.waitForTimeout(500);
  says((await p.locator('#sleepLeft').innerText()) === '' && (await t.locator('#sleepNote').innerText()) === '', 'timer called off');
  // phone drives
  await t.bringToFront();
  await p.tap('.apps-inline .app >> nth=1');
  await W(1200);
  says((await t.locator('#toast').innerText()) !== '', 'phone opens an app');
  console.log('     ', await t.locator('#toast').innerText());
  await S(t, 'phopen');
  await W(2500);
  const box = await p.locator('#pad').boundingBox();
  await p.touchscreen.tap(box.x + box.width * 0.9, box.y + box.height / 2);
  await W(500);
  says(
    (await t.locator('.tile.focused .tile-label').innerText()) === 'Prime Video',
    'phone pad moves the screen',
    await t
      .locator('.tile.focused .tile-label')
      .innerText()
      .catch(() => 'none'),
  );
  // empty
  says(errs.length === 0, 'no errors', errs.join(' | '));
  for (const [w, h, n] of [
    [1024, 768, 'ipad'],
    [844, 390, 'land'],
    [375, 667, 'se'],
  ]) {
    const q = await b.newPage({ viewport: { width: w, height: h } });
    await q.goto(B + '/');
    await q.waitForTimeout(1200);
    await S(q, n);
    says(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits ' + n);
    await q.close();
  }
}

const WALKS = [['home']];
(async () => {
  mkdirSync(PICTURES, { recursive: true });
  const server = await serve();
  const b = await browser();
  try {
    await Promise.all(WALKS.map((w) => walk(b, ...w).catch((e) => check(w.at(-1))('went all the way through', false, e.message.slice(0, 700)))));
  } finally {
    await b.close();
    server.kill();
  }
  console.log(bad ? `${bad} went wrong` : 'all ok');
  process.exit(bad ? 1 : 0);
})();
