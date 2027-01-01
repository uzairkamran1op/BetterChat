/**
 * Generates official BetterChat Windows icon assets (build/icon.png and build/icon.ico)
 * directly from the tracked SVG logo at build/icon.svg using pure Node.js (zero npm dependencies).
 *
 * Output ICO format (maximum Windows / NSIS / rcedit compatibility):
 *   - 16x16, 24x24, 32x32, 48x48, 64x64, 128x128: 32-bit BGRA uncompressed DIB + 1-bit AND mask
 *   - 256x256: 32-bit RGBA PNG
 *
 * Usage:
 *   node scripts/generate-windows-icon.cjs           # Generate only if missing or invalid
 *   node scripts/generate-windows-icon.cjs --force   # Always regenerate from build/icon.svg
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const SVG_PATH = path.join(ROOT, 'build', 'icon.svg');
const PNG_PATH = path.join(ROOT, 'build', 'icon.png');
const ICO_PATH = path.join(ROOT, 'build', 'icon.ico');
const REQUIRED_SIZES = [16, 24, 32, 48, 64, 128, 256];
const FORCE = process.argv.includes('--force');

// --- Validation helpers ---

function isValidPng(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const buf = fs.readFileSync(filePath);
  if (buf.length < 33) return false;
  if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return false;
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  return w === 256 && h === 256;
}

function isValidIco(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const buf = fs.readFileSync(filePath);
  if (buf.length < 22) return false;
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return false;
  const count = buf.readUInt16LE(4);
  if (count < REQUIRED_SIZES.length) return false;
  const sizes = new Set();
  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16;
    if (off + 16 > buf.length) return false;
    const w = buf[off] || 256;
    const h = buf[off + 1] || 256;
    if (w !== h) return false;
    const imgSize = buf.readUInt32LE(off + 8);
    const imgOff = buf.readUInt32LE(off + 12);
    if (imgSize <= 0 || imgOff + imgSize > buf.length) return false;
    const sig = buf.subarray(imgOff, imgOff + 4).toString('hex');
    const isPng = sig === '89504e47';
    const isDib = buf.readUInt32LE(imgOff) === 40;
    if (!isPng && !isDib) return false;
    sizes.add(w);
  }
  return REQUIRED_SIZES.every((s) => sizes.has(s));
}

// --- Minimal SVG path parser (M, H, V, L, C, Z) ---

function tokenizePath(d) {
  return d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
}

function pathToPolygons(d, curveSteps = 28) {
  const tokens = tokenizePath(d);
  const polys = [];
  let current = [];
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;

  const isCmd = (t) => /^[a-zA-Z]$/.test(t);
  const nextNum = () => parseFloat(tokens[i++]);

  while (i < tokens.length) {
    if (isCmd(tokens[i])) {
      cmd = tokens[i++];
    }
    if (cmd === 'M') {
      if (current.length) polys.push(current);
      cx = nextNum();
      cy = nextNum();
      sx = cx;
      sy = cy;
      current = [[cx, cy]];
      cmd = 'L';
    } else if (cmd === 'L') {
      cx = nextNum();
      cy = nextNum();
      current.push([cx, cy]);
    } else if (cmd === 'H') {
      cx = nextNum();
      current.push([cx, cy]);
    } else if (cmd === 'V') {
      cy = nextNum();
      current.push([cx, cy]);
    } else if (cmd === 'C') {
      const x1 = nextNum();
      const y1 = nextNum();
      const x2 = nextNum();
      const y2 = nextNum();
      const x3 = nextNum();
      const y3 = nextNum();
      const x0 = cx;
      const y0 = cy;
      for (let s = 1; s <= curveSteps; s++) {
        const t = s / curveSteps;
        const u = 1 - t;
        const px = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
        const py = u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3;
        current.push([px, py]);
      }
      cx = x3;
      cy = y3;
    } else if (cmd === 'Z' || cmd === 'z') {
      if (current.length) {
        current.push([sx, sy]);
        polys.push(current);
        current = [];
      }
      cx = sx;
      cy = sy;
      cmd = '';
    } else {
      throw new Error(`Unsupported SVG path command '${cmd}' in ${SVG_PATH}`);
    }
  }
  if (current.length) polys.push(current);
  return polys;
}

function pointInPolygon(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function parseHexColor(hex, opacity = 1) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
    Math.max(0, Math.min(1, opacity)),
  ];
}

function getAttr(tag, name, fallback = null) {
  const re = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`);
  const m = tag.match(re);
  return m ? m[1] : fallback;
}

// Signed distance to a rounded rectangle centered in [x, x+w] x [y, y+h] with radius r
function roundedRectSdf(px, py, x, y, w, h, r) {
  const hx = w / 2;
  const hy = h / 2;
  const dx = Math.abs(px - (x + hx)) - (hx - r);
  const dy = Math.abs(py - (y + hy)) - (hy - r);
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - r;
}

function parseSvgShapes(svgText) {
  const rectMatch = svgText.match(/<rect\b[^>]*\/?>/);
  if (!rectMatch) {
    throw new Error(`Expected <rect> tile in ${SVG_PATH}`);
  }
  const rectTag = rectMatch[0];
  const rect = {
    x: parseFloat(getAttr(rectTag, 'x', '2')),
    y: parseFloat(getAttr(rectTag, 'y', '2')),
    w: parseFloat(getAttr(rectTag, 'width', '96')),
    h: parseFloat(getAttr(rectTag, 'height', '96')),
    rx: parseFloat(getAttr(rectTag, 'rx', '22')),
    fill: parseHexColor(getAttr(rectTag, 'fill', '#08080A'), 1),
    stroke: parseHexColor(
      getAttr(rectTag, 'stroke', '#FFFFFF'),
      parseFloat(getAttr(rectTag, 'stroke-opacity', '0.16')),
    ),
    strokeWidth: parseFloat(getAttr(rectTag, 'stroke-width', '2')),
  };

  const gMatch = svgText.match(/<g\b[^>]*>/);
  const defaultFill = gMatch ? getAttr(gMatch[0], 'fill', '#FFFFFF') : '#FFFFFF';

  const paths = [];
  const pathRe = /<path\b[^>]*\/?>/g;
  let m;
  while ((m = pathRe.exec(svgText)) !== null) {
    const tag = m[0];
    const d = getAttr(tag, 'd');
    if (!d) continue;
    const fillHex = getAttr(tag, 'fill', defaultFill);
    const fillOpacity = parseFloat(getAttr(tag, 'fill-opacity', '1'));
    paths.push({
      polys: pathToPolygons(d),
      color: parseHexColor(fillHex, fillOpacity),
    });
  }

  if (paths.length === 0) {
    throw new Error(`No <path> elements found in ${SVG_PATH}`);
  }

  return { rect, paths };
}

// Blend straight RGBA src onto straight RGBA dst (both 0..1)
function blendOver(dst, src) {
  const sa = src[3];
  if (sa <= 0) return dst;
  const da = dst[3];
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (src[0] * sa + dst[0] * da * (1 - sa)) / outA,
    (src[1] * sa + dst[1] * da * (1 - sa)) / outA,
    (src[2] * sa + dst[2] * da * (1 - sa)) / outA,
    outA,
  ];
}

function renderIconRgba(size, shapes) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = size <= 32 ? 6 : 4;
  const invSamples = 1 / (samples * samples);
  const scale = 100 / size;
  const { rect, paths } = shapes;
  const halfStroke = rect.strokeWidth / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < samples; sy++) {
        const py = (y + (sy + 0.5) / samples) * scale;
        for (let sx = 0; sx < samples; sx++) {
          const px = (x + (sx + 0.5) / samples) * scale;
          const sdf = roundedRectSdf(px, py, rect.x, rect.y, rect.w, rect.h, rect.rx);

          let c = [0, 0, 0, 0];
          if (sdf <= 0) {
            c = [rect.fill[0], rect.fill[1], rect.fill[2], 1];
            for (const p of paths) {
              let hit = false;
              for (const poly of p.polys) {
                if (pointInPolygon(px, py, poly)) {
                  hit = !hit;
                }
              }
              if (hit) {
                c = blendOver(c, p.color);
              }
            }
          }
          if (Math.abs(sdf) <= halfStroke) {
            c = blendOver(c, rect.stroke);
          }

          // Accumulate premultiplied color for clean anti-aliasing
          accR += c[0] * c[3];
          accG += c[1] * c[3];
          accB += c[2] * c[3];
          accA += c[3];
        }
      }

      const outA = accA * invSamples;
      const idx = (y * size + x) * 4;
      if (outA > 0) {
        rgba[idx] = Math.round(Math.min(255, Math.max(0, (accR * invSamples) / outA)));
        rgba[idx + 1] = Math.round(Math.min(255, Math.max(0, (accG * invSamples) / outA)));
        rgba[idx + 2] = Math.round(Math.min(255, Math.max(0, (accB * invSamples) / outA)));
        rgba[idx + 3] = Math.round(Math.min(255, Math.max(0, outA * 255)));
      }
    }
  }
  return rgba;
}

// --- Pure-Node PNG encoder ---

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

// --- Windows ICO 32-bit BGRA DIB encoder ---

function encodeDib(width, height, rgba) {
  const andRowBytes = Math.ceil(width / 32) * 4;
  const xorSize = width * height * 4;
  const andSize = andRowBytes * height;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(width, 4);
  header.writeInt32LE(height * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(xorSize + andSize, 20);

  const xor = Buffer.alloc(xorSize);
  const and = Buffer.alloc(andSize);
  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y;
    for (let x = 0; x < width; x++) {
      const si = (srcY * width + x) * 4;
      const di = (y * width + x) * 4;
      const r = rgba[si];
      const g = rgba[si + 1];
      const b = rgba[si + 2];
      const a = rgba[si + 3];
      xor[di] = b;
      xor[di + 1] = g;
      xor[di + 2] = r;
      xor[di + 3] = a;
      if (a < 16) {
        and[y * andRowBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return Buffer.concat([header, xor, and]);
}

function buildIco(frames) {
  const header = Buffer.alloc(6 + frames.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);

  let cursor = header.length;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const off = 6 + i * 16;
    header[off] = f.size >= 256 ? 0 : f.size;
    header[off + 1] = f.size >= 256 ? 0 : f.size;
    header[off + 2] = 0;
    header[off + 3] = 0;
    header.writeUInt16LE(1, off + 4);
    header.writeUInt16LE(32, off + 6);
    header.writeUInt32LE(f.data.length, off + 8);
    header.writeUInt32LE(cursor, off + 12);
    cursor += f.data.length;
  }
  return Buffer.concat([header, ...frames.map((f) => f.data)]);
}

function main() {
  const icoOk = isValidIco(ICO_PATH);
  const pngOk = isValidPng(PNG_PATH);

  if (!FORCE && icoOk && pngOk) {
    console.log('Official BetterChat Windows icon assets already present and valid (build/icon.ico, build/icon.png).');
    return;
  }

  if (!fs.existsSync(SVG_PATH)) {
    console.error(`ERROR: Missing source logo SVG at ${SVG_PATH}`);
    process.exit(1);
  }

  const svgText = fs.readFileSync(SVG_PATH, 'utf8');
  const shapes = parseSvgShapes(svgText);

  const buildDir = path.dirname(ICO_PATH);
  if (!fs.existsSync(buildDir)) {
    fs.mkdirSync(buildDir, { recursive: true });
  }

  const frames = [];
  let png256 = null;

  for (const size of REQUIRED_SIZES) {
    const rgba = renderIconRgba(size, shapes);
    if (size === 256) {
      png256 = encodePngRgba(size, size, rgba);
      frames.push({ size, data: png256, fmt: 'PNG' });
    } else {
      frames.push({ size, data: encodeDib(size, size, rgba), fmt: 'DIB' });
    }
  }

  const icoBuf = buildIco(frames);
  fs.writeFileSync(PNG_PATH, png256);
  fs.writeFileSync(ICO_PATH, icoBuf);

  console.log(`Generated build/icon.png (256x256, ${png256.length} bytes) from build/icon.svg`);
  console.log(`Generated build/icon.ico (${icoBuf.length} bytes, ${frames.length} frames) from build/icon.svg`);
  for (const f of frames) {
    console.log(`  - ${f.size}x${f.size} ${f.fmt} (${f.data.length} bytes)`);
  }
}

main();
