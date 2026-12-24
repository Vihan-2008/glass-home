'use strict';
/*
 * Client for the Samsung Tizen remote-control API that Smart TVs and Smart
 * Monitors expose on the local network:
 *   - wss://<tv>:8002/api/v2/channels/samsung.remote.control  key presses, text
 *   - http://<tv>:8001/api/v2/                                 device info, app launch
 * The first connection makes the monitor show an "Allow" prompt; the token it
 * returns is reused afterwards so the prompt does not come back.
 */
const { EventEmitter } = require('events');
const crypto = require('crypto');
const dgram = require('dgram');
const WebSocket = require('ws');

// The monitor uses a self-signed certificate and older TLS settings.
const TLS_COMPAT = {
  rejectUnauthorized: false,
  secureOptions: crypto.constants.SSL_OP_LEGACY_SERVER_CONNECT,
  ciphers: 'DEFAULT:@SECLEVEL=0',
};

const REST_PORT = 8001;

function b64(text) {
  return Buffer.from(String(text), 'utf8').toString('base64');
}

async function fetchJson(url, { method = 'GET', timeout = 3000 } = {}) {
  const res = await fetch(url, { method, signal: AbortSignal.timeout(timeout) });
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, ok: res.ok, body };
}

class SamsungTV extends EventEmitter {
  constructor({ host, wsPort = 8002, token = null, name = 'Glass Remote', mac = null }) {
    super();
    this.host = host;
    this.wsPort = wsPort;
    this.token = token;
    this.clientName = name;
    this.mac = mac;
    this.info = null;
    this.ws = null;
    this.ready = false;
    this.state = 'idle';
    this.stopped = true;
    this.backoff = 1000;
    this.reconnectTimer = null;
    this.waiters = [];
  }

  status() {
    return {
      state: this.state,
      host: this.host,
      name: this.info ? this.info.name : null,
      model: this.info ? this.info.model : null,
      power: this.info ? this.info.power : null,
    };
  }

  setState(state) {
    if (state === this.state) return;
    this.state = state;
    this.emit('status', this.status());
  }

  start() {
    this.stopped = false;
    this.refreshInfo().catch(() => {});
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    if (this.ws) this.ws.terminate();
    this.ws = null;
    this.ready = false;
  }

  /** Reconnect right away (e.g. the user pressed a key while disconnected). */
  kick() {
    if (this.stopped || this.ws) return;
    clearTimeout(this.reconnectTimer);
    this.backoff = 1000;
    this.connect();
  }

  async refreshInfo() {
    const { body } = await fetchJson(`http://${this.host}:${REST_PORT}/api/v2/`, { timeout: 2500 });
    const d = (body && body.device) || {};
    this.info = {
      name: (d.name || (body && body.name) || 'Samsung monitor').replace(/^\[[^\]]*\]\s*/, ''), // "[Monitor] Samsung M7 (32)" -> "Samsung M7 (32)"
      model: d.modelName || d.model || null,
      power: d.PowerState || null,
    };
    if (d.wifiMac && d.wifiMac !== this.mac) {
      this.mac = d.wifiMac;
      this.emit('mac', this.mac);
    }
    this.emit('status', this.status());
    return this.info;
  }

  connect() {
    if (this.ws || this.stopped) return;
    const secure = this.wsPort === 8002;
    let url = `${secure ? 'wss' : 'ws'}://${this.host}:${this.wsPort}/api/v2/channels/samsung.remote.control?name=${b64(this.clientName)}`;
    if (this.token) url += `&token=${encodeURIComponent(this.token)}`;

    this.setState(this.token ? 'connecting' : 'pairing');
    const ws = new WebSocket(url, { ...(secure ? TLS_COMPAT : {}), handshakeTimeout: 5000 });
    this.ws = ws;

    ws.on('message', (data) => this.onMessage(data));
    ws.on('error', (err) => { this.lastError = err.message; });
    ws.on('close', () => {
      if (this.ws === ws) this.ws = null;
      this.ready = false;
      this.rejectWaiters(new Error('disconnected'));
      // After a "Deny" on screen, wait for the user to try again (kick()).
      if (this.stopped || this.state === 'denied') return;
      this.setState('offline');
      const delay = this.backoff;
      this.backoff = Math.min(this.backoff * 2, 15000);
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    });
  }

  onMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const event = msg.event;

    if (event === 'ms.channel.connect') {
      const token = msg.data && msg.data.token;
      if (token && token !== this.token) {
        this.token = token;
        this.emit('token', token);
      }
      this.ready = true;
      this.backoff = 1000;
      this.setState('connected');
      this.refreshInfo().catch(() => {});
      return;
    }
    if (event === 'ms.channel.unauthorized') {
      this.token = null;
      this.emit('token', null);
      this.setState('denied');
      return;
    }
    if (event === 'ms.channel.timeOut') {
      this.setState('pairing');
      return;
    }

    for (const w of [...this.waiters]) {
      if (w.event === event && (!w.match || w.match(msg))) {
        clearTimeout(w.timer);
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.resolve(msg);
      }
    }
  }

  rejectWaiters(err) {
    for (const w of this.waiters) { clearTimeout(w.timer); w.reject(err); }
    this.waiters = [];
  }

  waitFor(event, timeout, match) {
    return new Promise((resolve, reject) => {
      const w = { event, match, resolve, reject };
      w.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        reject(new Error(`${event} timed out`));
      }, timeout);
      this.waiters.push(w);
    });
  }

  send(payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.ready) {
      this.kick();
      return false;
    }
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  /** cmd: 'Click' | 'Press' | 'Release' */
  sendKey(key, cmd = 'Click') {
    return this.send({
      method: 'ms.remote.control',
      params: { Cmd: cmd, DataOfCmd: key, Option: 'false', TypeOfRemote: 'SendRemoteKey' },
    });
  }

  /** Types into whatever text field is open on the monitor. */
  sendText(text) {
    const sent = this.send({
      method: 'ms.remote.control',
      params: { Cmd: b64(text), DataOfCmd: 'base64', TypeOfRemote: 'SendInputString' },
    });
    if (sent) this.send({ method: 'ms.remote.control', params: { TypeOfRemote: 'SendInputEnd' } });
    return sent;
  }

  emitToHost(event, data) {
    const params = { event, to: 'host' };
    if (data) params.data = data;
    return this.send({ method: 'ms.channel.emit', params });
  }

  /** Installed apps with names and icon paths. Newer firmware ignores this request. */
  async installedApps() {
    if (!this.emitToHost('ed.installedApp.get')) throw new Error('not connected');
    const msg = await this.waitFor('ed.installedApp.get', 3500);
    const list = (msg.data && msg.data.data) || [];
    return list.map((a) => ({ id: String(a.appId), name: a.name, type: a.app_type, iconPath: a.icon || null }));
  }

  async appIcon(iconPath) {
    if (!this.emitToHost('ed.apps.icon', { iconPath })) return null;
    try {
      const msg = await this.waitFor('ed.apps.icon', 3000, (m) => m.data && m.data.iconPath === iconPath);
      return msg.data.imageBase64 ? `data:image/png;base64,${msg.data.imageBase64}` : null;
    } catch {
      return null;
    }
  }

  /** Returns the app's name if it is installed, otherwise null. */
  async probeApp(appId) {
    try {
      const { status, body } = await fetchJson(`http://${this.host}:${REST_PORT}/api/v2/applications/${encodeURIComponent(appId)}`, { timeout: 6000 });
      if (status !== 200) return null;
      return (body && body.name) || appId;
    } catch {
      return null;
    }
  }

  /** Opens an app: REST first, then the websocket event older firmware used. */
  async launch(appId, appType) {
    try {
      // Apple TV and Spotify take 3-6 s to answer while they start, so wait.
      const { ok } = await fetchJson(`http://${this.host}:${REST_PORT}/api/v2/applications/${encodeURIComponent(appId)}`, { method: 'POST', timeout: 15000 });
      if (ok) return true;
    } catch (err) {
      // Still starting after 15 s: the request reached the monitor, so don't
      // send a second launch that could interrupt it.
      if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) return true;
    }
    return this.emitToHost('ed.apps.launch', {
      appId,
      action_type: appType === 4 ? 'NATIVE_LAUNCH' : 'DEEP_LINK',
      metaTag: '',
    });
  }

  /** Toggles power. Turning on from deep standby needs Wake-on-LAN. */
  async power() {
    let power = null;
    try { power = (await this.refreshInfo()).power; } catch { /* unreachable: probably off */ }
    if (power === 'on') return this.sendKey('KEY_POWER');
    this.wake();
    if (this.ready) this.sendKey('KEY_POWER');
    return true;
  }

  /** Turns the monitor off, and never on: KEY_POWER is a toggle, so a screen that is already off is left alone. */
  async turnOff() {
    let info;
    try { info = await this.refreshInfo(); } catch { return false; } // unreachable: off already
    if (info.power && info.power !== 'on') return false;
    return !!this.sendKey('KEY_POWER');
  }

  /** Turns the monitor on, and never off. */
  async turnOn() {
    let power = null;
    try { power = (await this.refreshInfo()).power; } catch { /* unreachable: probably off */ }
    if (power === 'on') return false;
    this.wake();
    if (power && this.ready) this.sendKey('KEY_POWER');
    return true;
  }

  wake() {
    if (!this.mac) return false;
    const mac = Buffer.from(this.mac.replace(/[^0-9a-f]/gi, ''), 'hex');
    if (mac.length !== 6) return false;
    const packet = Buffer.concat([Buffer.alloc(6, 0xff), ...Array(16).fill(mac)]);
    const sock = dgram.createSocket('udp4');
    sock.once('error', () => sock.close());
    sock.bind(() => {
      sock.setBroadcast(true);
      sock.send(packet, 9, '255.255.255.255', () => sock.close());
    });
    return true;
  }
}

module.exports = { SamsungTV };
