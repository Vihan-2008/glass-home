'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Scene = require('../../launcher/js/scene.js');
const { SamsungTV } = require('../samsung-tv');

test('the scene follows the clock', () => {
  assert.deepEqual([0, 4, 5, 8, 9, 16, 17, 19, 20, 23].map(Scene.byHour),
    ['night', 'night', 'dawn', 'dawn', 'day', 'day', 'dusk', 'dusk', 'night', 'night']);
});

test('a picked scene stays; anything else falls back to the clock', () => {
  assert.equal(Scene.pick('dusk'), 'dusk');
  assert.ok(Scene.NAMES.includes(Scene.pick('auto')));
  assert.ok(Scene.NAMES.includes(Scene.pick(undefined)));
});

function monitor(info) {
  const tv = new SamsungTV({ host: '127.0.0.1', wsPort: 1, name: 'test' });
  tv.keys = [];
  tv.sendKey = (key) => tv.keys.push(key);
  tv.refreshInfo = async () => { if (!info) throw new Error('unreachable'); return info; };
  return tv;
}

test('the sleep timer turns off a monitor that is on', async () => {
  const tv = monitor({ power: 'on' });
  assert.equal(await tv.turnOff(), true);
  assert.deepEqual(tv.keys, ['KEY_POWER']);
});

test('the sleep timer never turns on a monitor that is off', async () => {
  for (const info of [{ power: 'standby' }, null]) {
    const tv = monitor(info);
    assert.equal(await tv.turnOff(), false);
    assert.deepEqual(tv.keys, []);
  }
});
