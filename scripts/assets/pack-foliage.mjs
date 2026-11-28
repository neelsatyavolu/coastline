// Packs the Blender plant renders and the drawn cards into one 8x3 atlas. Each
// card is brought to a consistent brightness, and colour is bled into the
// transparent pixels so mipmapped leaf edges don't pick up dark fringes.
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { DRAWN } from './foliage-drawn.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const CARDS = path.join(ROOT, 'assets-raw/vegetation/cards');
const CELL = 512;
const COLUMNS = 8;
const ROWS = 3;

/**
 * Order must match FOLIAGE_CELLS in src/world/flora/atlas.ts. `light` is the
 * target mean brightness (sRGB, 0-255) of the opaque pixels; `fill` stretches a
 * side view to its cell so the plant stands on the ground and wastes no texels.
 */
const ORDER = [
  { name: 'grassA', fill: true, light: 108 }, { name: 'grassB', fill: true, light: 96, grey: 0.08 }, { name: 'grassDry', fill: true, light: 140 },
  { name: 'seedHeads', fill: true, light: 128, grey: 0.12 }, { name: 'brush', fill: true, light: 98 }, { name: 'sage', fill: true, light: 112, grey: 0.45 },
  { name: 'toyon', fill: true, light: 96 }, { name: 'fern', fill: true, light: 78, grey: 0.14 },
  { name: 'iceplant', light: 100 }, { name: 'poppy', fill: true }, { name: 'lupine', fill: true, light: 88, grey: 0.18 }, { name: 'goldfield', fill: true, light: 112, from: 'ursinia', petals: [246, 204, 28] },
  { name: 'daisy', fill: true, light: 128, from: 'ursinia', petals: [240, 238, 226] }, { name: 'ursinia', fill: true }, { name: 'iceBloom', from: 'iceplant', light: 100 },
  { name: 'periwinkle', fill: true, light: 105 },
  { name: 'shrubLow', fill: true, light: 108 }, { name: 'pineClump', light: 82, round: true }, { name: 'firSpray', light: 80, round: true },
  { name: 'oakClump', light: 92, round: true }, { name: 'oakSide', fill: true, light: 94 }, { name: 'cypressClump', light: 62, grey: 0.18 },
  { name: 'eucaClump', light: 82, grey: 0.5, warm: [1.2, 1.03, 0.78] }, { name: 'deadTwig', light: 92, grey: 0.35 },
];

/** Fills transparent pixels from progressively coarser averages (pull-push). */
function bleed(data, w, h) {
  if (w <= 1 && h <= 1) return;
  const hw = Math.max(1, w >> 1);
  const hh = Math.max(1, h >> 1);
  const small = new Float32Array(hw * hh * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = (y * w + x) * 4;
      const to = (Math.min(hh - 1, y >> 1) * hw + Math.min(hw - 1, x >> 1)) * 4;
      const a = data[from + 3];
      for (let c = 0; c < 3; c++) small[to + c] += data[from + c] * a;
      small[to + 3] += a;
    }
  }
  for (let i = 0; i < small.length; i += 4) {
    const a = small[i + 3];
    if (a > 0) for (let c = 0; c < 3; c++) small[i + c] /= a;
    small[i + 3] = Math.min(1, a);
  }
  bleed(small, hw, hh);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = (y * w + x) * 4;
      const from = (Math.min(hh - 1, y >> 1) * hw + Math.min(hw - 1, x >> 1)) * 4;
      const a = Math.min(1, data[at + 3]);
      for (let c = 0; c < 3; c++) data[at + c] = data[at + c] * a + small[from + c] * (1 - a);
    }
  }
}

/** Orange daisy petals become another flower colour, keeping their shading. */
function repaint(data, petals) {
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if (r < 90 || r < g * 1.12 || r < b * 1.5) continue;
    const shade = Math.min(1.25, (r * 0.6 + g * 0.4) / 150);
    for (let c = 0; c < 3; c++) data[i + c] = Math.min(255, petals[c] * shade);
  }
}

/** Scatters magenta ice plant flowers over the succulent leaves. */
async function bloom(input) {
  const flowers = Array.from({ length: 9 }, (_, i) => {
    const angle = i * 2.4;
    const radius = 35 + ((i * 53) % 130);
    const x = 256 + Math.cos(angle) * radius;
    const y = 256 + Math.sin(angle) * radius * 0.85;
    const petals = Array.from({ length: 26 }, (_, k) =>
      `<ellipse rx="3.2" ry="17" cy="-15" fill="hsl(${318 + (k % 4) * 6},78%,${52 + (k % 3) * 8}%)" transform="rotate(${k * 13.9})"/>`);
    return `<g transform="translate(${x} ${y}) scale(${0.8 + (i % 3) * 0.2} ${0.7 + (i % 2) * 0.2})">${petals.join('')}`
      + '<circle r="7" fill="#e9c548"/></g>';
  });
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">${flowers.join('')}</svg>`);
  return sharp(input).composite([{ input: svg, blend: 'atop' }]).png().toBuffer();
}

/** Crops to the opaque pixels and stretches them to the whole cell. */
async function stand(input) {
  const data = await sharp(input).ensureAlpha().raw().toBuffer();
  let [left, top, right, bottom] = [CELL, CELL, 0, 0];
  for (let y = 0; y < CELL; y++) {
    for (let x = 0; x < CELL; x++) {
      if (data[(y * CELL + x) * 4 + 3] < 90) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right <= left || bottom <= top) throw new Error('A foliage card rendered empty');
  return sharp(data, { raw: { width: CELL, height: CELL, channels: 4 } })
    .extract({ left, top, width: right - left + 1, height: bottom - top + 1 })
    .resize(CELL, CELL, { fit: 'fill' }).png().toBuffer();
}

async function card(spec) {
  const drawn = DRAWN[spec.from ?? spec.name];
  let input = drawn ? drawn() : path.join(CARDS, `${spec.from ?? spec.name}.png`);
  if (spec.fill) input = await stand(input);
  const first = await sharp(input).ensureAlpha().raw().toBuffer();
  const data = Uint8Array.from(first);
  if (spec.light) {
    let sum = 0;
    let weight = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255;
      sum += (data[i] * 0.3 + data[i + 1] * 0.55 + data[i + 2] * 0.15) * a;
      weight += a;
    }
    const gain = Math.min(2.4, spec.light / Math.max(1, sum / Math.max(1, weight)));
    for (let i = 0; i < data.length; i += 4) {
      const grey = data[i] * 0.3 + data[i + 1] * 0.55 + data[i + 2] * 0.15;
      for (let c = 0; c < 3; c++) {
        const mixed = data[i + c] + (grey - data[i + c]) * (spec.grey ?? 0);
        data[i + c] = Math.min(255, mixed * gain * (spec.warm?.[c] ?? 1));
      }
    }
  }
  if (spec.petals) repaint(data, spec.petals);
  if (spec.round) {
    // A ragged round edge, so crown clumps never end in a straight cut.
    for (let y = 0; y < CELL; y++) {
      for (let x = 0; x < CELL; x++) {
        const dx = x / 256 - 1;
        const dy = y / 256 - 1;
        const angle = Math.atan2(dy, dx);
        const edge = 0.9 + 0.07 * Math.sin(angle * 7) + 0.05 * Math.sin(angle * 17 + 2);
        if (Math.hypot(dx, dy) > edge) data[(y * CELL + x) * 4 + 3] = 0;
      }
    }
  }
  if (spec.name === 'iceBloom') {
    const png = await sharp(Buffer.from(data), { raw: { width: CELL, height: CELL, channels: 4 } }).png().toBuffer();
    return sharp(await bloom(png)).ensureAlpha().raw().toBuffer();
  }
  return Buffer.from(data);
}

const atlas = Buffer.alloc(CELL * COLUMNS * CELL * ROWS * 4);
for (const [index, spec] of ORDER.entries()) {
  const raw = await card(spec);
  const pixels = Float32Array.from(raw, (v) => v / 255);
  bleed(pixels, CELL, CELL);
  for (let y = 0; y < CELL; y++) {
    for (let x = 0; x < CELL; x++) {
      const from = (y * CELL + x) * 4;
      const to = (((index / COLUMNS) | 0) * CELL + y) * CELL * COLUMNS * 4 + ((index % COLUMNS) * CELL + x) * 4;
      for (let c = 0; c < 3; c++) atlas[to + c] = Math.round(pixels[from + c] * 255);
      atlas[to + 3] = raw[from + 3];
    }
  }
}
const out = path.join(ROOT, 'public/assets/vegetation/atlas.webp');
await fs.mkdir(path.dirname(out), { recursive: true });
const image = sharp(atlas, { raw: { width: CELL * COLUMNS, height: CELL * ROWS, channels: 4 } });
// `exact` keeps the colour bled under transparent pixels.
await image.webp({ quality: 86, alphaQuality: 92, effort: 6, exact: true }).toFile(out);
if (process.argv[2]) {
  await sharp(out).flatten({ background: '#9ab4c8' }).resize(2048).jpeg({ quality: 85 }).toFile(process.argv[2]);
}
console.log('foliage atlas written', ((await fs.stat(out)).size / 1e6).toFixed(2), 'MB');
