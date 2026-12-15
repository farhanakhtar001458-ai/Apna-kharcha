/* ==========================================================================
   Smart Class — PWA icon generator (zero dependencies).
   Renders a Liquid Glass style app icon (aurora gradient pane + clock) straight
   into PNG using only node:zlib.  Run: npm run icons
   ========================================================================== */

import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, 'icons');

/* ------------------------------ PNG encoder ------------------------------ */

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
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePNG(size, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter: none
    rgba.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/* -------------------------------- raster --------------------------------- */

function makeCanvas(size) {
  const buf = Buffer.alloc(size * size * 4);
  return { size, buf };
}

function blend(cv, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= cv.size || y >= cv.size || a <= 0) return;
  const i = (y * cv.size + x) * 4;
  const na = Math.min(1, a);
  const da = cv.buf[i + 3] / 255;
  const outA = na + da * (1 - na);
  if (outA <= 0) return;
  cv.buf[i] = Math.round((r * na + cv.buf[i] * da * (1 - na)) / outA);
  cv.buf[i + 1] = Math.round((g * na + cv.buf[i + 1] * da * (1 - na)) / outA);
  cv.buf[i + 2] = Math.round((b * na + cv.buf[i + 2] * da * (1 - na)) / outA);
  cv.buf[i + 3] = Math.round(outA * 255);
}

function lerp(a, b, t) { return a + (b - a) * t; }

function gradientAt(t, stops) {
  t = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const k = (t - t0) / (t1 - t0 || 1);
      return [lerp(c0[0], c1[0], k), lerp(c0[1], c1[1], k), lerp(c0[2], c1[2], k)];
    }
  }
  return stops[stops.length - 1][1];
}

const STOPS = [
  [0.0, [106, 169, 255]],
  [0.5, [167, 123, 255]],
  [1.0, [88, 232, 204]],
];

function fillRoundedRect(cv, { x, y, w, h, r, stops, alpha = 1, angle = 0.7071, corners = 'all', fadeY = false }) {
  const x2 = x + w, y2 = y + h;
  for (let py = Math.floor(y); py < Math.ceil(y2); py++) {
    const ramp = fadeY ? Math.pow(1 - (py - y) / Math.max(1, h), 1.6) : 1;
    if (ramp <= 0.003) continue;
    for (let px = Math.floor(x); px < Math.ceil(x2); px++) {
      let cx = Math.max(x + r, Math.min(px + 0.5, x2 - r));
      let cy = Math.max(y + r, Math.min(py + 0.5, y2 - r));
      if (corners === 'top' && py + 0.5 > y + h / 2) cy = py + 0.5;
      const dx = px + 0.5 - cx, dy = py + 0.5 - cy;
      if (dx * dx + dy * dy > r * r) continue;
      const t = ((px - x) * angle + (py - y) * (1 - angle)) / Math.max(1, (w + h) / 2);
      const [cr, cg, cb] = gradientAt(t, stops);
      blend(cv, px, py, cr, cg, cb, alpha * ramp);
    }
  }
}

function strokeCircle(cv, cx, cy, radius, width, color, alpha = 1) {
  const inner = radius - width / 2, outer = radius + width / 2;
  const min = Math.floor(cx - outer - 1), max = Math.ceil(cx + outer + 1);
  const miny = Math.floor(cy - outer - 1), maxy = Math.ceil(cy + outer + 1);
  for (let py = miny; py <= maxy; py++) {
    for (let px = min; px <= max; px++) {
      const d = Math.hypot(px + 0.5 - cx, py + 0.5 - cy);
      if (d >= inner && d <= outer) {
        const edge = Math.min(1, (outer - d), (d - inner)) * 2;
        blend(cv, px, py, color[0], color[1], color[2], alpha * Math.min(1, edge));
      }
    }
  }
}

function strokeLine(cv, x1, y1, x2, y2, width, color, alpha = 1) {
  const min = Math.floor(Math.min(x1, x2) - width), max = Math.ceil(Math.max(x1, x2) + width);
  const miny = Math.floor(Math.min(y1, y2) - width), maxy = Math.ceil(Math.max(y1, y2) + width);
  const vx = x2 - x1, vy = y2 - y1;
  const len2 = vx * vx + vy * vy || 1;
  for (let py = miny; py <= maxy; py++) {
    for (let px = min; px <= max; px++) {
      const wx = px + 0.5 - x1, wy = py + 0.5 - y1;
      let t = (wx * vx + wy * vy) / len2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(wx - t * vx, wy - t * vy);
      if (d <= width / 2) {
        const edge = Math.min(1, (width / 2 - d) * 2);
        blend(cv, px, py, color[0], color[1], color[2], alpha * edge);
      }
    }
  }
}

function fillCircle(cv, cx, cy, radius, color, alpha = 1) {
  for (let py = Math.floor(cy - radius); py <= Math.ceil(cy + radius); py++) {
    for (let px = Math.floor(cx - radius); px <= Math.ceil(cx + radius); px++) {
      if (Math.hypot(px + 0.5 - cx, py + 0.5 - cy) <= radius) blend(cv, px, py, color[0], color[1], color[2], alpha);
    }
  }
}

/* -------------------------------- icon ----------------------------------- */

function renderIcon(size, { maskable = false } = {}) {
  const cv = makeCanvas(size);
  const s = size;
  const pad = maskable ? 0 : s * 0.045;
  const radius = maskable ? s * 0.0 : s * 0.235;

  fillRoundedRect(cv, {
    x: pad, y: pad, w: s - pad * 2, h: s - pad * 2,
    r: radius, stops: STOPS,
  });

  // glass sheen — top-left highlight (fades downward, square bottom edge)
  fillRoundedRect(cv, {
    x: pad, y: pad, w: s - pad * 2, h: (s - pad * 2) * 0.55,
    r: radius || 1,
    stops: [[0, [255, 255, 255]], [1, [255, 255, 255]]],
    alpha: 0.26, angle: 0.3, corners: 'top', fadeY: true,
  });

  const cx = s / 2, cy = s / 2;
  const R = s * (maskable ? 0.26 : 0.29);
  const w = Math.max(3, s * 0.055);

  // soft outer glow ring
  strokeCircle(cv, cx, cy, R + w * 0.9, w * 0.8, [255, 255, 255], 0.22);
  // main clock ring
  strokeCircle(cv, cx, cy, R, w, [255, 255, 255], 0.96);
  // hands
  strokeLine(cv, cx, cy, cx, cy - R * 0.58, w * 0.92, [255, 255, 255], 0.98);
  strokeLine(cv, cx, cy, cx + R * 0.46, cy + R * 0.24, w * 0.92, [255, 255, 255], 0.98);
  // center pin
  fillCircle(cv, cx, cy, w * 0.7, [255, 255, 255], 1);

  // sparkle top-left
  const sx = s * 0.26, sy = s * 0.24, sr = s * 0.045;
  fillCircle(cv, sx, sy, sr, [255, 255, 255], 0.9);
  strokeLine(cv, sx - sr * 2.4, sy, sx + sr * 2.4, sy, sr * 0.7, [255, 255, 255], 0.75);
  strokeLine(cv, sx, sy - sr * 2.4, sx, sy + sr * 2.4, sr * 0.7, [255, 255, 255], 0.75);

  return encodePNG(s, cv.buf);
}

/* -------------------------------- main ----------------------------------- */

fs.mkdirSync(OUT, { recursive: true });
const jobs = [
  ['icon-192.png', renderIcon(192)],
  ['icon-512.png', renderIcon(512)],
  ['icon-maskable-512.png', renderIcon(512, { maskable: true })],
];
for (const [name, buf] of jobs) {
  fs.writeFileSync(path.join(OUT, name), buf);
  console.log(`wrote icons/${name} (${buf.length} bytes)`);
}
