/* Glass Remote - touch remote for Samsung Smart Monitors (iPhone, iPad, Android, desktop). */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const DIR_KEYS = { up: 'KEY_UP', down: 'KEY_DOWN', left: 'KEY_LEFT', right: 'KEY_RIGHT' };
  const wideLayout = window.matchMedia('(min-width: 740px) and (min-height: 600px)');
  // Apps are on the page itself: as a panel on a tablet, as a row on all but the shortest phones.
  const appsOnPage = window.matchMedia('(min-width: 740px) and (min-height: 600px), (min-height: 701px)');

  // ---------- Haptics ----------
  // Android: Vibration API. iPhone (iOS 18+): toggling a hidden <input switch>
  // produces the system haptic tick. Other devices: silent.
  const haptic = (() => {
    if (navigator.vibrate) return (ms = 8) => { try { navigator.vibrate(ms); } catch { /* ignore */ } };
    const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (!isIOS) return () => {};
    const label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.display = 'none';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    label.appendChild(input);
    document.body.appendChild(label);
    return () => { try { label.click(); } catch { /* ignore */ } };
  })();

  // ---------- Bridge connection ----------
  let ws = null;
  let connectTimer = null;
  let retry = 600;
  let bridgeUp = false;
  let tv = { state: 'none' };
  let appsLoaded = false;

  // This device's key, given to it once in exchange for a code. Private browsing may refuse to keep it.
  const KEY_NAME = 'glass.key';
  let myKey = null;
  try { myKey = localStorage.getItem(KEY_NAME); } catch { /* kept until the page closes */ }
  function keepKey(value) {
    myKey = value;
    try { if (value) localStorage.setItem(KEY_NAME, value); else localStorage.removeItem(KEY_NAME); } catch { /* as above */ }
  }

  function connect() {
    clearTimeout(connectTimer);
    if (!myKey) { askForCode(); return; }
    if (ws && ws.readyState <= 1) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const sock = new WebSocket(`${proto}//${location.host}/ws`);
    ws = sock;
    sock.onopen = () => sock.send(JSON.stringify({ type: 'auth', token: myKey }));
    sock.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      onMessage(msg);
    };
    sock.onclose = (ev) => {
      if (ws !== sock) return;
      ws = null;
      bridgeUp = false;
      if (ev.code === 4401) { // the only reason to give up the key: it isn't known (any more)
        keepKey(null);
        closeSheets();
        askForCode('This device isn’t paired any more. Type a new code to use it again.');
        return;
      }
      renderStatus();
      connectTimer = setTimeout(connect, retry);
      retry = Math.min(retry * 1.6, 5000);
    };
  }

  // iOS freezes pages in the background; reconnect as soon as we're back.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) connect();
  });
  window.addEventListener('pageshow', () => connect());

  function send(obj) {
    if (bridgeUp && ws && ws.readyState === 1) {
      ws.send(JSON.stringify(obj));
      return true;
    }
    toast('Can’t reach Glass Remote');
    return false;
  }

  function key(k, cmd) {
    return send(cmd ? { type: 'key', key: k, cmd } : { type: 'key', key: k });
  }

  function onMessage(msg) {
    switch (msg.type) {
      case 'welcome':
        bridgeUp = true;
        retry = 600;
        renderStatus();
        break;
      case 'link':
        renderAddCode(msg);
        break;
      case 'paired':
        addSays(`${msg.name} is paired.`);
        send({ type: 'devices' });
        break;
      case 'codeGone':
        addSays('Too many wrong codes were typed. Tap “Add a device” for a new one.');
        break;
      case 'devices':
        renderDevices(msg.devices || [], msg.you);
        break;
      case 'status': {
        const was = tv.state;
        tv = msg.tv || { state: 'none' };
        renderStatus();
        renderTvInfo();
        renderSleep(msg.sleepIn || 0);
        paintScene(msg.scene);
        if (tv.state === 'connected' && was !== 'connected' && (appsOnPage.matches || isOpen('appsSheet'))) requestApps();
        if (tv.state === 'none' && was !== 'none') appsLoaded = false;
        break;
      }
      case 'apps':
        renderApps(msg.apps || []);
        break;
      case 'scan':
        renderScan(msg.tvs || [], msg.current);
        break;
      case 'launched':
        if (!msg.ok) toast(msg.message || 'Couldn’t open that app');
        break;
      case 'error':
        toast(msg.message || 'Something went wrong');
        break;
      default:
    }
  }

  // ---------- Status ----------
  const STATUS = {
    connected: { dot: 'connected', label: (t) => t.name || 'Monitor' },
    pairing: { dot: 'waiting', label: () => 'Pairing…', banner: 'On your monitor, choose “Allow” to pair this remote' },
    connecting: { dot: 'waiting', label: () => 'Connecting…' },
    searching: { dot: 'waiting', label: () => 'Looking for your monitor…' },
    offline: { dot: '', label: (t) => `${t.name || 'Monitor'} is off` },
    denied: { dot: 'error', label: () => 'Not allowed', banner: 'The monitor blocked this remote. Tap the monitor name, then “Ask the monitor for access again”.', error: true },
    none: { dot: 'error', label: () => 'Choose your monitor' },
    bridge: { dot: 'error', label: () => 'Not reachable', banner: 'Can’t reach Glass Remote. Check that this device is on your home Wi-Fi.', error: true },
  };

  function renderStatus() {
    const key = bridgeUp ? tv.state : 'bridge';
    const s = STATUS[key] || STATUS.none;
    $('.dot').className = `dot ${s.dot}`;
    $('#tvLabel').textContent = s.label(tv);
    const banner = $('#banner');
    if (s.banner) banner.textContent = s.banner;
    banner.classList.toggle('on', !!s.banner);
    banner.classList.toggle('error', !!s.error);
  }

  // ---------- Pairing this device ----------
  const pairView = $('#pair');
  const pairInput = $('#pairInput');
  let pairing = false;
  let tried = { code: '', at: 0 };

  function askForCode(why) {
    $('#pairError').textContent = why || '';
    pairInput.value = '';
    $('#pairHint').hidden = navigator.standalone || matchMedia('(display-mode: standalone)').matches; // in that app already
    pairView.hidden = false;
    $('#app').inert = true;
    pairInput.focus();
  }

  function deviceName() {
    const ua = navigator.userAgent;
    if (/iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'iPad';
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
    return 'Computer';
  }

  async function pair(typed) {
    if (pairing || pairView.hidden) return;
    const error = $('#pairError');
    const code = typed.replace(/\s/g, '');
    // A key made on the bridge's own computer goes straight in.
    const isKey = /^[\w-]{43}$/.test(code);
    if (!isKey && !/^\d{6}$/.test(code)) { error.textContent = 'The code has six digits.'; pairInput.focus(); return; }
    // Six digits go off by themselves; Enter right after them is not a second try.
    if (code === tried.code && Date.now() - tried.at < 2000) return;
    pairing = true;
    error.textContent = '';
    $('#pairGo').disabled = true;
    $('#pairGo').textContent = 'Pairing…';
    try {
      if (isKey) keepKey(code);
      else {
        const res = await fetch('/api/pair', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, name: deviceName() }),
          signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
        });
        if (!res.ok) {
          error.textContent = 'That code doesn’t work. Check the digits. If they’re right, close Phone remote on the monitor and open it again for a new code.';
          pairInput.select();
          return;
        }
        keepKey((await res.json()).token);
      }
      pairView.hidden = true;
      $('#app').inert = false;
      pairInput.blur();
      haptic(20);
      connect();
    } catch {
      error.textContent = 'Can’t reach Glass Remote. Check that this device is on your home Wi-Fi, then try again.';
    } finally {
      pairing = false;
      tried = { code, at: Date.now() };
      $('#pairGo').disabled = false;
      $('#pairGo').textContent = 'Pair';
    }
  }
  $('#pairForm').addEventListener('submit', (e) => { e.preventDefault(); pair(pairInput.value); });
  pairInput.addEventListener('input', () => {
    if (/^\d{3}\s?\d{3}$/.test(pairInput.value.trim())) pair(pairInput.value);
  });

  // ---------- Paired devices ----------
  const addBox = $('#addCode');
  let addTimer = null;
  function addSays(text) {
    clearTimeout(addTimer);
    addBox.hidden = !text;
    addBox.textContent = text;
  }

  function renderAddCode({ url, code, lasts }) {
    addSays(' ');
    addBox.textContent = '';
    for (const [cls, text] of [['meta', 'On the other phone or tablet, on the same Wi-Fi, open'], ['name', url.replace('http://', '')], ['meta', 'and type this. A program that uses the remote asks for it too.'], ['digits', `${code.slice(0, 3)} ${code.slice(3)}`]]) {
      const line = document.createElement('div');
      line.className = cls;
      line.textContent = text;
      addBox.appendChild(line);
    }
    addTimer = setTimeout(() => addSays('That code has run out. Tap “Add a device” for a new one.'), lasts);
  }

  function renderDevices(list, you) {
    const box = $('#deviceList');
    box.textContent = '';
    const kinds = { phone: 'Remote', screen: 'Glass on the monitor', assistant: 'Sends commands' };
    list.forEach((d) => {
      const row = document.createElement('div');
      row.className = 'device';
      const left = document.createElement('div');
      const name = document.createElement('div');
      name.textContent = d.id === you ? `${d.name} (this one)` : d.name;
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = `${kinds[d.role] || d.role} · paired ${new Date(d.added).toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
      left.append(name, meta);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'link';
      b.textContent = 'Remove';
      b.setAttribute('aria-label', `Remove ${d.name}`);
      // Asked twice, on the button itself.
      let sure = null;
      b.addEventListener('click', () => {
        if (sure) { clearTimeout(sure); addSays(''); send({ type: 'remove', id: d.id }); return; }
        b.textContent = 'Tap again to remove';
        sure = setTimeout(() => { sure = null; b.textContent = 'Remove'; }, 4000);
      });
      row.append(left);
      if (d.role !== 'screen') row.append(b); // Glass would have to be installed again
      box.appendChild(row);
    });
  }
  $('#addBtn').addEventListener('click', () => send({ type: 'link' }));

  // ---------- The monitor's sky ----------
  let sky = null; // what the monitor shows; without it, the time of day here
  function paintScene(name) {
    if (name !== undefined) sky = name;
    if (!window.Scene) return;
    Scene.paint(Scene.pick(sky));
    $('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  }

  // ---------- Sleep timer (counted by the bridge) ----------
  let sleepAt = 0;
  let sleepAsked = false;
  function renderSleep(leftMs) {
    if (leftMs !== undefined) sleepAt = leftMs ? Date.now() + leftMs : 0;
    const left = Math.max(0, sleepAt - Date.now());
    const btn = $('#sleepBtn');
    btn.classList.toggle('on', left > 0);
    $('#sleepLeft').textContent = left > 0 ? `${Math.ceil(left / 60000)} min` : '';
    btn.setAttribute('aria-label', left > 0 ? `Sleep timer, ${Math.ceil(left / 60000)} minutes left` : 'Sleep timer');
    $('#sleepOff').hidden = !(left > 0);
    if (leftMs !== undefined && sleepAsked) {
      sleepAsked = false;
      const at = new Date(sleepAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      toast(sleepAt ? `The monitor turns off at ${at}` : 'The monitor stays on');
    }
  }
  setInterval(() => { if (sleepAt) renderSleep(); }, 10000);

  // ---------- Toast ----------
  let toastTimer = null;
  function toast(text) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 1800);
  }

  // ---------- Touch pad ----------
  const pad = $('#pad');
  const glow = $('#padGlow');
  let touch = null;

  function flash(dir) {
    const chev = $(`.pad-chev.${dir}`);
    chev.classList.remove('flash');
    void chev.offsetWidth;
    chev.classList.add('flash');
  }

  function step(dir) {
    key(DIR_KEYS[dir]);
    flash(dir);
    haptic();
  }

  function moveGlow(x, y) {
    const r = touch ? touch.rect : pad.getBoundingClientRect();
    glow.style.transform = `translate3d(${x - r.left}px, ${y - r.top}px, 0)`;
  }

  function nearEdge(dir, x, y) {
    const r = touch.rect;
    const fx = (x - r.left) / r.width;
    const fy = (y - r.top) / r.height;
    return dir === 'right' ? fx > 0.72 : dir === 'left' ? fx < 0.28 : dir === 'down' ? fy > 0.72 : fy < 0.28;
  }

  function stopRepeat() {
    if (!touch) return;
    clearTimeout(touch.dwellTimer);
    clearInterval(touch.repeatTimer);
    touch.repeatTimer = null;
  }

  // After a swipe, resting the finger near that edge keeps scrolling.
  function armDwell(x, y) {
    stopRepeat();
    touch.restX = x;
    touch.restY = y;
    touch.dwellTimer = setTimeout(() => {
      if (!touch || !nearEdge(touch.dir, x, y)) return;
      touch.repeatTimer = setInterval(() => step(touch.dir), 140);
    }, 380);
  }

  function dirOf(dx, dy) {
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
  }

  pad.addEventListener('pointerdown', (e) => {
    if (touch) return; // ignore extra fingers
    e.preventDefault();
    try { pad.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    touch = {
      id: e.pointerId,
      rect: pad.getBoundingClientRect(),
      x0: e.clientX, y0: e.clientY,
      ax: e.clientX, ay: e.clientY,
      t0: performance.now(),
      moved: false, swiped: false, long: false, dir: null,
      holdTimer: null, dwellTimer: null, repeatTimer: null, restX: 0, restY: 0,
    };
    touch.holdTimer = setTimeout(() => {
      if (!touch || touch.moved) return;
      touch.long = true;
      key('KEY_ENTER', 'Press');
      pad.classList.add('holding');
      haptic(20);
    }, 520);
    pad.classList.add('touching');
    moveGlow(e.clientX, e.clientY);
  });

  pad.addEventListener('pointermove', (e) => {
    if (!touch || e.pointerId !== touch.id) return;
    const x = e.clientX;
    const y = e.clientY;
    moveGlow(x, y);
    if (!touch.moved && Math.hypot(x - touch.x0, y - touch.y0) > 10) {
      touch.moved = true;
      clearTimeout(touch.holdTimer);
    }
    if (touch.long) return;

    const stepSize = Math.max(28, touch.rect.width * 0.13);
    const dx = x - touch.ax;
    const dy = y - touch.ay;
    if (Math.abs(dx) >= stepSize || Math.abs(dy) >= stepSize) {
      const dir = dirOf(dx, dy);
      step(dir);
      touch.ax = x;
      touch.ay = y;
      touch.swiped = true;
      touch.dir = dir;
      armDwell(x, y);
    } else if (touch.swiped && Math.hypot(x - touch.restX, y - touch.restY) > 12) {
      armDwell(x, y);
    }
  });

  function endTouch(e) {
    if (!touch || e.pointerId !== touch.id) return;
    clearTimeout(touch.holdTimer);
    stopRepeat();
    const x = e.clientX;
    const y = e.clientY;
    if (touch.long) {
      key('KEY_ENTER', 'Release');
      pad.classList.remove('holding');
    } else if (e.type === 'pointerup' && !touch.swiped) {
      const dx = x - touch.x0;
      const dy = y - touch.y0;
      const quick = performance.now() - touch.t0 < 320;
      if (touch.moved && quick && Math.hypot(dx, dy) > 18) {
        step(dirOf(dx, dy)); // short flick
      } else if (!touch.moved) {
        const r = touch.rect;
        const nx = (x - (r.left + r.width / 2)) / (r.width / 2);
        const ny = (y - (r.top + r.height / 2)) / (r.height / 2);
        if (Math.hypot(nx, ny) < 0.46) {
          key('KEY_ENTER');
          haptic();
          pad.classList.add('ok');
          setTimeout(() => pad.classList.remove('ok'), 140);
        } else {
          step(dirOf(nx, ny)); // tap on the ring = one step, like a clickpad
        }
      }
    }
    pad.classList.remove('touching');
    touch = null;
  }
  pad.addEventListener('pointerup', endTouch);
  pad.addEventListener('pointercancel', endTouch);

  // ---------- Buttons ----------
  function bindButton(btn, { onPress, onLong, repeat }) {
    let timer = null;
    let interval = null;
    let longFired = false;
    let pointer = null;

    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      pointer = e.pointerId;
      try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      btn.classList.add('active');
      longFired = false;
      if (onLong) {
        timer = setTimeout(() => { longFired = true; haptic(20); onLong(); }, 600);
        return;
      }
      onPress();
      haptic();
      if (repeat) timer = setTimeout(() => { interval = setInterval(onPress, 130); }, 380);
    });

    const release = (e) => {
      if (pointer === null || e.pointerId !== pointer) return;
      pointer = null;
      btn.classList.remove('active');
      clearTimeout(timer);
      clearInterval(interval);
      if (onLong && !longFired && e.type === 'pointerup') { onPress(); haptic(); }
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    // Keyboard / switch-control activation (no pointer involved).
    btn.addEventListener('click', (e) => { if (e.detail === 0) onPress(); });
  }

  $$('[data-key]').forEach((btn) => {
    bindButton(btn, { onPress: () => key(btn.dataset.key), repeat: btn.hasAttribute('data-repeat') });
  });

  bindButton($('#homeBtn'), {
    onPress: () => send({ type: 'home' }),     // Glass home screen
    onLong: () => key('KEY_HOME'),             // Samsung's own home
  });

  let playing = false;
  bindButton($('#playBtn'), {
    onPress: () => { key(playing ? 'KEY_PAUSE' : 'KEY_PLAY'); playing = !playing; },
  });

  bindButton($('#powerBtn'), { onPress: () => send({ type: 'power' }) });

  // ---------- Sheets ----------
  const scrim = $('#scrim');

  function isOpen(id) { return $(`#${id}`).classList.contains('on'); }

  function openSheet(id) {
    $$('.sheet.on').forEach((s) => s.classList.remove('on'));
    $(`#${id}`).classList.add('on');
    scrim.classList.add('on');
  }

  function closeSheets() {
    if (isOpen('tvSheet') && !addBox.hidden) { addSays(''); if (bridgeUp) send({ type: 'unlink' }); }
    $$('.sheet.on').forEach((s) => { s.classList.remove('on'); s.style.transform = ''; });
    scrim.classList.remove('on');
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }
  scrim.addEventListener('click', closeSheets);

  // Drag a bottom sheet down to dismiss it (phones).
  $$('.sheet').forEach((sheet) => {
    let startY = null;
    let dy = 0;
    sheet.addEventListener('touchstart', (e) => {
      if (wideLayout.matches || sheet.scrollTop > 0 || e.target.closest('input')) { startY = null; return; }
      startY = e.touches[0].clientY;
      dy = 0;
    }, { passive: true });
    sheet.addEventListener('touchmove', (e) => {
      if (startY === null) return;
      dy = Math.max(0, e.touches[0].clientY - startY);
      if (dy > 0) {
        sheet.style.transition = 'none';
        sheet.style.transform = `translateY(${dy}px)`;
      }
    }, { passive: true });
    sheet.addEventListener('touchend', () => {
      if (startY === null) return;
      sheet.style.transition = '';
      sheet.style.transform = '';
      if (dy > 90) closeSheets();
      startY = null;
    });
  });

  // ---------- Apps ----------
  function requestApps(refresh) {
    if (!appsLoaded) {
      $$('[data-apps]').forEach((grid) => { grid.innerHTML = '<div class="apps-empty">Loading apps…</div>'; });
    }
    send({ type: 'apps', refresh: !!refresh });
  }

  function appTile(app) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'app';
    const tile = document.createElement('div');
    tile.className = 'tile';
    tile.style.background = app.bg || app.color || '#2c2c2e';
    const showName = () => {
      tile.textContent = app.name;
      tile.classList.add('text');
      if (app.color && luminance(app.color) > 0.62) tile.style.color = '#111';
    };
    if (app.logo) {
      // The app's own official logo, same artwork as on the monitor.
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.className = `logo fit-${app.fit}${app.crop ? ' crop' : ''}`;
      img.style[app.fit === 'h' ? 'height' : 'width'] = `${app.size}%`;
      img.onerror = () => { img.remove(); showName(); };
      img.src = app.logo;
      tile.appendChild(img);
    } else {
      showName();
    }
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = app.name;
    btn.appendChild(tile);
    btn.appendChild(label);
    btn.addEventListener('click', () => {
      haptic();
      if (send({ type: 'launch', key: app.key })) toast(`Opening ${app.name}`);
      closeSheets();
    });
    return btn;
  }

  function luminance(hex) {
    const n = parseInt(hex.replace('#', ''), 16);
    return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  }

  function renderApps(apps) {
    appsLoaded = true;
    $$('[data-apps]').forEach((grid) => {
      grid.innerHTML = '';
      apps.forEach((app) => grid.appendChild(appTile(app)));
    });
  }

  // Turning the device can bring the apps onto the page.
  const onLayoutChange = () => { if (appsOnPage.matches && !appsLoaded && tv.state === 'connected') requestApps(); };
  if (appsOnPage.addEventListener) appsOnPage.addEventListener('change', onLayoutChange);
  else appsOnPage.addListener(onLayoutChange);

  $('#appsBtn').addEventListener('click', () => {
    openSheet('appsSheet');
    requestApps();
  });
  $$('[data-refresh-apps]').forEach((b) => b.addEventListener('click', () => { appsLoaded = false; requestApps(true); }));

  // ---------- Sleep timer sheet ----------
  $('#sleepBtn').addEventListener('click', () => { haptic(); openSheet('sleepSheet'); });
  const setSleep = (minutes) => {
    haptic();
    sleepAsked = send({ type: 'sleep', minutes }); // shown as set only once the bridge says so
    closeSheets();
  };
  $$('[data-sleep]').forEach((b) => b.addEventListener('click', () => setSleep(Number(b.dataset.sleep))));
  $('#sleepOff').addEventListener('click', () => setSleep(0));

  // ---------- Keyboard ----------
  $('#kbBtn').addEventListener('click', () => {
    openSheet('kbSheet');
    $('#kbInput').focus(); // must happen inside the tap for iOS to show the keyboard
  });
  $('#kbForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#kbInput');
    const text = input.value;
    if (!text) { key('KEY_ENTER'); return; }
    if (send({ type: 'text', text })) {
      toast('Sent to monitor');
      input.value = '';
    }
  });

  // ---------- Monitor picker ----------
  function renderTvInfo() {
    const box = $('#tvInfo');
    box.innerHTML = '';
    const name = document.createElement('div');
    name.className = 'name';
    const meta = document.createElement('div');
    meta.className = 'meta';
    if (!tv.host) {
      name.textContent = tv.state === 'searching' ? 'Searching…' : 'No monitor selected';
      meta.textContent = 'Pick one below or enter its IP address.';
    } else {
      name.textContent = tv.name || 'Samsung monitor';
      const state = { connected: 'Connected', pairing: 'Waiting for “Allow” on screen', connecting: 'Connecting', offline: 'Off or unreachable', denied: 'Access denied' }[tv.state] || tv.state;
      meta.textContent = [tv.model, tv.host, state].filter(Boolean).join(' · ');
    }
    box.appendChild(name);
    box.appendChild(meta);
  }

  function renderScan(list, current) {
    const box = $('#tvList');
    box.innerHTML = '';
    if (!list.length) {
      box.innerHTML = '<div class="empty">No Samsung screens found. Is it on and on the same Wi-Fi?</div>';
      return;
    }
    list.forEach((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      const left = document.createElement('div');
      const n = document.createElement('div');
      n.textContent = t.name;
      const m = document.createElement('div');
      m.className = 'meta';
      m.textContent = [t.model, t.host].filter(Boolean).join(' · ');
      left.appendChild(n);
      left.appendChild(m);
      b.appendChild(left);
      const right = document.createElement('span');
      right.className = 'meta';
      right.textContent = t.host === current ? 'Selected' : 'Use';
      b.appendChild(right);
      b.addEventListener('click', () => {
        send({ type: 'select', host: t.host });
        toast(`Connecting to ${t.name}`);
        closeSheets();
      });
      box.appendChild(b);
    });
  }

  function scan() {
    $('#tvList').innerHTML = '<div class="empty">Searching your network…</div>';
    send({ type: 'scan' });
  }

  $('#tvBtn').addEventListener('click', () => {
    renderTvInfo();
    openSheet('tvSheet');
    send({ type: 'devices' });
    scan();
  });
  $('#scanBtn').addEventListener('click', scan);
  $('#ipForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const ip = $('#ipInput').value.trim();
    if (!ip) return;
    send({ type: 'select', host: ip });
    $('#ipInput').blur();
    closeSheets();
  });
  $('#repairBtn').addEventListener('click', () => {
    send({ type: 'repair' });
    toast('Look for the “Allow” prompt on your monitor');
    closeSheets();
  });

  // ---------- Hardware keyboard (iPad Magic Keyboard, laptops) ----------
  const KEYMAP = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    Enter: 'KEY_ENTER', Escape: 'KEY_RETURN', Backspace: 'KEY_RETURN',
    ' ': 'play', h: 'home', m: 'KEY_MUTE', '+': 'KEY_VOLUP', '=': 'KEY_VOLUP', '-': 'KEY_VOLDOWN',
  };
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input, textarea')) return;
    if (e.key === 'Escape' && $('.sheet.on')) { closeSheets(); return; }
    const action = KEYMAP[e.key];
    if (!action) return;
    e.preventDefault();
    if (DIR_KEYS[action]) { key(DIR_KEYS[action]); flash(action); }
    else if (action === 'play') { key(playing ? 'KEY_PAUSE' : 'KEY_PLAY'); playing = !playing; }
    else if (action === 'home') send({ type: 'home' });
    else key(action);
  });

  // No pinch-zoom on iOS; the remote is laid out to fit.
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  renderStatus();
  paintScene();
  connect();
})();
