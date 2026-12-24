'use strict';
/*
 * Who may use the bridge. Nobody, until they are paired: a short code, shown on the monitor, on a paired phone or by
 * bridge/devices.js, is exchanged once for a long random key. Only a fingerprint of each key is kept here.
 *
 * The role is decided when the code is made. Whoever types it in can only ask for less: a program may use a phone's
 * code to become an assistant, never the other way round.
 *   phone      the remote: everything
 *   screen     Glass on the monitor: says what it shows, and may ask for a phone's code
 *   assistant  a program: the fixed commands of /api/command, nothing else
 */
const crypto = require('crypto');

const ROLES = ['phone', 'screen', 'assistant'];
const CODE_MS = 5 * 60 * 1000;
const TRIES = 10; // for one code, from everybody together
const TRIES_EACH = 3; // from one address
const SEEN_MS = 60 * 60 * 1000;

const fingerprint = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');
const cleanName = (name, role) => String(name || '').replace(/[^\p{L}\p{N}\p{P}\p{Zs}]/gu, '').trim().slice(0, 40) || role;

function createAuth({ load, save, now = Date.now }) {
  const kept = load();
  // A missing or damaged file means nobody is paired, never that everybody is let in.
  const devices = (Array.isArray(kept && kept.devices) ? kept.devices : [])
    .filter((d) => d && ROLES.includes(d.role) && /^[0-9a-f]{64}$/.test(d.key) && d.id);
  let live = null; // the one code that works now

  const store = () => save({ devices });
  // "iPhone", then "iPhone 2": two of a kind can be told apart when one has to go.
  const ownName = (name) => {
    let one = name;
    for (let n = 2; devices.some((d) => d.name === one); n++) one = `${name} ${n}`;
    return one;
  };
  const shown = ({ id, name, role, added, seen }) => ({ id, name, role, added, seen });

  return {
    /** A new code replaces the one before. `owner` is told what became of it. */
    makeCode(role, owner = null) {
      if (!ROLES.includes(role)) throw new Error('unknown role');
      const code = String(crypto.randomInt(1e6)).padStart(6, '0');
      live = { code, role, owner, until: now() + CODE_MS, tries: 0, each: new Map() };
      return { code, until: live.until };
    },

    /** Whoever showed the code has stopped showing it. */
    dropCode(owner) {
      if (live && live.owner === owner) live = null;
    },

    /** The new device and its key, or null. Never says why not. */
    exchange(code, name, address, wanted) {
      const c = live;
      if (!c || now() >= c.until) return null;
      const mine = c.each.get(address) || 0;
      if (mine >= TRIES_EACH) return null;
      if (String(code) !== c.code) {
        c.each.set(address, mine + 1);
        c.tries += 1;
        if (c.tries >= TRIES) {
          live = null;
          if (c.owner && c.owner.onCodeGone) c.owner.onCodeGone();
        }
        return null;
      }
      live = null;
      const made = this.add(c.role === 'phone' && wanted === 'assistant' ? wanted : c.role, name);
      if (c.owner && c.owner.onCodeUsed) c.owner.onCodeUsed(made.device, address);
      return made;
    },

    add(role, name) {
      if (!ROLES.includes(role)) throw new Error('unknown role');
      const token = crypto.randomBytes(32).toString('base64url');
      const device = { id: crypto.randomBytes(4).toString('hex'), name: ownName(cleanName(name, role)), role, key: fingerprint(token), added: now(), seen: now() };
      devices.push(device);
      store();
      return { token, device: shown(device) };
    },

    check(token) {
      if (typeof token !== 'string' || token.length < 40 || token.length > 64) return null;
      const key = fingerprint(token);
      const device = devices.find((d) => d.key === key);
      if (!device) return null;
      if (now() - device.seen > SEEN_MS) {
        device.seen = now();
        store();
      }
      return shown(device);
    },

    list: () => devices.map(shown),

    remove(id) {
      const i = devices.findIndex((d) => d.id === id);
      if (i < 0) return false;
      devices.splice(i, 1);
      store();
      return true;
    },
  };
}

module.exports = { createAuth, CODE_MS, TRIES, TRIES_EACH };
