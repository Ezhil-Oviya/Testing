import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createSightMatePng(size, maskable = false) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;
  const outerR = size * (maskable ? 0.34 : 0.42);
  const innerR = size * (maskable ? 0.16 : 0.2);
  const pupilR = size * (maskable ? 0.07 : 0.09);

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter none

    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      // Default high-contrast deep navy background (#0B1220)
      let r = 11;
      let g = 18;
      let b = 32;
      const a = 255;

      if (!maskable) {
        // Rounded square feel via subtle border ring
        const edgeDist = Math.max(Math.abs(dx), Math.abs(dy));
        if (edgeDist > size * 0.47) {
          r = 250;
          g = 204;
          b = 21; // High-contrast yellow accent border (#FACC15)
        }
      }

      // Stylized high-contrast eye emblem: outer yellow almond/ring, navy iris, bright cyan/white pupil
      const eyeY = dy * 1.45;
      const eyeDist = Math.hypot(dx, eyeY);
      if (eyeDist <= outerR && eyeDist >= outerR - size * 0.055) {
        r = 250;
        g = 204;
        b = 21; // #FACC15
      } else if (dist <= innerR && dist >= pupilR) {
        r = 56;
        g = 189;
        b = 248; // #38BDF8
      } else if (dist < pupilR) {
        r = 255;
        g = 255;
        b = 255;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = path.resolve('public', 'icons');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon-192.png'), createSightMatePng(192, false));
fs.writeFileSync(path.join(outDir, 'icon-512.png'), createSightMatePng(512, false));
fs.writeFileSync(path.join(outDir, 'maskable-512.png'), createSightMatePng(512, true));
console.log('[sightmate] Generated PNG icons in public/icons');
