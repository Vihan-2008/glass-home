/*
 * Platform layer: talks to Tizen when running on the monitor, and falls back
 * to a demo app list in a normal browser so the UI can be previewed on a PC.
 * ES5 only - older Smart Monitors ship a Chromium 69-era web engine.
 */
var Platform = (function () {
  'use strict';

  var isTizen = typeof window.tizen !== 'undefined' && !!window.tizen.application;
  var PREFS_KEY = 'glass.prefs.v1';
  var APPS_KEY = 'glass.apps.v2'; // last app list, so tiles appear instantly at start
  // Helper entries the monitor lists next to real apps, often with the same
  // name: e.g. "com.samsung.tv.aria-dummy" (named "Apple TV") and
  // "rJeHak5zRg.SpotifyService". Launching them does nothing.
  var HELPER_ID = /dummy|service|engine|widget/i;
  var STORE_APP_ID = /^[A-Za-z0-9]{10}\.[A-Za-z0-9_\-]+$/; // store + sideloaded apps

  // Browser preview: your Home apps plus two extras to show "Other apps".
  var DEMO_KEYS = (window.GLASS_HOME_APPS || []).concat(['disney', 'zee5']);

  function selfId() {
    try { return tizen.application.getCurrentApplication().appInfo.id; } catch (e) { return ''; }
  }

  function toFileUrl(p) {
    if (!p) return '';
    if (/^[a-z]+:/i.test(p)) return p;
    return 'file://' + p;
  }

  function demoApps() {
    var byKey = {};
    GLASS_CATALOG.forEach(function (c) { byKey[c.key] = c; });
    return DEMO_KEYS.map(function (k) {
      var c = byKey[k];
      return { id: 'demo.' + k, name: c.name, icon: '', builtIn: false };
    });
  }

  function getApps(cb) {
    if (!isTizen) { setTimeout(function () { cb(demoApps()); }, 0); return; }
    var me = selfId();
    try {
      tizen.application.getAppsInfo(function (infos) {
        var seen = {};
        var list = [];
        for (var i = 0; i < infos.length; i++) {
          var a = infos[i];
          if (!a || !a.id || a.id === me) continue;
          if (a.show === false || !a.name || !a.iconPath) continue;
          if (HELPER_ID.test(a.id)) continue;
          if (a.categories && a.categories.join(' ').indexOf('category/service') !== -1) continue;
          var nameKey = a.name.toLowerCase();
          if (seen[nameKey]) continue;
          seen[nameKey] = true;
          list.push({ id: a.id, name: a.name, icon: toFileUrl(a.iconPath), builtIn: !STORE_APP_ID.test(a.id) });
        }
        try { localStorage.setItem(APPS_KEY, JSON.stringify(list)); } catch (e) { /* ignore */ }
        cb(list);
      }, function () { cb([]); });
    } catch (e) {
      cb([]);
    }
  }

  // Fallback for apps tizen.application.launch refuses: the monitor's own
  // REST endpoint, using the Samsung store ID from the catalog.
  function restLaunch(app, onError) {
    var id = app.storeIds && app.storeIds[0];
    if (!id) { onError(); return; }
    var xhr = new XMLHttpRequest();
    xhr.open('POST', 'http://127.0.0.1:8001/api/v2/applications/' + encodeURIComponent(id));
    // Apple TV and Spotify take several seconds to answer while they start.
    xhr.timeout = 15000;
    xhr.onload = function () { if (xhr.status >= 300) onError(); };
    xhr.onerror = function () { onError(); };
    xhr.send();
  }

  // The monitor takes several seconds to list apps; show the last list meanwhile.
  function cachedApps() {
    if (!isTizen) return [];
    try {
      var list = JSON.parse(localStorage.getItem(APPS_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function launch(app, onError) {
    onError = onError || function () {};
    if (!isTizen) return; // demo: the UI shows its own "Opening…" screen
    try {
      tizen.application.launch(app.id, function () {}, function () { restLaunch(app, onError); });
    } catch (e) {
      restLaunch(app, onError);
    }
  }

  function registerKeys() {
    if (!isTizen || !window.tizen.tvinputdevice) return;
    var wanted = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop'];
    for (var i = 0; i < wanted.length; i++) {
      try { tizen.tvinputdevice.registerKey(wanted[i]); } catch (e) { /* key not on this remote */ }
    }
  }

  function loadPrefs(defaults) {
    var out = {};
    var k;
    for (k in defaults) out[k] = defaults[k];
    try {
      var saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
      for (k in saved) out[k] = saved[k];
    } catch (e) { /* storage unavailable - use defaults */ }
    return out;
  }

  function savePrefs(prefs) {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) { /* ignore */ }
  }

  // Development only: lets the bridge's fake monitor drive this page in a
  // browser (?screen=ws://host:8001/screen). Unused on the real monitor.
  function connectDevScreen(onKey, onLaunch) {
    var m = /[?&]screen=([^&]+)/.exec(location.search);
    if (!m || typeof WebSocket === 'undefined') return;
    var url = decodeURIComponent(m[1]);
    (function open() {
      var ws = new WebSocket(url);
      ws.onmessage = function (ev) {
        var msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (msg.type === 'key') onKey(msg.key, msg.cmd);
        if (msg.type === 'launch') onLaunch(msg.appId);
      };
      ws.onclose = function () { setTimeout(open, 1500); };
    })();
  }

  // Optional link to the bridge (address written into js/bridge-config.js
  // by tools/install-on-monitor.ps1, or ?bridge=ws://... in a browser). Lets
  // the phone remote open apps whose Samsung store ID isn't published.
  function connectBridge(onMessage) {
    var m = /[?&]bridge=([^&]+)/.exec(location.search);
    var url = m ? decodeURIComponent(m[1]) : (window.GLASS_BRIDGE_URL || '');
    var ws = null;
    var retry = 2000;
    var timer = null;
    var onOpen = null;
    var welcome = false; // the bridge knows this key
    var key = /[?&]token=([^&]+)/.exec(isTizen ? '' : location.search);
    var token = key ? decodeURIComponent(key[1]) : (window.GLASS_BRIDGE_TOKEN || '');
    if (!url || typeof WebSocket === 'undefined') return { send: function () { return false; }, onOpen: function () {}, wake: function () {}, refused: function () { return false; } };

    var refused = false;
    function open() {
      clearTimeout(timer);
      if (ws && ws.readyState <= 1) return;
      try { ws = new WebSocket(url); } catch (e) { return; }
      ws.onopen = function () { ws.send(JSON.stringify({ type: 'auth', token: token })); };
      ws.onmessage = function (ev) {
        var msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (msg.type === 'welcome') {
          retry = 2000;
          welcome = true;
          refused = false;
          if (onOpen) onOpen();
          return;
        }
        onMessage(msg);
      };
      ws.onclose = function (ev) {
        ws = null;
        welcome = false;
        refused = ev.code === 4401 || ev.code === 4403;
        if (refused) { onMessage({ type: 'refused' }); retry = 60000; }
        timer = setTimeout(open, retry);
        retry = refused ? 2000 : Math.min(retry * 2, 10000);
      };
    }
    open();
    return {
      // True if it went out.
      send: function (obj) {
        if (!welcome || !ws || ws.readyState !== 1) return false;
        ws.send(JSON.stringify(obj));
        return true;
      },
      onOpen: function (fn) { onOpen = fn; if (welcome) fn(); },
      wake: function () { retry = 2000; open(); },
      refused: function () { return refused; }
    };
  }

  return {
    isTizen: isTizen,
    getApps: getApps,
    cachedApps: cachedApps,
    launch: launch,
    registerKeys: registerKeys,
    loadPrefs: loadPrefs,
    savePrefs: savePrefs,
    connectDevScreen: connectDevScreen,
    connectBridge: connectBridge
  };
})();
