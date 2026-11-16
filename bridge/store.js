'use strict';
/* Tiny JSON settings file: which monitor to use and its pairing token. */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'data');

function load(name = 'config') {
  try {
    return JSON.parse(fs.readFileSync(path.join(DIR, `${name}.json`), 'utf8'));
  } catch {
    return {};
  }
}

function save(data, name = 'config') {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, `${name}.json`), JSON.stringify(data, null, 2));
}

module.exports = { load, save };
