#!/usr/bin/env node
'use strict';
/*
 * Glass Remote bridge. Runs on your PC and:
 *   1. serves the remote web app to your iPhone / iPad (http://<pc-ip>:8800)
 *   2. keeps a paired connection to the Samsung Smart Monitor
 *   3. relays button presses, typing and app launches from any number of
 *      phones/tablets to the monitor
 *
 *   node bridge/server.js                 find the monitor automatically
 *   node bridge/server.js --tv 192.168.1.50
 *   node bridge/server.js --demo          fake monitor for trying it out
 */
const http = require('http');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { WebSocketServer } = require('ws');
const { SamsungTV } = require('./samsung-tv');
const { scan, lanAddresses } = require('./discover');
const store = require('./store');
const { CATALOG, HOME_APPS } = require('../launcher/js/catalog.js');
const { NAMES: SCENES } = require('../launcher/js/scene.js');

const GLASS_APP_ID = 'GlassHome1.Home';
const ROOT = path.resolve(__dirname, '..');
const KEY_RE = /^KEY_[A-Z0-9_]+$/;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const CMDS = { Click: 'Click', Press: 'Press', Release: 'Release' };
const APPS_TTL_MS = 10 * 60 * 1000;
const SLEEP_MAX_MIN = 240;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    out[key] = next && !next.startsWith('--') ? (i++, next) : true;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const DEMO = !!args.demo;
const PORT = Number(args.port || process.env.PORT || 8800);
const CONFIG_NAME = DEMO ? 'demo' : 'config';
const config = store.load(CONFIG_NAME);

let tv = null;
let searching = false;
let appsCache = null;

// ---------- Who may talk to the bridge ----------

// Only answer requests addressed to this PC by IP address or by its own name.
// Any other host name means a website has pointed its domain at this PC
// (DNS rebinding) to get around the browser's same-origin rules.
function hostAllowed(hostHeader) {
  if (!hostHeader) return false;
  let host;
  try { host = new URL(`http://${hostHeader}`).hostname.toLowerCase(); } catch { return false; }
  host = host.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return true;
  const me = os.hostname().toLowerCase();
  return host === 'localhost' || host === me || host === `${me}.local`;
}

// Browsers always send an Origin with a WebSocket handshake. Accept only the
// pages this bridge serves (the phone remote, the launcher preview) and Glass,
// which runs from local files on the monitor. Without this check, any website
// open on a phone or PC on your network could control the monitor.
const GLASS_ORIGINS = new Set(['file://']);
const blockedSeen = new Set();

function originAllowed(origin, hostHeader) {
  if (!origin) return true; // not a browser
  if (GLASS_ORIGINS.has(origin)) return true;
  try { return new URL(origin).host === String(hostHeader).toLowerCase(); } catch { return false; }
}

function verifyClient({ origin, req }) {
  if (hostAllowed(req.headers.host) && originAllowed(origin, req.headers.host)) return true;
  const what = String(origin || req.headers.host || 'unknown').replace(/[^\x20-\x7e]/g, '?').slice(0, 120);
  if (!blockedSeen.has(what) && blockedSeen.size < 50) {
    blockedSeen.add(what);
    console.log(`  Blocked a remote connection from ${what} (not this bridge's page)`);
  }
  return false;
}

// Monitors live on the local network; never point the bridge at the internet.
function isLanIPv4(host) {
  const m = IPV4_RE.exec(host);
  if (!m || m.slice(1).some((n) => Number(n) > 255)) return false;
  const [a, b] = m.slice(1, 3).map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

// ---------- Static files ----------

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml',
};

// The launcher is served too, so the home screen can be previewed in a browser.
const MOUNTS = [
  ['/launcher/', path.join(ROOT, 'launcher')],
  ['/', path.join(ROOT, 'remote')],
];

function serveStatic(req, res) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  if (!hostAllowed(req.headers.host)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Open the remote using this PC\'s IP address.');
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (pathname === '/launcher') {
    res.writeHead(301, { Location: '/launcher/' }).end();
    return;
  }
  if (pathname === '/api/status') {
    res.writeHead(200, { 'Content-Type': MIME['.json'] }).end(JSON.stringify(statusPayload()));
    return;
  }
  for (const [prefix, dir] of MOUNTS) {
    if (!pathname.startsWith(prefix)) continue;
    let rel = pathname.slice(prefix.length);
    if (!rel || rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(dir, rel);
    if (!file.startsWith(dir + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    const notFound = () => res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return notFound();
      // The phone keeps its copy and asks each time whether it is still the current one: an unchanged file
      // costs a short "not modified" answer instead of the whole download, and an update still shows at once.
      const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
      const headers = { 'Cache-Control': 'no-cache', ETag: etag };
      if (req.headers['if-none-match'] === etag) return res.writeHead(304, headers).end();
      fs.readFile(file, (err, data) => {
        if (err) return notFound();
        headers['Content-Type'] = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
        res.writeHead(200, headers).end(data);
      });
    });
    return;
  }
  res.writeHead(404).end();
}

// ---------- Monitor connection ----------

function statusPayload() {
  const shared = { scene: config.scene || null, sleepIn: sleepTimer ? Math.max(1, sleepTimer.at - Date.now()) : 0 };
  if (tv) return { type: 'status', tv: tv.status(), ...shared };
  return { type: 'status', tv: { state: searching ? 'searching' : 'none' }, ...shared };
}

// ---------- Sleep timer ----------

let sleepTimer = null; // { at, handle }

function setSleep(minutes) {
  if (sleepTimer) clearTimeout(sleepTimer.handle);
  sleepTimer = null;
  if (minutes > 0) {
    const at = Date.now() + minutes * 60000;
    sleepTimer = { at, handle: setTimeout(() => sleepNow(at), minutes * 60000) };
  }
  broadcast(statusPayload());
}

async function sleepNow(at) {
  sleepTimer = null;
  // If the PC itself was asleep, this runs whenever it wakes up: by then the moment has passed.
  const late = Date.now() - at > 2 * 60000;
  if (!late && tv && (await tv.turnOff())) console.log('  Sleep timer: monitor turned off');
  broadcast(statusPayload());
}

function useTv(host, wsPort) {
  if (tv) {
    tv.removeAllListeners();
    tv.stop();
  }
  if (config.tvHost !== host) {
    config.token = null;
    config.mac = null;
    setSleep(0); // the timer was for the other monitor
  }
  config.tvHost = host;
  config.tvWsPort = wsPort || config.tvWsPort || 8002;
  store.save(config, CONFIG_NAME);
  appsCache = null;

  tv = new SamsungTV({ host, wsPort: config.tvWsPort, token: config.token, mac: config.mac, name: 'Glass Remote' });
  tv.on('status', (s) => {
    logStatus(s);
    broadcast(statusPayload());
    // Warm the app list so the remote's Apps sheet opens instantly.
    if (s.state === 'connected' && !appsCache) resolveApps().catch(() => {});
  });
  tv.on('token', (token) => {
    config.token = token;
    store.save(config, CONFIG_NAME);
  });
  tv.on('mac', (mac) => {
    config.mac = mac;
    store.save(config, CONFIG_NAME);
  });
  tv.start();
  broadcast(statusPayload());
}

let lastLogged = '';
function logStatus(s) {
  const text = {
    pairing: 'Waiting for you to choose "Allow" on the monitor',
    connecting: 'Connecting...',
    connected: 'Connected',
    offline: 'Monitor is off or unreachable - retrying',
    denied: 'The monitor denied access. Press any remote button to ask again.',
  }[s.state] || s.state;
  const line = `  Monitor ${s.name ? `"${s.name}" ` : ''}(${s.host}): ${text}`;
  if (line !== lastLogged) console.log(line);
  lastLogged = line;
}

async function autoSelect() {
  searching = true;
  broadcast(statusPayload());
  console.log('  Looking for your monitor on the network...');
  let found = [];
  try { found = await scan(); } catch { /* ignore */ }
  searching = false;
  if (found.length === 1) {
    useTv(found[0].host);
  } else {
    if (found.length > 1) console.log(`  Found ${found.length} Samsung screens - pick one in the remote's settings.`);
    else console.log('  No monitor found. Make sure it is on and on the same Wi-Fi, or run with --tv <ip>.');
    broadcast(statusPayload());
  }
  return found;
}

// ---------- Apps ----------
// The remote shows exactly the Home apps listed in launcher/js/catalog.js.

const HOME = HOME_APPS.map((key) => CATALOG.find((c) => c.key === key)).filter(Boolean);
const GLASS_WAIT_MS = 12000;

let appsInflight = null;
let pendingLaunch = null; // an app to open once Glass is on screen

function homeEntry(key) {
  return HOME.find((c) => c.key === key) || null;
}

function matchHome(name, id) {
  return HOME.find((c) => c.ids.includes(id) || new RegExp(c.re, 'i').test(name || '')) || null;
}

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
  return out;
}

/** key -> { storeId, type, icon } for the Home apps this monitor can open directly. */
function resolveApps(force) {
  if (!tv) return Promise.resolve({});
  if (!force && appsCache && Date.now() - appsCache.at < APPS_TTL_MS) return Promise.resolve(appsCache.byKey);
  if (!appsInflight) {
    const target = tv;
    appsInflight = probeApps(target).finally(() => { appsInflight = null; });
  }
  return appsInflight;
}

async function probeApps(target) {
  const byKey = {};
  // Older firmware lists installed apps (with icons) over the websocket.
  // Newer firmware never answers, so after one silent try we stop asking.
  if (!target.noAppList) {
    try {
      for (const a of await target.installedApps()) {
        const c = matchHome(a.name, a.id);
        if (c && !byKey[c.key]) byKey[c.key] = { storeId: a.id, type: a.type, iconPath: a.iconPath };
      }
      await mapLimit(Object.values(byKey), 4, async (r) => {
        if (r.iconPath) r.icon = await target.appIcon(r.iconPath);
      });
    } catch (err) {
      if (/timed out/.test(err.message)) target.noAppList = true;
    }
  }
  // Otherwise ask the monitor about each published store ID.
  await mapLimit(HOME.filter((c) => !byKey[c.key] && c.ids.length), 6, async (c) => {
    for (const id of c.ids) {
      if (await target.probeApp(id)) {
        byKey[c.key] = { storeId: id };
        return;
      }
    }
  });
  if (target === tv) appsCache = { at: Date.now(), byKey }; // ignore if the monitor was switched meanwhile
  return byKey;
}

/** The Home apps with the same official-logo tile art Glass shows on the monitor. */
async function appList(force) {
  await resolveApps(force);
  // In the order they are arranged on the monitor; anything hidden there comes last.
  const order = config.order || [];
  const place = (c) => (order.includes(c.key) ? order.indexOf(c.key) : HOME.length + HOME.indexOf(c));
  return [...HOME].sort((a, b) => place(a) - place(b)).map((c) => ({
    key: c.key,
    name: c.name,
    color: c.color,
    logo: c.logo ? `/launcher/${c.logo}` : null,
    bg: c.bg || c.color,
    fit: c.fit || 'w',
    size: c.size || 70,
    crop: !!c.crop,
  }));
}

function visibleScreen() {
  for (const c of wss.clients) {
    if (c.isScreen && c.screenVisible && c.readyState === 1) return c;
  }
  return null;
}

async function launchApp(sock, key) {
  const entry = homeEntry(key);
  if (!entry) return;
  const known = (await resolveApps(false))[key];

  // 1. A published store ID: the monitor opens the app directly.
  if (known && known.storeId && (await tv.launch(known.storeId, known.type))) return;

  // 2. Glass is on screen: it opens the app using the ID it read from the monitor.
  const screen = visibleScreen();
  if (screen) {
    send(screen, { type: 'launch', key });
    return;
  }

  // 3. Bring Glass up, then hand it the request as soon as it reports in.
  const fail = () => send(sock, {
    type: 'launched', key, ok: false,
    message: `Couldn't open ${entry.name}. Open Glass on the monitor once, then try again.`,
  });
  const request = { key, at: Date.now() };
  pendingLaunch = request;
  if (!(await tv.launch(GLASS_APP_ID, 4))) {
    pendingLaunch = null;
    fail();
    return;
  }
  setTimeout(() => {
    if (pendingLaunch === request) {
      pendingLaunch = null;
      fail();
    }
  }, GLASS_WAIT_MS);
}

/** Glass (on the monitor) reports whether it is on screen. */
function onScreenReport(sock, msg) {
  if (!sock.isScreen) {
    console.log('  Glass on the monitor linked to the bridge');
    sock.on('close', () => console.log('  Glass on the monitor disconnected (normal when another app is open)'));
  }
  if (Array.isArray(msg.apps) && msg.apps.length) {
    const keys = [...new Set(msg.apps.map((a) => a && a.key).filter((k) => HOME_APPS.includes(k)))];
    const missing = HOME_APPS.filter((k) => !keys.includes(k));
    const summary = `  Glass sees ${keys.length}/${HOME_APPS.length} Home apps${missing.length ? ` (not installed: ${missing.join(', ')})` : ''}`;
    if (summary !== sock.lastSummary) console.log(summary);
    sock.lastSummary = summary;
    if (process.env.GLASS_DEBUG) console.log('  Glass apps:', msg.apps.map((a) => `${a.key}=${a.name} (${a.id})`).join(' | '));
  }
  rememberLook(msg);
  sock.isScreen = true;
  sock.screenVisible = !!msg.visible;
  if (sock.screenVisible && pendingLaunch && Date.now() - pendingLaunch.at < GLASS_WAIT_MS) {
    send(sock, { type: 'launch', key: pendingLaunch.key });
    pendingLaunch = null;
  }
}

/** The phones follow the monitor: the same time of day, the apps in the same order. */
function rememberLook(msg) {
  const scene = SCENES.includes(msg.scene) ? msg.scene : config.scene;
  const order = Array.isArray(msg.order) && msg.order.length
    ? [...new Set(msg.order.filter((k) => HOME_APPS.includes(k)))] : config.order;
  const newScene = scene !== config.scene;
  const newOrder = String(order) !== String(config.order);
  if (!newScene && !newOrder) return;
  config.scene = scene;
  config.order = order;
  store.save(config, CONFIG_NAME);
  if (newScene) broadcast(statusPayload());
  if (newOrder && tv) appList(false).then((apps) => broadcast({ type: 'apps', apps })).catch(() => {});
}

/** The remote's address as this client can reach it, and the same as a code to scan. */
function linkPayload(sock) {
  let host = String(sock.localAddress || '').replace(/^::ffff:/, '');
  if (!isLanIPv4(host) || host.startsWith('127.')) host = (lanAddresses()[0] || { address: 'localhost' }).address;
  const url = `http://${host}:${PORT}`;
  try {
    const QRCode = require('qrcode-terminal/vendor/QRCode');
    const level = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');
    const qr = new QRCode(-1, level.M);
    qr.addData(url);
    qr.make();
    const n = qr.getModuleCount();
    const rows = Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => (qr.isDark(y, x) ? '1' : '0')).join(''));
    return { type: 'link', url, rows };
  } catch {
    return { type: 'link', url, rows: [] };
  }
}

// ---------- Remote clients (iPhone, iPad, ...) ----------

const server = http.createServer(serveStatic);
const wss = new WebSocketServer({ server, path: '/ws', verifyClient, maxPayload: 64 * 1024 });

function send(sock, obj) {
  if (sock.readyState === 1) sock.send(JSON.stringify(obj));
}

function broadcast(obj) {
  const data = JSON.stringify(obj);
  for (const c of wss.clients) if (c.readyState === 1) c.send(data);
}

function notConnected(sock) {
  send(sock, { type: 'error', message: tv ? 'Not connected to the monitor yet' : 'No monitor selected' });
}

async function handle(sock, msg) {
  switch (msg.type) {
    case 'key': {
      const key = String(msg.key || '');
      if (!KEY_RE.test(key)) return;
      if (!tv || !tv.sendKey(key, CMDS[msg.cmd] || 'Click')) notConnected(sock);
      return;
    }
    case 'text': {
      if (!tv || !tv.sendText(String(msg.text || '').slice(0, 500))) notConnected(sock);
      return;
    }
    case 'home': {
      // Opens Glass; falls back to Samsung's home if Glass isn't installed.
      if (!tv) return notConnected(sock);
      const ok = await tv.launch(GLASS_APP_ID, 4);
      if (!ok) tv.sendKey('KEY_HOME');
      return;
    }
    case 'launch': {
      if (!tv) return notConnected(sock);
      await launchApp(sock, String(msg.key || ''));
      return;
    }
    case 'apps':
      send(sock, { type: 'apps', apps: await appList(!!msg.refresh) });
      return;
    case 'screen':
      onScreenReport(sock, msg);
      return;
    case 'power':
      if (!tv) return notConnected(sock);
      await tv.power();
      return;
    case 'sleep': {
      const { minutes } = msg;
      if (!(Number.isInteger(minutes) && minutes >= 0 && minutes <= SLEEP_MAX_MIN)) return;
      if (minutes && (!tv || !tv.ready)) return notConnected(sock);
      setSleep(minutes);
      return;
    }
    case 'link':
      send(sock, linkPayload(sock));
      return;
    case 'scan': {
      const tvs = await (searching ? Promise.resolve([]) : autoSelectOrList());
      send(sock, { type: 'scan', tvs, current: tv ? tv.host : null });
      return;
    }
    case 'select': {
      const host = String(msg.host || '').trim();
      if (!isLanIPv4(host)) {
        send(sock, { type: 'error', message: 'Enter the monitor\'s local IP address, e.g. 192.168.1.50' });
        return;
      }
      useTv(host);
      return;
    }
    case 'repair':
      if (!tv) return;
      config.token = null;
      store.save(config, CONFIG_NAME);
      useTv(tv.host, tv.wsPort);
      return;
    case 'status':
      send(sock, statusPayload());
      return;
    default:
  }
}

// Scan without switching away from a monitor that is already working.
async function autoSelectOrList() {
  if (!tv) return autoSelect();
  searching = true;
  try { return await scan(); } finally { searching = false; }
}

wss.on('connection', (sock, req) => {
  sock.localAddress = req.socket.localAddress;
  send(sock, statusPayload());
  sock.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    handle(sock, msg).catch((err) => send(sock, { type: 'error', message: err.message }));
  });
});

// ---------- Start ----------

function printBanner() {
  const addrs = lanAddresses();
  const url = `http://${addrs.length ? addrs[0].address : 'localhost'}:${PORT}`;
  console.log('');
  console.log('  Glass Remote is running.');
  console.log('');
  console.log('  On your iPhone or iPad (same Wi-Fi), open:');
  console.log(`    ${url}`);
  for (const a of addrs.slice(1)) console.log(`    http://${a.address}:${PORT}   (${a.iface})`);
  console.log('');
  try {
    require('qrcode-terminal').generate(url, { small: true }, (qr) => console.log(qr.replace(/^/gm, '    ')));
  } catch { /* QR is optional */ }
  console.log(`  Preview the home screen: http://localhost:${PORT}/launcher/${DEMO ? '?screen=ws://localhost:8001/screen' : ''}`);
  console.log('');
}

async function main() {
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`\n  Port ${PORT} is busy - is the bridge already running? Try --port 8801.\n`);
    else console.error(err);
    process.exit(1);
  });
  await new Promise((resolve) => server.listen(PORT, '0.0.0.0', resolve));
  printBanner();

  if (DEMO) {
    await require('./dev/fake-tv').start({ port: 8001 });
    console.log('  Demo mode: using a fake monitor on this PC.');
    useTv('127.0.0.1', 8001);
  } else if (args.tv) {
    useTv(String(args.tv), args['tv-port'] ? Number(args['tv-port']) : undefined);
  } else if (config.tvHost) {
    useTv(config.tvHost);
  } else {
    autoSelect();
  }
}

main();
