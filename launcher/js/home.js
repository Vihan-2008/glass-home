/*
 * Glass Home - focus engine and UI for the scenic home screen.
 * Plain ES5 for older Tizen web engines. Works with the Samsung remote
 * (arrows, OK, Back, Play/Pause, hold OK) and the Glass phone remote.
 * No ads, no tracking: it only talks to the monitor and (optionally) the
 * Glass bridge at home.
 */
(function () {
  'use strict';

  // ---------- Layout (1920x1080 stage) ----------
  var COLS = 9;
  var TILE_W = 168;
  var GAP_X = 32;
  var ROW_PITCH = 210;
  var GRID_LEFT = Math.round((1920 - (COLS * TILE_W + (COLS - 1) * GAP_X)) / 2);
  var GRID_TOP = 800;

  var LONG_PRESS_MS = 550;
  var MOVE_INTERVAL_MS = 80; // fastest step rate while a direction is held

  // Samsung remote key codes (Tizen) plus PC keys for the browser preview.
  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 10009, ESC: 27, BACKSPACE: 8,
    PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252 };
  var DIR_BY_KEY = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
  var SAMSUNG_KEYS = { KEY_LEFT: 37, KEY_UP: 38, KEY_RIGHT: 39, KEY_DOWN: 40, KEY_ENTER: 13,
    KEY_RETURN: 10009, KEY_PLAY: 415, KEY_PAUSE: 19 };

  var GEAR_SVG = '<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

  var FALLBACK_COLORS = ['#5E5CE6', '#0A84FF', '#30B0C7', '#34C759', '#FF9F0A', '#FF375F', '#BF5AF2', '#64D2FF'];

  // ---------- State ----------
  var els = {};
  var prefs = Platform.loadPrefs({ order: [], hidden: {}, showOthers: false, saverMinutes: 10, scene: 'auto', clock24: null });
  var HOME_APPS = window.GLASS_HOME_APPS || [];
  var bridge = null;
  var allApps = [];
  var items = [];
  var tiles = {};
  var focus = 0;
  var mode = 'grid'; // grid | top | menu | move | pick | settings | link | opening | saver
  var menu = { rows: [], index: 0 };
  var settingsState = { rows: [], index: 0 };
  var lastMoveAt = 0;
  var fastTimer = null;
  var ok = { down: false, last: 0, longFired: false, timer: null };
  var idleTimer = null;
  var info = { timer: null, shownId: null };
  var toastTimer = null;
  var openingTimer = null;
  var wallTimer = null;
  var scene = null;      // the time of day on screen
  var saver = { layer: 0, scene: 0, timer: null };
  var sleep = { at: 0, warned: false }; // when the phone's sleep timer turns the monitor off
  var settingsItem = { id: '__settings__', name: 'Settings', kind: 'Arrange, hide and restore apps', isSettings: true };

  // ---------- Helpers ----------
  function $(id) { return document.getElementById(id); }
  function now() { return Date.now(); }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function hexToRgb(hex) {
    var h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (isNaN(n)) return [60, 60, 64];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgbToHex(c) { return '#' + ((1 << 24) + (c[0] << 16) + (c[1] << 8) + c[2]).toString(16).slice(1); }
  function luminance(c) { return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255; }
  function hashColor(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return FALLBACK_COLORS[Math.abs(h) % FALLBACK_COLORS.length];
  }
  function el(tag, cls) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    return e;
  }

  // ---------- App model ----------
  var catalog = (window.GLASS_CATALOG || []).map(function (c, i) {
    return { entry: c, rank: i, re: new RegExp(c.re, 'i') };
  });

  function enrich(app) {
    var match = null;
    for (var i = 0; i < catalog.length; i++) {
      if (catalog[i].re.test(app.name) || app.id === 'demo.' + catalog[i].entry.key) { match = catalog[i]; break; }
    }
    var e = match ? match.entry : null;
    app.key = e ? e.key : null;
    app.catalogName = e ? e.name : null;
    app.homeRank = app.key && HOME_APPS.indexOf(app.key) !== -1 ? HOME_APPS.indexOf(app.key) : Infinity;
    app.catalogRank = match ? match.rank : Infinity;
    app.kind = e ? e.kind : (app.builtIn ? 'Samsung' : 'App');
    app.color = e ? e.color : hashColor(app.name);
    app.storeIds = e ? e.ids : [];
    app.art = e && e.logo ? { logo: e.logo, bg: e.bg, fit: e.fit, size: e.size, crop: !!e.crop } : null;
    if (e) app.name = e.name; // tidy names, e.g. "Spotify - Music and Podcasts" -> "Spotify"
    return app;
  }

  // One tile per known app: if the monitor has two entries for the same
  // service, keep the one whose name matches the catalog, otherwise the first.
  function dedupeByKey(list) {
    var byKey = {};
    var out = [];
    list.forEach(function (a) {
      if (!a.key) { out.push(a); return; }
      var prev = byKey[a.key];
      if (!prev) { byKey[a.key] = a; out.push(a); return; }
      if (a.rawName && a.rawName.toLowerCase() === String(a.catalogName).toLowerCase() &&
          (!prev.rawName || prev.rawName.toLowerCase() !== String(prev.catalogName).toLowerCase())) {
        out[out.indexOf(prev)] = a;
        byKey[a.key] = a;
      }
    });
    return out;
  }

  // Home shows your chosen apps; everything else only with "Other apps" on.
  function buildItems() {
    var visible = allApps.filter(function (a) {
      if (prefs.hidden[a.id]) return false;
      return a.homeRank !== Infinity || prefs.showOthers;
    });
    visible.sort(function (a, b) {
      var oa = prefs.order.indexOf(a.id);
      var ob = prefs.order.indexOf(b.id);
      if (oa === -1) oa = Infinity;
      if (ob === -1) ob = Infinity;
      if (oa !== ob) return oa < ob ? -1 : 1;
      if (a.homeRank !== b.homeRank) return a.homeRank < b.homeRank ? -1 : 1;
      if (a.catalogRank !== b.catalogRank) return a.catalogRank < b.catalogRank ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    items = visible;
  }

  // For apps without bundled artwork: decide whether the monitor's icon is
  // full-bleed (cover) or a logo on transparency (contain).
  function analyzeIcon(app, done) {
    if (app.art || !app.icon) { done(); return; }
    var img = new Image();
    img.onload = function () {
      try {
        var size = 24;
        var c = document.createElement('canvas');
        c.width = size; c.height = size;
        var ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, size, size);
        var d = ctx.getImageData(0, 0, size, size).data;
        var corners = [0, (size - 1) * 4, (size * (size - 1)) * 4, (size * size - 1) * 4];
        var opaque = 0;
        for (var i = 0; i < corners.length; i++) if (d[corners[i] + 3] > 200) opaque++;
        var sum = [0, 0, 0], n = 0;
        for (var p = 0; p < d.length; p += 4) {
          if (d[p + 3] < 160) continue;
          sum[0] += d[p]; sum[1] += d[p + 1]; sum[2] += d[p + 2]; n++;
        }
        app.iconMode = opaque === 4 ? 'cover' : 'contain';
        if (n && app.iconMode === 'cover') app.tileBg = rgbToHex([Math.round(sum[0] / n), Math.round(sum[1] / n), Math.round(sum[2] / n)]);
      } catch (e) {
        app.iconMode = 'contain'; // canvas tainted - keep the safe layout
      }
      done();
    };
    img.onerror = function () { app.iconFailed = true; done(); };
    img.src = app.icon;
  }

  // ---------- Rendering ----------
  function fillFace(face, item, withEffects) {
    face.innerHTML = '';
    face.className = face.className.replace(/\s*cover/g, '');
    face.style.background = '';

    if (item.isSettings) {
      face.style.background = 'linear-gradient(160deg, #8a5cff 0%, #3b1f8f 100%)';
      face.innerHTML = GEAR_SVG;
    } else if (item.art) {
      face.style.background = item.art.bg;
      var logo = new Image();
      logo.alt = '';
      logo.className = 'logo fit-' + item.art.fit + (item.art.crop ? ' crop' : '');
      if (item.art.fit === 'h') logo.style.height = item.art.size + '%';
      else logo.style.width = item.art.size + '%';
      logo.onerror = function () { item.art = null; refreshFaces(item); };
      logo.src = item.art.logo;
      face.appendChild(logo);
    } else if (item.icon && !item.iconFailed) {
      face.style.background = item.tileBg || (item.iconMode === 'cover' ? item.color : '#1c1830');
      if (item.iconMode === 'cover') face.className += ' cover';
      var icon = new Image();
      icon.alt = '';
      icon.className = 'icon';
      icon.onerror = function () { item.iconFailed = true; refreshFaces(item); };
      icon.src = item.icon;
      face.appendChild(icon);
    } else {
      face.style.background = item.color;
      var mono = el('div', 'mono');
      mono.textContent = item.name;
      mono.style.color = luminance(hexToRgb(item.color)) > 0.62 ? '#111' : '#fff';
      face.appendChild(mono);
    }
    if (withEffects) {
      face.appendChild(el('div', 'face-gloss'));
      face.appendChild(el('div', 'face-shine'));
    }
  }

  function refreshFaces(item) {
    var t = tiles[item.id];
    if (t) fillFace(t.face, item, true);
    if (info.shownId === item.id) { info.shownId = null; showInfo(item); }
  }

  function createTile(item) {
    var root = el('div', 'tile');
    var nudge = el('div', 'tile-nudge');
    var lift = el('div', 'tile-lift');
    var face = el('div', 'face');
    var label = el('div', 'tile-label');
    label.textContent = item.name;
    fillFace(face, item, true);
    var shadow = el('div', 'tile-shadow');
    // Lit from below in the app's own colour.
    if (item.color) shadow.style.boxShadow = '0 24px 46px rgba(' + hexToRgb(item.color).join(',') + ', 0.5)';
    lift.appendChild(shadow);
    lift.appendChild(el('div', 'tile-ring'));
    lift.appendChild(face);
    nudge.appendChild(lift);
    root.appendChild(nudge);
    root.appendChild(label);
    nudge.addEventListener('animationend', function () { nudge.className = 'tile-nudge'; });
    return { root: root, nudge: nudge, lift: lift, face: face, label: label, tiltTimer: null };
  }

  function render() {
    var keep = {};
    items.forEach(function (item) {
      keep[item.id] = true;
      if (!tiles[item.id]) {
        tiles[item.id] = createTile(item);
        els.grid.appendChild(tiles[item.id].root);
      }
    });
    Object.keys(tiles).forEach(function (id) {
      if (!keep[id]) {
        els.grid.removeChild(tiles[id].root);
        delete tiles[id];
      }
    });
    layout();
    els.info.style.visibility = items.length || !loaded ? '' : 'hidden';
    els.empty.textContent = items.length || !loaded ? '' : allApps.length ?
      'Every app is hidden.\nPress Up, then OK, to bring them back in Settings.' :
      'Glass couldn’t read the monitor’s list of apps.\nPress OK to try again.';
  }

  function layout() {
    items.forEach(function (item, i) {
      var x = GRID_LEFT + (i % COLS) * (TILE_W + GAP_X);
      var y = GRID_TOP + Math.floor(i / COLS) * ROW_PITCH;
      tiles[item.id].root.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
    });
  }

  // ---------- Focus ----------
  function setFocus(i, dir) {
    if (!items.length) return;
    i = clamp(i, 0, items.length - 1);
    var prev = items[focus] && tiles[items[focus].id];
    focus = i;
    var item = items[focus];
    var t = tiles[item.id];
    if (prev && prev !== t) prev.root.classList.remove('focused', 'pressed');
    t.root.classList.add('focused');
    tilt(t, dir);
    var row = Math.floor(focus / COLS);
    els.grid.style.transform = 'translate3d(0,' + (-row * ROW_PITCH) + 'px,0)';
    els.stage.classList.toggle('scrolled', row > 0);
    items.forEach(function (it, idx) { tiles[it.id].root.classList.toggle('above', Math.floor(idx / COLS) < row); });
    scheduleInfo(item);
  }

  // A brief tilt toward the direction of travel, then a spring back.
  function tilt(t, dir) {
    var rx = dir === 'up' ? 8 : dir === 'down' ? -8 : 0;
    var ry = dir === 'left' ? -9 : dir === 'right' ? 9 : 0;
    t.lift.style.setProperty('--rx', rx + 'deg');
    t.lift.style.setProperty('--ry', ry + 'deg');
    clearTimeout(t.tiltTimer);
    t.tiltTimer = setTimeout(function () {
      t.lift.style.setProperty('--rx', '0deg');
      t.lift.style.setProperty('--ry', '0deg');
    }, 150);
  }

  function nudge(dir) {
    var t = tiles[items[focus].id];
    t.nudge.className = 'tile-nudge';
    void t.nudge.offsetWidth; // restart the animation
    t.nudge.className = 'tile-nudge n-' + dir;
  }

  function nudgeTop() {
    els.settingsBtn.classList.remove('nudge');
    void els.settingsBtn.offsetWidth;
    els.settingsBtn.classList.add('nudge');
  }

  // Index the focus would move to, or -1 at an edge.
  function neighbor(dir, count) {
    var col = focus % COLS;
    var row = Math.floor(focus / COLS);
    var lastRow = Math.floor((count - 1) / COLS);
    if (dir === 'left') return col > 0 ? focus - 1 : -1;
    if (dir === 'right') return col < COLS - 1 && focus + 1 < count ? focus + 1 : -1;
    if (dir === 'up') return row > 0 ? focus - COLS : -1;
    if (dir === 'down') {
      if (focus + COLS < count) return focus + COLS;
      return row < lastRow ? count - 1 : -1;
    }
    return -1;
  }

  function focusTop() {
    mode = 'top';
    if (items[focus]) tiles[items[focus].id].root.classList.remove('focused');
    els.settingsBtn.classList.add('focused');
    scheduleInfo(settingsItem);
  }

  function leaveTop() {
    mode = 'grid';
    els.settingsBtn.classList.remove('focused');
    setFocus(focus, 'down');
  }

  // ---------- Info panel ----------
  function scheduleInfo(item) {
    clearTimeout(info.timer);
    info.timer = setTimeout(function () { showInfo(item); }, els.stage.classList.contains('fast') ? 200 : 40);
  }

  function showInfo(item) {
    if (info.shownId === item.id) return;
    info.shownId = item.id;
    els.infoBody.classList.add('swap');
    setTimeout(function () {
      if (info.shownId !== item.id) return;
      fillFace(els.infoArt, item, false);
      els.infoName.textContent = item.name;
      els.infoKind.textContent = item.kind || 'App';
      els.infoHint2.style.display = item.isSettings ? 'none' : '';
      els.infoBody.classList.remove('swap');
    }, 130);
  }

  // ---------- Actions ----------
  function activate(item) {
    var t = tiles[item.id];
    t.root.classList.add('pressed');
    setTimeout(function () { t.root.classList.remove('pressed'); }, 170);
    openApp(item);
  }

  // The tile grows to the middle of the screen and waits there while the
  // monitor starts the app, which can take several seconds.
  function openApp(item) {
    var name = item.name;
    if (mode !== 'grid') toast('Opening ' + name);
    else {
      var t = tiles[item.id];
      var face = els.openingFace;
      mode = 'opening';
      fillFace(face, item, false);
      if (t) {
        var i = items.indexOf(item);
        var x = GRID_LEFT + (i % COLS) * (TILE_W + GAP_X) + TILE_W / 2 - 960;
        var y = GRID_TOP + (Math.floor(i / COLS) - Math.floor(focus / COLS)) * ROW_PITCH + 52 - 500;
        face.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + (TILE_W * 1.13 / 504) + ')';
        void face.offsetWidth; // start from the tile
      }
      els.openingGlow.style.background = 'radial-gradient(closest-side, ' + item.color + ', rgba(0, 0, 0, 0))';
      els.openingText.textContent = 'Opening ' + name;
      els.opening.classList.add('on');
      face.style.transform = 'translate3d(0,0,0) scale(1)';
      clearTimeout(openingTimer);
      openingTimer = setTimeout(closeOpening, Platform.isTizen ? 16000 : 2200);
    }
    Platform.launch(item, function () { closeOpening(); toast('Couldn’t open ' + name); });
  }

  function closeOpening() {
    clearTimeout(openingTimer);
    els.opening.classList.remove('on');
    if (mode === 'opening') mode = 'grid';
  }

  function saveOrder() {
    prefs.order = items.map(function (it) { return it.id; });
    Platform.savePrefs(prefs);
    reportToBridge();
  }

  function hideApp(item) {
    prefs.hidden[item.id] = true;
    Platform.savePrefs(prefs);
    rebuild(true);
    reportToBridge();
    toast(item.name + ' is hidden. Settings can bring it back.');
  }

  function rebuild(keepFocusIndex) {
    var focusedId = items[focus] && items[focus].id;
    buildItems();
    render();
    var idx = -1;
    for (var i = 0; i < items.length; i++) if (items[i].id === focusedId) idx = i;
    if (idx === -1) idx = keepFocusIndex ? Math.min(focus, items.length - 1) : 0;
    focus = Math.max(0, idx);
    if (mode === 'grid' || mode === 'move') setFocus(focus, null);
  }

  // ---------- Context menu (hold OK / Play-Pause) ----------
  function openMenu(item) {
    mode = 'menu';
    menu.index = 0;
    menu.rows = [
      { label: 'Move', act: function () { closeMenu(); startMove(); } },
      { label: 'Move to the front', act: function () { closeMenu(); toFront(); } },
      { label: 'Hide from Home', act: function () { closeMenu(); hideApp(item); } },
      { label: 'Cancel', act: closeMenu }
    ];
    els.menuTitle.textContent = item.name;
    els.menuItems.innerHTML = '';
    menu.rows.forEach(function (r) {
      var row = el('div', 'row');
      row.textContent = r.label;
      els.menuItems.appendChild(row);
    });
    paintRows(els.menuItems, menu.index);
    els.scrim.classList.add('on');
    els.menu.classList.add('on');
  }

  function closeMenu() {
    mode = 'grid';
    els.menu.classList.remove('on');
    els.scrim.classList.remove('on');
  }

  function paintRows(container, index) {
    var rows = container.querySelectorAll('.row');
    for (var i = 0; i < rows.length; i++) rows[i].classList.toggle('focused', i === index);
  }

  // ---------- Arrange mode ----------
  function startMove() {
    mode = 'move';
    tiles[items[focus].id].root.classList.add('moving');
    banner('Use the arrows to move · OK when done');
  }

  function moveItem(dir) {
    var target = neighbor(dir, items.length);
    if (target === -1) { nudge(dir); return; }
    var moved = items.splice(focus, 1)[0];
    items.splice(target, 0, moved);
    layout();
    setFocus(target, dir);
  }

  function toFront() {
    items.unshift(items.splice(focus, 1)[0]);
    layout();
    setFocus(0, 'left');
    saveOrder();
  }

  function endMove() {
    mode = 'grid';
    tiles[items[focus].id].root.classList.remove('moving');
    banner('');
    saveOrder();
  }

  // ---------- Settings ----------
  function openSettings() {
    mode = 'settings';
    settingsState.index = 0;
    settingsState.sure = false;
    renderSettings();
    els.scrim.classList.add('on');
    els.settings.classList.add('on');
  }

  function closeSettings() {
    mode = 'top';
    els.settings.classList.remove('on');
    els.scrim.classList.remove('on');
  }

  function renderSettings() {
    var rows = [];
    rows.push({ label: 'Scene', value: SCENE_NAMES[prefs.scene] || SCENE_NAMES.auto, act: function () {
      var steps = ['auto'].concat(Scene.NAMES);
      prefs.scene = steps[(steps.indexOf(prefs.scene) + 1) % steps.length];
      Platform.savePrefs(prefs);
      showScene();
      renderSettings();
    } });
    rows.push({ label: 'Clock', value: uses24() ? '24-hour' : '12-hour', act: function () {
      prefs.clock24 = !uses24();
      Platform.savePrefs(prefs);
      paintClock();
      renderSettings();
    } });
    rows.push({ label: 'Phone remote', value: 'Show code', act: openLink });
    rows.push({ label: 'Other apps', value: prefs.showOthers ? 'Shown' : 'Hidden', act: function () {
      prefs.showOthers = !prefs.showOthers;
      Platform.savePrefs(prefs);
      rebuild(false);
      renderSettings();
    } });
    // For remotes that can't hold OK (e.g. the SmartThings phone app).
    rows.push({ label: 'Move or hide apps', value: '', act: function () {
      closeSettings();
      els.settingsBtn.classList.remove('focused');
      mode = 'pick';
      setFocus(focus, null);
      banner('Select an app and press OK · Back to cancel');
    } });
    rows.push({ label: 'Screensaver', value: prefs.saverMinutes ? 'After ' + prefs.saverMinutes + ' min' : 'Off', act: function () {
      var steps = [5, 10, 20, 0];
      prefs.saverMinutes = steps[(steps.indexOf(prefs.saverMinutes) + 1) % steps.length];
      Platform.savePrefs(prefs);
      resetIdle();
      renderSettings();
    } });
    rows.push({ label: 'Reset layout', value: settingsState.sure ? 'Press OK again' : '', danger: true, act: function () {
      if (!settingsState.sure) { settingsState.sure = true; renderSettings(); return; }
      settingsState.sure = false;
      prefs.order = [];
      prefs.hidden = {};
      Platform.savePrefs(prefs);
      rebuild(false);
      reportToBridge();
      renderSettings();
      toast('Home layout reset');
    } });

    var hidden = allApps.filter(function (a) { return prefs.hidden[a.id]; });
    if (hidden.length) {
      rows.push({ section: 'Hidden apps' });
      hidden.forEach(function (a) {
        rows.push({ label: a.name, value: 'Show', act: function () {
          delete prefs.hidden[a.id];
          Platform.savePrefs(prefs);
          rebuild(true);
          reportToBridge();
          renderSettings();
        } });
      });
    }
    rows.push({ section: '' });
    rows.push({ label: 'Done', value: '', act: closeSettings });

    settingsState.rows = rows.filter(function (r) { return r.section === undefined; });
    settingsState.index = clamp(settingsState.index, 0, settingsState.rows.length - 1);

    els.settingsRows.innerHTML = '';
    rows.forEach(function (r) {
      if (r.section !== undefined) {
        var s = el('div', 'section-label');
        s.textContent = r.section;
        els.settingsRows.appendChild(s);
        return;
      }
      var row = el('div', 'row' + (r.danger ? ' danger' : ''));
      row.appendChild(document.createTextNode(r.label));
      if (r.value) {
        var v = el('span', 'value');
        v.textContent = r.value;
        row.appendChild(v);
      }
      els.settingsRows.appendChild(row);
    });
    paintSettings();
  }

  function paintSettings() {
    paintRows(els.settingsRows, settingsState.index);
    var row = els.settingsRows.querySelectorAll('.row')[settingsState.index];
    var viewportH = els.settingsViewport.offsetHeight || 820;
    var shift = Math.max(0, (row ? row.offsetTop : 0) - viewportH + 200);
    els.settingsRows.style.transform = 'translate3d(0,' + (-shift) + 'px,0)';
  }

  // ---------- Phone remote: a code to scan ----------
  var linkTimer = null;
  function linkSays(text) {
    els.link.classList.add('off');
    els.linkText.textContent = text;
  }

  function openLink() {
    mode = 'link';
    els.settings.classList.remove('on');
    els.link.classList.add('on');
    // Until the bridge answers, say what is missing.
    if (bridge.refused()) linkRefused();
    else linkSays('Glass Remote isn’t answering. The code for your phone shows up here once it’s running.');
    bridge.wake();
    bridge.send({ type: 'link' });
  }

  function linkRefused() {
    linkSays('Glass Remote doesn’t know this monitor. Install Glass again to pair it.');
  }

  function showLink(msg) {
    if (mode !== 'link' || !msg.rows || !msg.rows.length) return;
    var n = msg.rows.length;
    var quiet = 3; // the white edge a camera needs
    var ctx = els.linkCode.getContext('2d');
    var px = 8;
    els.linkCode.width = els.linkCode.height = (n + quiet * 2) * px;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, els.linkCode.width, els.linkCode.width);
    ctx.fillStyle = '#0b0718';
    msg.rows.forEach(function (row, y) {
      for (var x = 0; x < n; x++) if (row.charAt(x) === '1') ctx.fillRect((x + quiet) * px, (y + quiet) * px, px, px);
    });
    els.link.classList.remove('off');
    els.linkText.textContent = 'On the same Wi-Fi, scan this or open';
    els.linkUrl.textContent = msg.url.replace('http://', '');
    els.linkDigits.textContent = msg.code.slice(0, 3) + ' ' + msg.code.slice(3);
    // A code runs out; as long as this is open, the next one takes its place.
    clearTimeout(linkTimer);
    linkTimer = setTimeout(function () { if (mode === 'link') bridge.send({ type: 'link' }); }, msg.lasts);
  }

  function closeLink() {
    clearTimeout(linkTimer);
    bridge.send({ type: 'unlink' });
    els.link.classList.remove('on');
    mode = 'settings';
    els.settings.classList.add('on');
  }

  // ---------- Toast / banner ----------
  function toast(text) {
    els.toast.textContent = text;
    els.toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.classList.remove('on'); }, 2200);
  }

  function banner(text) {
    if (text) els.banner.textContent = text;
    els.banner.classList.toggle('on', !!text);
  }

  // ---------- Clock, greeting, stars, screensaver ----------
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  // The monitor's own habit until someone chooses in Settings.
  function uses24() {
    if (prefs.clock24 !== null) return prefs.clock24;
    try { return !/[ap]\.?\s?m/i.test(new Date().toLocaleTimeString([], { hour: 'numeric' })); } catch (e) { return true; }
  }

  function timeText(d) {
    var h = d.getHours();
    return (uses24() ? pad2(h) : String(h % 12 || 12)) + ':' + pad2(d.getMinutes());
  }

  function dateText(d, opts, fallback) {
    try { return d.toLocaleDateString([], opts); } catch (e) { return fallback; }
  }

  function paintClock() {
    var d = new Date();
    var h = d.getHours();
    els.hello.textContent = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    els.today.textContent = dateText(d, { day: 'numeric', month: 'long' }, d.toDateString());
    els.clock.textContent = timeText(d);
    els.clockLabel.textContent = dateText(d, { weekday: 'long' }, '');
    els.saverTime.textContent = timeText(d);
    els.saverDate.textContent = dateText(d, { weekday: 'long', month: 'long', day: 'numeric' }, d.toDateString());
    paintSleep();
  }

  function tickClock() {
    paintClock();
    showScene();
    if (mode === 'saver' && new Date().getMinutes() % 3 === 0) moveSaverClock();
    setTimeout(tickClock, (60 - new Date().getSeconds()) * 1000 + 50);
  }

  // The phone's sleep timer, so nobody in the room is surprised by it.
  function paintSleep() {
    var left = sleep.at - now();
    els.sleepNote.textContent = left > 0 ? 'Turns off at ' + timeText(new Date(sleep.at)) : '';
    if (left > 0 && left < 65000 && !sleep.warned) {
      sleep.warned = true;
      toast('Turning off in a minute');
    }
  }

  // ---------- Scene: the time of day on the mountain ----------
  var SCENE_NAMES = { auto: 'Follows the day', dawn: 'Dawn', day: 'Day', dusk: 'Dusk', night: 'Night' };

  function wallFile(name) { return 'wallpapers/' + (name === 'dusk' ? 'default' : name) + '.jpg'; }

  function withImage(name, done) {
    var img = new Image();
    img.onload = img.onerror = done;
    img.src = wallFile(name);
  }

  function showScene() {
    var next = Scene.pick(prefs.scene);
    if (next === scene) return;
    var first = scene === null;
    scene = next;
    if (first) { els.wall.className = 'wall ' + next; Scene.paint(next); return; }
    withImage(next, function () {
      if (scene !== next) return; // changed again meanwhile
      clearTimeout(wallTimer);
      els.wallNext.className = 'wall ' + next;
      void els.wallNext.offsetWidth;
      els.wallNext.classList.add('on');
      Scene.paint(next);
      wallTimer = setTimeout(function () {
        els.wall.className = 'wall ' + next;
        els.wallNext.className = 'wall';
      }, 2500);
    });
    reportToBridge();
  }

  // A light star field in the upper sky: one element per layer, many
  // box-shadows, drawn once; the two layers twinkle with opacity only.
  function makeStars() {
    function field(count, seed) {
      var r = seed;
      function rnd() { r = (r * 9301 + 49297) % 233280; return r / 233280; }
      var out = [];
      for (var i = 0; i < count; i++) {
        var x = Math.round(rnd() * 1920);
        var y = Math.round(rnd() * rnd() * 430);
        var a = (0.35 + rnd() * 0.6).toFixed(2);
        out.push(x + 'px ' + y + 'px 0 ' + (rnd() < 0.12 ? '1px' : '0') + ' rgba(255,255,255,' + a + ')');
      }
      return out.join(',');
    }
    els.starsA.style.boxShadow = field(60, 7);
    els.starsB.style.boxShadow = field(50, 91);
  }

  function resetIdle() {
    clearTimeout(idleTimer);
    if (!prefs.saverMinutes) return;
    idleTimer = setTimeout(showSaver, prefs.saverMinutes * 60000);
  }

  function showSaver() {
    if ((mode !== 'grid' && mode !== 'top') || document.hidden) { resetIdle(); return; }
    els.saver.dataset.prev = mode;
    mode = 'saver';
    saver.scene = Scene.NAMES.indexOf(scene);
    els.saverA.className = 'wall on ' + scene;
    els.saverB.className = 'wall';
    saver.layer = 0;
    els.saver.classList.add('on');
    saver.timer = setInterval(nextSaverScene, 75000);
  }

  // Dawn, day, dusk, night: a slow walk through the day.
  function nextSaverScene() {
    saver.scene = (saver.scene + 1) % Scene.NAMES.length;
    var name = Scene.NAMES[saver.scene];
    withImage(name, function () {
      if (mode !== 'saver') return;
      saver.layer = 1 - saver.layer;
      var on = saver.layer ? els.saverB : els.saverA;
      var off = saver.layer ? els.saverA : els.saverB;
      on.className = 'wall ' + name;
      void on.offsetWidth;
      on.classList.add('on');
      off.classList.remove('on');
    });
  }

  function moveSaverClock() {
    els.saverClock.classList.add('away');
    setTimeout(function () {
      els.saverClock.style.transform = 'translate3d(' + Math.round(Math.random() * 1000) + 'px,' + -Math.round(Math.random() * 640) + 'px,0)';
      els.saverClock.classList.remove('away');
    }, 1300);
  }

  function hideSaver() {
    clearInterval(saver.timer);
    mode = els.saver.dataset.prev || 'grid';
    els.saver.classList.remove('on');
    resetIdle();
  }

  // ---------- Input ----------
  function goFast() {
    els.stage.classList.add('fast');
    clearTimeout(fastTimer);
    fastTimer = setTimeout(function () { els.stage.classList.remove('fast'); }, 260);
  }

  function onDirection(dir, isRepeat) {
    var t = now();
    if (t - lastMoveAt < MOVE_INTERVAL_MS) return;
    // Tizen does not always flag auto-repeat, so treat rapid steps as held.
    if (isRepeat || t - lastMoveAt < 220) goFast();
    lastMoveAt = t;

    if (mode === 'grid') {
      var next = neighbor(dir, items.length);
      if (next !== -1) setFocus(next, dir);
      else if (dir === 'up') focusTop();
      else nudge(dir);
    } else if (mode === 'pick') {
      var pickNext = neighbor(dir, items.length);
      if (pickNext !== -1) setFocus(pickNext, dir); else nudge(dir);
    } else if (mode === 'top') {
      if (dir === 'down') leaveTop(); else nudgeTop();
    } else if (mode === 'move') {
      moveItem(dir);
    } else if (mode === 'menu') {
      if (dir === 'up' || dir === 'down') {
        menu.index = clamp(menu.index + (dir === 'down' ? 1 : -1), 0, menu.rows.length - 1);
        paintRows(els.menuItems, menu.index);
      }
    } else if (mode === 'settings') {
      if (dir === 'up' || dir === 'down') {
        settingsState.index = clamp(settingsState.index + (dir === 'down' ? 1 : -1), 0, settingsState.rows.length - 1);
        if (settingsState.sure) { settingsState.sure = false; renderSettings(); } // moving away calls off the reset
        paintSettings();
      } else if (dir === 'right') {
        closeSettings();
      }
    }
  }

  function onOkShort() {
    if (mode === 'grid') activate(items[focus]);
    else if (mode === 'pick') { banner(''); openMenu(items[focus]); }
    else if (mode === 'top') openSettings();
    else if (mode === 'menu') menu.rows[menu.index].act();
    else if (mode === 'settings') settingsState.rows[settingsState.index].act();
    else if (mode === 'link') closeLink();
    else if (mode === 'move') endMove();
  }

  function onOkLong() {
    ok.longFired = true;
    if (mode === 'grid') openMenu(items[focus]);
  }

  function onBack() {
    if (mode === 'menu') closeMenu();
    else if (mode === 'settings') closeSettings();
    else if (mode === 'link') closeLink();
    else if (mode === 'move') endMove();
    else if (mode === 'pick') { banner(''); mode = 'grid'; }
    else if (mode === 'top') leaveTop();
    else if (mode === 'grid' && focus !== 0) setFocus(0, 'left');
  }

  function onPlayPause() {
    if (mode === 'grid') openMenu(items[focus]);
    else if (mode === 'move') endMove();
    else if (mode === 'menu') closeMenu();
  }

  function keyDown(code, isRepeat) {
    resetIdle();
    if (mode === 'saver') { hideSaver(); return true; }
    if (mode === 'opening') { closeOpening(); return true; }
    if (!items.length && mode === 'grid') {
      if (code === KEY.UP) { focusTop(); return true; }
      if (code === KEY.OK && !isRepeat) { loadApps(false); return true; }
      return false;
    }

    if (code === KEY.OK) {
      var t = now();
      // A gap in the auto-repeat stream means a keyup was lost: start over.
      if (ok.down && t - ok.last > 700) ok.down = false;
      ok.last = t;
      if (ok.down) return true;
      ok.down = true;
      ok.longFired = false;
      clearTimeout(ok.timer);
      ok.timer = setTimeout(onOkLong, LONG_PRESS_MS);
      return true;
    }
    var dir = DIR_BY_KEY[code];
    if (dir) { onDirection(dir, isRepeat); return true; }
    if (code === KEY.BACK || code === KEY.ESC || code === KEY.BACKSPACE) { onBack(); return true; }
    if (code === KEY.PLAY || code === KEY.PAUSE || code === KEY.PLAYPAUSE) { onPlayPause(); return true; }
    return false;
  }

  function keyUp(code) {
    if (code !== KEY.OK || !ok.down) return;
    clearTimeout(ok.timer);
    ok.down = false;
    if (!ok.longFired) onOkShort();
  }

  // Keys from the bridge's fake monitor (browser preview only).
  function remoteKey(name, cmd) {
    var code = SAMSUNG_KEYS[name];
    if (!code) return;
    if (cmd === 'Press') { keyDown(code, false); return; }
    if (cmd === 'Release') { keyUp(code); return; }
    keyDown(code, false);
    keyUp(code);
  }

  function remoteLaunch(appId) {
    if (appId === 'GlassHome1.Home') { toast('You’re already Home'); return; }
    var name = appId;
    (window.GLASS_CATALOG || []).forEach(function (c) { if (c.ids.indexOf(appId) !== -1) name = c.name; });
    toast('Monitor would open ' + name);
  }

  // ---------- Phone remote link (through the bridge) ----------
  function reportToBridge() {
    if (!bridge) return;
    bridge.send({
      type: 'screen',
      visible: !document.hidden,
      scene: scene,
      order: items.map(function (a) { return a.key; }).filter(Boolean),
      apps: allApps.filter(function (a) { return a.key; }).map(function (a) {
        return { key: a.key, id: a.id, name: a.name };
      })
    });
  }

  function onBridgeMessage(msg) {
    if (msg.type === 'link') { showLink(msg); return; }
    if (msg.type === 'refused') { if (mode === 'link') linkRefused(); return; }
    if (msg.type === 'paired' || msg.type === 'codeGone') {
      if (mode !== 'link') return;
      clearTimeout(linkTimer);
      linkSays(msg.type === 'paired' ? msg.name + ' is paired. You can use it now.'
        : 'Too many wrong codes were typed. Go back and open this again for a new one.');
      return;
    }
    if (msg.type === 'status') {
      sleep.at = msg.sleepIn ? now() + msg.sleepIn : 0;
      if (!msg.sleepIn || msg.sleepIn > 65000) sleep.warned = false;
      paintSleep();
      return;
    }
    if (msg.type !== 'launch' || !msg.key) return;
    var app = null;
    for (var i = 0; i < allApps.length; i++) if (allApps[i].key === msg.key) app = allApps[i];
    if (!app) { toast('That app isn’t installed on this monitor'); return; }
    if (mode === 'saver') hideSaver();
    openApp(app);
  }

  // ---------- Boot ----------
  function fitStage() {
    var s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    if (Platform.isTizen || Math.abs(s - 1) < 0.01) { els.stage.style.transform = ''; return; }
    var x = (window.innerWidth - 1920 * s) / 2;
    var y = (window.innerHeight - 1080 * s) / 2;
    els.stage.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + s + ')';
  }

  var shownIds = null; // ids of the app list currently on screen
  var loaded = false;  // the monitor has answered at least once

  function applyList(list, initial) {
    shownIds = list.map(function (a) { return a.id; }).join('|');
    list.forEach(function (a) { a.rawName = a.name; });
    allApps = dedupeByKey(list.map(enrich));
    rebuild(!initial);
    allApps.forEach(function (app) {
      analyzeIcon(app, function () { if (!app.art) refreshFaces(app); });
    });
  }

  function loadApps(first) {
    // Show the last known list straight away; the monitor's own list can take
    // several seconds to arrive and replaces it only if something changed.
    if (first) {
      var cached = Platform.cachedApps();
      if (cached.length) applyList(cached, true);
    }
    Platform.getApps(function (list) {
      loaded = true;
      var ids = list.map(function (a) { return a.id; }).join('|');
      if (ids !== shownIds || !items.length) applyList(list, shownIds === null);
      reportToBridge();
    });
  }

  function init() {
    ['stage', 'wall', 'wallNext', 'grid', 'empty', 'sleepNote', 'starsA', 'starsB', 'hello', 'today', 'settingsBtn', 'clock', 'clockLabel',
      'info', 'infoBody', 'infoArt', 'infoName', 'infoKind', 'infoHint2',
      'scrim', 'menu', 'menuTitle', 'menuItems', 'settings', 'settingsViewport', 'settingsRows',
      'link', 'linkCode', 'linkText', 'linkUrl', 'linkStep', 'linkDigits', 'opening', 'openingGlow', 'openingFace', 'openingText',
      'banner', 'toast', 'saver', 'saverA', 'saverB', 'saverClock', 'saverTime', 'saverDate'].forEach(function (id) {
      els[id] = $(id);
    });

    fitStage();
    window.addEventListener('resize', fitStage);
    Platform.registerKeys();
    makeStars();
    tickClock();
    resetIdle();

    document.addEventListener('keydown', function (e) {
      if (keyDown(e.keyCode, e.repeat)) e.preventDefault();
    }, true);
    document.addEventListener('keyup', function (e) {
      keyUp(e.keyCode);
    }, true);

    // Back from Netflix etc.: pick up new apps, clear any half-finished press.
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (bridge) bridge.send({ type: 'screen', visible: false });
        return;
      }
      ok.down = false;
      clearTimeout(ok.timer);
      closeOpening();
      paintClock();
      showScene();
      if (mode === 'saver') hideSaver();
      resetIdle();
      if (bridge) { bridge.wake(); reportToBridge(); }
      loadApps(false);
    });

    bridge = Platform.connectBridge(onBridgeMessage);
    bridge.onOpen(function () {
      reportToBridge();
      if (mode === 'link') bridge.send({ type: 'link' });
    });
    Platform.connectDevScreen(remoteKey, remoteLaunch);
    loadApps(true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
