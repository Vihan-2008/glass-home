#!/usr/bin/env node
'use strict';
/*
 * Pair and remove devices, on the computer the bridge runs on:
 *
 *   node bridge/devices.js pair               a code for a phone
 *   node bridge/devices.js pair --screen      a code for tools/install-on-monitor.ps1
 *   node bridge/devices.js pair --assistant   a code for a program that sends commands
 *   node bridge/devices.js pair --token       a phone's key itself, to paste where the code goes
 *   node bridge/devices.js list
 *   node bridge/devices.js remove <id> | --all
 *
 * Add --port if the bridge doesn't use 8800, and --demo for the pretend monitor's bridge.
 */
const fs = require('fs');
const path = require('path');
const { DIR } = require('./store');

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const port = Number(has('--port') ? argv[argv.indexOf('--port') + 1] : process.env.PORT || 8800);

async function ask(body) {
  let key;
  try { key = fs.readFileSync(path.join(DIR, has('--demo') ? 'demo-admin.key' : 'admin.key'), 'utf8').trim(); } catch { throw new Error('Start the bridge first.'); }
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}/api/admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
  } catch { throw new Error(`The bridge isn't answering on port ${port}.`); }
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(answer.message || `The bridge refused (${res.status}).`);
  return answer;
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

async function main() {
  const [what, id] = argv;
  if (what === 'pair') {
    const role = has('--screen') ? 'screen' : has('--assistant') ? 'assistant' : 'phone';
    const { code, token } = await ask({ do: 'pair', role, token: has('--token') });
    console.log(token || `${code}   works once, for 5 minutes`);
  } else if (what === 'list') {
    const { devices } = await ask({ do: 'list' });
    for (const d of devices) console.log(`${d.id}  ${d.role.padEnd(9)}  ${d.name}  (paired ${day(d.added)}, last used ${day(d.seen)})`);
    if (!devices.length) console.log('Nothing is paired.');
  } else if (what === 'remove' && id) {
    const { removed } = await ask({ do: 'remove', id: has('--all') ? '*' : id });
    console.log(removed ? `Removed ${removed}.` : 'No such device.');
  } else {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].split('\n').slice(3).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
    process.exitCode = 1;
  }
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; });
