// Generates the placeholder toolbar icons (extension/icons/icon-{16,48,128}.png).
// Run: node scripts/make-icons.js   (no dependencies; Node 22+)
// Design: a blue rounded square with a white target ring and centre dot.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const BLUE = [37, 99, 235];
const WHITE = [255, 255, 255];

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x + 0.5, y + 0.5, size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function pixel(x, y, size) {
  const c = size / 2;
  const radius = size * 0.2; // corner radius of the square
  // Rounded-square mask.
  const qx = Math.max(Math.abs(x - c) - (c - radius), 0);
  const qy = Math.max(Math.abs(y - c) - (c - radius), 0);
  if (Math.hypot(qx, qy) > radius) return [0, 0, 0, 0];
  const d = Math.hypot(x - c, y - c);
  const ring = Math.abs(d - size * 0.3) < size * 0.07;
  const dot = d < size * 0.11;
  return [...(ring || dot ? WHITE : BLUE), 255];
}

const outDir = new URL('../extension/icons/', import.meta.url);
mkdirSync(outDir, { recursive: true });
for (const size of [16, 48, 128]) {
  writeFileSync(new URL(`icon-${size}.png`, outDir), png(size, pixel));
}
console.log('wrote extension/icons/icon-{16,48,128}.png');
