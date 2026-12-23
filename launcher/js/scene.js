/*
 * The four times of day the mountain can be shown in. Loaded in the head, before
 * the first paint, by both Glass (launcher/) and the phone remote (remote/), so
 * neither ever flashes the wrong sky. ES5 for older Tizen web engines.
 */
(function (root) {
  'use strict';

  var NAMES = ['dawn', 'day', 'dusk', 'night'];

  function byHour(h) { return h < 5 ? 'night' : h < 9 ? 'dawn' : h < 17 ? 'day' : h < 20 ? 'dusk' : 'night'; }

  /** The scene to show: the one picked in Settings, or the one that fits the time. */
  function pick(choice) { return NAMES.indexOf(choice) !== -1 ? choice : byHour(new Date().getHours()); }

  function paint(name) {
    var el = document.documentElement;
    el.className = el.className.replace(/\bs-\w+/g, '').trim();
    el.className += (el.className ? ' ' : '') + 's-' + name;
  }

  var api = { NAMES: NAMES, byHour: byHour, pick: pick, paint: paint };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  root.Scene = api;
  var saved = null;
  try { saved = JSON.parse(localStorage.getItem('glass.prefs.v1') || '{}').scene; } catch (e) { /* the sky follows the clock */ }
  paint(pick(saved));
})(this);
