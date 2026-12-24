'use strict';
/* Small JSON files: which monitor to use and its pairing token, and the paired devices. */
const fs = require('fs');
const path = require('path');

const DIR = process.env.GLASS_DATA || path.join(__dirname, 'data');

function load(name = 'config') {
  try {
    return JSON.parse(fs.readFileSync(path.join(DIR, `${name}.json`), 'utf8'));
  } catch {
    return {};
  }
}

/** Written beside the old file and swapped in, so a power cut never leaves half a file. */
function write(file, text) {
  fs.mkdirSync(DIR, { recursive: true });
  const to = path.join(DIR, file);
  fs.writeFileSync(`${to}.new`, text, { mode: 0o600 });
  fs.renameSync(`${to}.new`, to);
}

function save(data, name = 'config') {
  write(`${name}.json`, JSON.stringify(data, null, 2));
}

module.exports = { load, save, write, DIR };
