#!/usr/bin/env node
'use strict';
/*
 * Draws the app icons (monitor launcher + phone remote) as PNGs with no
 * dependencies: shapes are rendered from signed-distance functions with
 * anti-aliasing, then PNG-encoded with zlib.
 *   node tools/make-icons.js
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');

// ---------- PNG encoding ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- Shapes ----------
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;

/** Signed distance to a rounded rectangle centred at (cx, cy). */
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function blend(dst, src, a) {
  return [lerp(dst[0], src[0], a), lerp(dst[1], src[1], a), lerp(dst[2], src[2], a)];
}

/**
 * The icon: a glassy dark tile with a soft blue-violet glow and a white
 * rounded "screen" outline on a short stand.
 */
function drawIcon(size, { width = size, height = size } = {}) {
  const buf = Buffer.alloc(width * height * 4);
  const s = Math.min(width, height);
  const cx = width / 2;
  const cy = height / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const ny = py / height;
      // Background: vertical graphite gradient + two colour glows.
      let c = [lerp(44, 8, ny), lerp(44, 8, ny), lerp(50, 12, ny)];
      const g1 = clamp01(1 - Math.hypot((px - width * 0.3) / (s * 0.75), (py - height * 0.05) / (s * 0.6)));
      const g2 = clamp01(1 - Math.hypot((px - width * 0.85) / (s * 0.7), (py - height * 0.95) / (s * 0.55)));
      c = blend(c, [10, 132, 255], g1 * g1 * 0.55);
      c = blend(c, [191, 90, 242], g2 * g2 * 0.45);

      // Screen outline.
      const sw = s * 0.30;
      const sh = s * 0.19;
      const scy = cy - s * 0.04;
      const d = sdRoundRect(px, py, cx, scy, sw, sh, s * 0.06);
      const stroke = s * 0.045;
      const ring = clamp01(stroke / 2 - Math.abs(d) + 0.5);
      // Glassy fill inside the screen.
      const inside = clamp01(0.5 - d);
      c = blend(c, [255, 255, 255], inside * 0.08 * (1 - (py - (scy - sh)) / (2 * sh)));
      c = blend(c, [255, 255, 255], ring);

      // Stand.
      const stand = sdRoundRect(px, py, cx, scy + sh + s * 0.11, s * 0.12, s * 0.022, s * 0.022);
      c = blend(c, [255, 255, 255], clamp01(0.5 - stand) * 0.92);

      const i = (y * width + x) * 4;
      buf[i] = Math.round(c[0]);
      buf[i + 1] = Math.round(c[1]);
      buf[i + 2] = Math.round(c[2]);
      buf[i + 3] = 255;
    }
  }
  return encodePng(width, height, buf);
}

const outputs = [
  ['launcher/icon.png', 512],
  ['remote/icons/icon-180.png', 180],
  ['remote/icons/icon-192.png', 192],
  ['remote/icons/icon-512.png', 512],
];

for (const [rel, size] of outputs) {
  const file = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, drawIcon(size));
  console.log(`wrote ${rel} (${size}x${size})`);
}
