'use strict';
/*
 * A stand-in Samsung monitor for development. It speaks the same REST and
 * websocket protocol on 127.0.0.1:8001 and forwards every key press to any
 * browser showing the launcher with ?screen=ws://localhost:8001/screen.
 * Like current firmware, it ignores the installed-apps request.
 */
const http = require('http');
const { WebSocketServer } = require('ws');
const { CATALOG } = require('../../launcher/js/catalog.js');

// Apps with a published store ID; JioHotstar, Sony LIV and FanCode are opened through Glass.
const INSTALLED_KEYS = ['netflix', 'prime', 'youtube', 'appletv', 'spotify', 'browser', 'disney', 'zee5'];
const TOKEN = 'demo-token';

function start({ port = 8001, log = (line) => console.log(`  [fake monitor] ${line}`) } = {}) {
  const screens = new Set();
  const installed = new Map([['GlassHome1.Home', 'Glass']]);
  for (const c of CATALOG) {
    if (INSTALLED_KEYS.includes(c.key) && c.ids.length) installed.set(c.ids[0], c.name);
  }

  function toScreens(obj) {
    const data = JSON.stringify(obj);
    for (const s of screens) if (s.readyState === 1) s.send(data);
  }

  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://local');
    const json = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));

    if (pathname === '/api/v2/') {
      json(200, {
        device: { name: '[TV] Glass Demo Monitor', modelName: 'Smart Monitor (demo)', type: 'Samsung SmartTV', PowerState: 'on', TokenAuthSupport: 'true' },
        name: '[TV] Glass Demo Monitor',
        type: 'Samsung SmartTV',
        version: '2.0.25',
      });
      return;
    }
    const m = /^\/api\/v2\/applications\/(.+)$/.exec(pathname);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (!installed.has(id)) { json(404, { message: 'Not Found' }); return; }
      if (req.method === 'POST') {
        log(`open ${installed.get(id)}`);
        toScreens({ type: 'launch', appId: id });
        json(200, true);
      } else {
        json(200, { id, name: installed.get(id), running: false, version: '1.0.0', visible: false });
      }
      return;
    }
    json(404, { message: 'Not Found' });
  });

  const remoteWss = new WebSocketServer({ noServer: true });
  const screenWss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const { pathname } = new URL(req.url, 'http://local');
    if (pathname === '/api/v2/channels/samsung.remote.control') {
      remoteWss.handleUpgrade(req, socket, head, (ws) => onRemote(ws));
    } else if (pathname === '/screen') {
      screenWss.handleUpgrade(req, socket, head, (ws) => {
        screens.add(ws);
        ws.on('close', () => screens.delete(ws));
      });
    } else {
      socket.destroy();
    }
  });

  function onRemote(ws) {
    // Pretend the user picked "Allow" on screen.
    setTimeout(() => {
      ws.send(JSON.stringify({ event: 'ms.channel.connect', data: { id: 'demo', clients: [], token: TOKEN } }));
    }, 500);
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (msg.method !== 'ms.remote.control') return;
      const p = msg.params || {};
      if (p.TypeOfRemote === 'SendRemoteKey') {
        if (p.Cmd !== 'Click') log(`${p.DataOfCmd} ${p.Cmd}`);
        toScreens({ type: 'key', key: p.DataOfCmd, cmd: p.Cmd });
      } else if (p.TypeOfRemote === 'SendInputString') {
        log(`typed "${Buffer.from(p.Cmd, 'base64').toString('utf8')}"`);
      }
    });
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

module.exports = { start };

if (require.main === module) {
  start().then(() => console.log('Fake monitor listening on http://127.0.0.1:8001'));
}
