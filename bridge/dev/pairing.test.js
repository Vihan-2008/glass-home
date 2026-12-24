'use strict';
// Who gets in and who doesn't: the codes and keys by themselves, then a real bridge in front of the pretend monitor.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');
const { createAuth, CODE_MS } = require('../auth');

const wrongOf = (code) => (code === '000000' ? '000001' : '000000');
const until = async (what, ms = 4000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (await what()) return true;
  return false;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Codes and keys ----------

function made(kept = {}) {
  const at = { now: 1e12 };
  const file = { data: kept };
  const auth = createAuth({ load: () => file.data, save: (d) => { file.data = JSON.parse(JSON.stringify(d)); }, now: () => at.now });
  return { auth, at, file };
}

test('a code works once, and gives the role it was made for', () => {
  const { auth } = made();
  const { code } = auth.makeCode('assistant');
  const got = auth.exchange(code, 'Laptop', 'a');
  assert.equal(got.device.role, 'assistant');
  assert.equal(auth.check(got.token).name, 'Laptop');
  assert.equal(auth.exchange(code, 'Again', 'b'), null);
});

test('a code can be used for less than it was made for, never for more', () => {
  const { auth } = made();
  const role = (code, wanted) => auth.exchange(auth.makeCode(code).code, '', 'a', wanted).device.role;
  assert.equal(role('phone', 'assistant'), 'assistant');
  for (const wanted of ['screen', 'phone', 'admin', '__proto__', {}, null]) {
    assert.equal(role('assistant', wanted), 'assistant');
    assert.equal(role('phone', wanted), 'phone');
  }
  for (const wanted of ['phone', 'assistant']) assert.equal(role('screen', wanted), 'screen');
});

test('a code runs out, and a newer one replaces it', () => {
  const { auth, at } = made();
  const old = auth.makeCode('phone').code;
  at.now += CODE_MS;
  assert.equal(auth.exchange(old, '', 'a'), null);
  let first = auth.makeCode('phone').code;
  let second = auth.makeCode('phone').code;
  while (second === first) { first = second; second = auth.makeCode('phone').code; }
  assert.equal(auth.exchange(first, '', 'a'), null);
  assert.ok(auth.exchange(second, '', 'a'));
});

test('three wrong tries from one address shut out that address, not the code', () => {
  const { auth } = made();
  const { code } = auth.makeCode('phone');
  for (let i = 0; i < 20; i++) auth.exchange(wrongOf(code), '', 'guesser');
  assert.equal(auth.exchange(code, '', 'guesser'), null);
  assert.ok(auth.exchange(code, '', 'somebody else'));
});

test('ten wrong tries end the code; the next code works at once', () => {
  const { auth } = made();
  let gone = 0;
  const { code } = auth.makeCode('phone', { onCodeGone: () => { gone += 1; } });
  for (let i = 0; i < 10; i++) auth.exchange(wrongOf(code), '', `guesser ${i}`);
  assert.equal(auth.exchange(code, '', 'owner'), null);
  assert.equal(gone, 1);
  assert.ok(auth.exchange(auth.makeCode('phone').code, '', 'guesser 1'));
});

test('a code ends when whoever shows it stops, and only then', () => {
  const { auth } = made();
  const owner = {};
  const { code } = auth.makeCode('phone', owner);
  auth.dropCode({});
  auth.dropCode(owner);
  assert.equal(auth.exchange(code, '', 'a'), null);
});

test('a damaged or empty list of devices lets nobody in', () => {
  for (const kept of [{}, null, [], 'x', { devices: 'all' }, { devices: [null, {}, { id: '1', role: 'admin', key: 'x' }] }]) {
    const { auth } = made(kept);
    assert.deepEqual(auth.list(), []);
    for (const token of ['', undefined, null, 'x'.repeat(43), {}]) assert.equal(auth.check(token), null);
  }
});

test('keys are not kept, names are cleaned, and a removed key stays removed', () => {
  const { auth, file } = made();
  const got = auth.add('phone', `<b>\u0007${'x'.repeat(90)}`);
  assert.ok(got.device.name.length <= 40 && !got.device.name.includes('\u0007'));
  assert.ok(!JSON.stringify(file.data).includes(got.token));
  assert.equal(auth.list()[0].key, undefined);
  assert.deepEqual(['iPhone', 'iPhone', 'iPhone'].map((n) => auth.add('phone', n).device.name), ['iPhone', 'iPhone 2', 'iPhone 3']);
  auth.remove(got.device.id);
  assert.equal(auth.check(got.token), null);
  assert.equal(made(file.data).auth.check(got.token), null);
});

// ---------- A real bridge ----------

const PORT = 4411;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'glass-test-'));
const BRIDGE = path.join(__dirname, '..', 'server.js');
let bridge;
let fake;
const pressed = [];

async function startBridge() {
  bridge = spawn(process.execPath, [BRIDGE, '--port', PORT, '--tv', '127.0.0.1', '--tv-port', '8001'], {
    env: { ...process.env, GLASS_DATA: DATA, GLASS_LISTEN: '127.0.0.1', GLASS_HOSTS: 'glass.test' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  assert.ok(await until(() => fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.ok, () => false), 15000), 'the bridge starts');
  await wait(200); // its key is written right after it listens
}
const stopBridge = () => new Promise((r) => { bridge.once('exit', r); bridge.kill(); });

const cli = (...args) => execFileSync(process.execPath, [path.join(__dirname, '..', 'devices.js'), ...args, '--port', PORT],
  { env: { ...process.env, GLASS_DATA: DATA }, encoding: 'utf8' }).trim();

/** Any request, from any of this computer's own addresses. */
function call(pathname, { method = 'POST', body, headers = {}, from = '127.0.0.1', raw } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: pathname, method, localAddress: from, headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, text, json: () => JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(method === 'GET' ? undefined : raw || JSON.stringify(body || {}));
  });
}
const as = (token) => ({ Authorization: `Bearer ${token}` });

function socket(token, { from, headers } = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { localAddress: from, headers });
  ws.got = [];
  ws.code = 0;
  ws.on('message', (m) => ws.got.push(JSON.parse(m)));
  ws.on('close', (code) => { ws.code = code; });
  ws.on('error', (err) => { ws.failed = err.message; });
  ws.on('open', () => { if (token !== undefined) ws.say({ type: 'auth', token }); });
  ws.say = (o) => ws.send(JSON.stringify(o));
  ws.has = (type) => until(() => ws.got.some((m) => m.type === type));
  ws.last = (type) => ws.got.filter((m) => m.type === type).at(-1);
  return ws;
}
const pairOver = async (kind, opts = {}) => (await call('/api/pair', { ...opts, body: { code: cli('pair', ...kind).slice(0, 6), name: 'Test' } })).json().token;

before(async () => {
  fake = await require('./fake-tv').start({ port: 8001, log: () => {} });
  const seen = new WebSocket('ws://127.0.0.1:8001/screen');
  seen.on('message', (m) => { const e = JSON.parse(m); pressed.push(e.key || `open ${e.appId}`); });
  await startBridge();
});
after(async () => {
  if (bridge.exitCode === null) await stopBridge();
  fake.closeAllConnections();
  fake.close();
  fs.rmSync(DATA, { recursive: true, force: true });
  setTimeout(() => process.exit(), 200).unref();
});

test('with nothing paired, everything but the page itself is shut', async () => {
  assert.equal((await call('/', { method: 'GET' })).status, 200);
  for (const [p, method] of [['/api/status', 'GET'], ['/api/command', 'POST'], ['/api/admin', 'POST'], ['/api/anything', 'GET']]) {
    assert.equal((await call(p, { method, body: { command: 'mute' } })).status, 401, p);
    assert.equal((await call(p, { method, headers: as('x'.repeat(43)) })).status, 401, p);
  }
  const ws = socket('x'.repeat(43));
  assert.ok(await until(() => ws.code === 4401));
  assert.deepEqual(ws.got, []);
});

test('a socket that never says who it is hears nothing and does nothing', async () => {
  const phone = socket(await pairOver([]));
  assert.ok(await until(() => phone.got.length && phone.last('status')?.tv.state === 'connected'));
  const silent = socket();
  const pushy = socket();
  await until(() => silent.readyState === 1 && pushy.readyState === 1);
  pressed.length = 0;
  pushy.say({ type: 'key', key: 'KEY_MUTE' });
  phone.say({ type: 'sleep', minutes: 30 }); // goes to everybody who is paired
  assert.ok(await until(() => phone.last('status').sleepIn > 0));
  phone.say({ type: 'sleep', minutes: 0 });
  assert.ok(await until(() => pushy.code === 4401));
  assert.ok(await until(() => silent.code === 4408, 7000));
  assert.deepEqual([silent.got, pushy.got, pressed], [[], [], []]);
  phone.close();
});

test('one address can hold only a few unnamed sockets, and paired phones still get in', async () => {
  const token = await pairOver([]);
  const waiting = Array.from({ length: 4 }, () => socket(undefined, { from: '127.0.0.7' }));
  await until(() => waiting.every((w) => w.readyState === 1));
  const fifth = socket(undefined, { from: '127.0.0.7' });
  assert.ok(await until(() => fifth.code === 4429));
  const phone = socket(token);
  assert.ok(await phone.has('welcome'));
  for (const w of [...waiting, phone]) w.terminate();
});

test('every refused code gets the same answer', async () => {
  const answers = [];
  const attempt = async (code) => { const r = await call('/api/pair', { body: { code } }); answers.push(`${r.status} ${r.text}`); };
  await attempt('123456'); // none was made
  const code = cli('pair').slice(0, 6);
  await attempt(wrongOf(code));
  assert.equal((await call('/api/pair', { body: { code } })).status, 200);
  await attempt(code); // used
  for (const odd of [undefined, null, {}, [], 0]) await attempt(odd);
  assert.equal(new Set(answers).size, 1, answers.join('\n'));
  assert.match(answers[0], /^403/);
});

test('requests another website could cause are refused before a try is counted', async () => {
  const code = cli('pair').slice(0, 6);
  for (let i = 0; i < 12; i++) {
    const body = { code: wrongOf(code) };
    assert.equal((await call('/api/pair', { body, headers: { 'Content-Type': 'text/plain' } })).status, 415);
    assert.equal((await call('/api/pair', { body, headers: { Origin: 'http://elsewhere.example' } })).status, 403);
  }
  assert.equal((await call('/api/pair', { raw: JSON.stringify({ code, name: 'x'.repeat(3000) }) })).status, 413);
  assert.equal((await call('/api/pair', { method: 'GET' })).status, 405);
  assert.equal((await call('/api/pair', { body: { code } })).status, 200);
});

test('other host names and other websites are refused', async () => {
  assert.equal((await call('/', { method: 'GET', headers: { Host: 'evil.example' } })).status, 403);
  assert.equal((await call('/', { method: 'GET', headers: { Host: `glass.test:${PORT}` } })).status, 200);
  const token = await pairOver([]);
  for (const headers of [{ Origin: 'http://elsewhere.example' }, { Host: 'evil.example' }]) {
    const ws = socket(token, { headers });
    assert.ok(await until(() => ws.failed));
  }
});

test('a program gets the fixed commands and nothing else', async () => {
  const token = await pairOver(['--assistant']);
  const ws = socket(token);
  assert.ok(await until(() => ws.code === 4401));
  assert.equal((await call('/api/admin', { headers: as(token), body: { do: 'list' } })).status, 401);
  const run = async (body) => (await call('/api/command', { headers: as(token), body })).json();
  assert.ok(await until(async () => (await call('/api/status', { method: 'GET', headers: as(token) })).json().tv.state === 'connected'));
  pressed.length = 0;
  for (const command of ['key', 'text', 'select', 'repair', 'remove', 'constructor', '__proto__', 'toString', undefined]) {
    assert.equal((await run({ command, key: 'KEY_MENU' })).ok, false, String(command));
  }
  assert.deepEqual(pressed, []);
  assert.deepEqual(await run({ command: 'open', app: 'Netflix' }), { ok: true });
  assert.deepEqual(await run({ command: 'volume_up' }), { ok: true });
  assert.ok(await until(() => pressed.length === 2));
  assert.match(pressed.join(), /^open \d+,KEY_VOLUP$/);
  assert.equal((await run({ command: 'open', app: 'Solitaire' })).ok, false);
  assert.equal((await run({ command: 'on' })).ok, false, 'on never turns a monitor off');
  for (const minutes of [-1, 1.5, 999, '5']) assert.equal((await run({ command: 'sleep', minutes })).ok, false);
});

test('Glass may show codes and report, only from the monitor itself', async () => {
  const token = await pairOver(['--screen']);
  assert.equal((await call('/api/command', { headers: as(token), body: { command: 'mute' } })).status, 403);
  const elsewhere = socket(token, { from: '127.0.0.9' });
  assert.ok(await until(() => elsewhere.code === 4403));
  const page = socket(token, { headers: { Origin: `http://127.0.0.1:${PORT}` } });
  assert.ok(await until(() => page.code === 4403));
  assert.deepEqual([elsewhere.got, page.got], [[], []]);

  const glass = socket(token, { headers: { Origin: 'file://' } });
  assert.ok(await glass.has('welcome'));
  pressed.length = 0;
  for (const m of [{ type: 'key', key: 'KEY_MUTE' }, { type: 'text', text: 'x' }, { type: 'devices' }, { type: 'remove', id: 'x' }, { type: 'select', host: '192.168.1.9' }, { type: 'sleep', minutes: 5 }]) glass.say(m);
  glass.say({ type: 'link', role: 'assistant' });
  assert.ok(await glass.has('link'));
  const got = (await call('/api/pair', { body: { code: glass.last('link').code, name: 'Phone', role: 'screen' } })).json();
  assert.equal(got.role, 'phone', 'the role comes from the code');
  assert.ok(await glass.has('paired'));
  assert.ok(!glass.got.some((m) => m.type === 'devices'));
  assert.deepEqual(pressed, []);

  glass.say({ type: 'link' });
  await until(() => glass.got.filter((m) => m.type === 'link').length === 2);
  const { code } = glass.last('link');
  glass.close();
  await until(() => glass.code);
  await wait(100);
  assert.equal((await call('/api/pair', { body: { code } })).status, 403, 'the code ends with the screen that shows it');
});

test('a phone that says it is the monitor is not believed', async () => {
  const phone = socket(await pairOver([]));
  await phone.has('welcome');
  phone.say({ type: 'screen', visible: true, scene: 'dusk' });
  phone.say({ type: 'launch', key: 'jiohotstar' }); // only Glass can open this one
  await wait(700);
  assert.ok(!phone.got.some((m) => m.type === 'launch'));
  assert.notEqual(phone.last('status').scene, 'dusk');
  phone.close();
});

test('the bridge can\'t be pointed at itself, the internet or something else', async () => {
  const phone = socket(await pairOver([]));
  await phone.has('welcome');
  const before_ = fs.readFileSync(path.join(DATA, 'config.json'), 'utf8');
  const own = Object.values(os.networkInterfaces()).flat().filter((n) => n.family === 'IPv4').map((n) => n.address);
  for (const host of ['127.0.0.1', '127.0.0.2', '169.254.1.1', '8.8.8.8', 'localhost', ...own]) phone.say({ type: 'select', host });
  assert.ok(await until(() => phone.got.filter((m) => m.type === 'error').length === 5 + own.length));
  assert.equal(fs.readFileSync(path.join(DATA, 'config.json'), 'utf8'), before_);
  phone.close();
});

test('removing a phone ends it at once, and for good', async () => {
  const one = await pairOver([]);
  const two = await pairOver([]);
  const a = socket(one);
  const b = socket(two);
  await a.has('welcome');
  await b.has('welcome');
  await pairOver(['--screen']);
  a.say({ type: 'devices' });
  await a.has('devices');
  const glass = a.last('devices').devices.find((d) => d.role === 'screen');
  a.say({ type: 'remove', id: glass.id });
  await until(() => a.got.filter((m) => m.type === 'devices').length === 2);
  assert.ok(a.last('devices').devices.some((d) => d.id === glass.id), 'a phone can\'t cut off the monitor');
  a.say({ type: 'remove', id: b.last('welcome').id });
  assert.ok(await until(() => b.code === 4401, 1000));
  a.close();
  await stopBridge();
  await startBridge();
  const again = socket(two);
  assert.ok(await until(() => again.code === 4401));
  const still = socket(one);
  assert.ok(await still.has('welcome'));
  still.close();
});

test('the server\'s own command needs its key and this computer', async () => {
  const phone = await pairOver([]);
  for (const headers of [{}, as(phone), as('x'.repeat(43))]) assert.equal((await call('/api/admin', { headers, body: { do: 'list' } })).status, 401);
  const key = cli('pair', '--token');
  assert.match(key, /^[\w-]{43}$/);
  const ws = socket(key);
  assert.ok(await ws.has('welcome'));
  ws.close();
  const kept = fs.readFileSync(path.join(DATA, 'devices.json'), 'utf8');
  assert.ok(!kept.includes(key) && !kept.includes(phone));
  if (process.platform !== 'win32') for (const f of ['devices.json', 'admin.key', 'config.json']) assert.equal(fs.statSync(path.join(DATA, f)).mode & 0o777, 0o600, f);
  assert.match(cli('remove', '--all'), /^Removed \d+/);
  assert.equal(cli('list'), 'Nothing is paired.');
});
