// Builds the landmark texture stacks (CC0, Poly Haven) and the road detail map.
// Run with `node scripts/assets/landmarks.mjs`. Raw downloads are cached in
// assets-raw/landmarks/.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '../..');
const RAW = path.join(ROOT, 'assets-raw/landmarks');
const OUT = path.join(ROOT, 'public/assets/landmarks');
const HEADERS = { 'User-Agent': 'asset-fetch/1.0' };
const SIZE = 512;

/** Order must match `Layer` in src/world/landmarks/surfaces.ts (after "plain"). */
// Each with how strongly its picture shows through the paint.
const LAYERS = [
  ['weathered_plank_siding', 0.85],
  ['roof_slates_02', 0.9],
  ['stacked_stone_wall', 0.68],
  ['white_plaster_rough_01', 0.35],
  ['corrugated_iron_02', 0.75],
  ['rough_wood', 0.85],
  ['clay_roof_tiles_02', 0.85],
  ['gravelly_sand', 0.9],
];

async function download(url, file) {
  if (existsSync(file)) return file;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
  await fs.writeFile(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

async function maps(id) {
  const res = await fetch(`https://api.polyhaven.com/files/${id}`, { headers: HEADERS });
  if (!res.ok) throw new Error(`Poly Haven has no asset "${id}" (${res.status})`);
  const files = await res.json();
  const diff = (files.Diffuse ?? files.diff_png ?? files.col_1 ?? files.col1)?.['1k']?.jpg?.url;
  const nor = files.nor_gl?.['1k']?.jpg?.url;
  if (!diff || !nor) throw new Error(`"${id}" lacks a diffuse or normal map: ${Object.keys(files)}`);
  return Promise.all([
    download(diff, path.join(RAW, `${id}_diff.jpg`)),
    download(nor, path.join(RAW, `${id}_nor.jpg`)),
  ]);
}

const pixels = (file) => sharp(file).resize(SIZE, SIZE).removeAlpha().raw().toBuffer();
const toLinear = (v) => Math.pow(v / 255, 2.2);

/**
 * Turns a photograph into a multiplier around 0.5, so the vertex colour sets the
 * hue and the picture supplies grain, joints and weathering.
 */
function detail(rgb, strength) {
  const mean = [0, 0, 0];
  for (let i = 0; i < rgb.length; i++) mean[i % 3] += toLinear(rgb[i]);
  const count = rgb.length / 3;
  for (let c = 0; c < 3; c++) mean[c] /= count;
  const light = 0.3 * mean[0] + 0.6 * mean[1] + 0.1 * mean[2];
  const out = Buffer.alloc(rgb.length);
  for (let i = 0; i < rgb.length; i++) {
    const own = mean[i % 3];
    const divisor = own * 0.75 + light * 0.25;
    const ratio = 1 + (toLinear(rgb[i]) / divisor - 1) * strength;
    out[i] = Math.round(Math.min(1, Math.max(0, ratio * 0.5)) * 255);
  }
  return out;
}

async function stack(buffers, file, quality) {
  const all = Buffer.concat(buffers);
  await sharp(all, { raw: { width: SIZE, height: SIZE * buffers.length, channels: 3 } })
    .webp({ quality, effort: 6, smartSubsample: true })
    .toFile(file);
}

async function buildSurfaces() {
  const diff = [Buffer.alloc(SIZE * SIZE * 3, 128)];
  const flat = Buffer.alloc(SIZE * SIZE * 3);
  for (let i = 0; i < flat.length; i += 3) flat.set([128, 128, 255], i);
  const nor = [flat];
  for (const [id, strength] of LAYERS) {
    const [d, n] = await maps(id);
    diff.push(detail(await pixels(d), strength));
    nor.push(await pixels(n));
    console.log('surface', id);
  }
  await stack(diff, path.join(OUT, 'surfaces.webp'), 84);
  await stack(nor, path.join(OUT, 'surfaces-nor.webp'), 86);
}

/** Seeded generator so the road looks the same on every build. */
function stream(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The road detail map, tiling in both directions.
 * R: poured tar sealant. G: hairline cracking. B: broad mottling.
 * It covers 12.8 m across by 32 m along.
 */
async function buildRoadDetail() {
  const W = 512;
  const H = 1024;
  const ACROSS = 12.8;
  const ALONG = 32;
  const data = new Float32Array(W * H * 3);
  const random = stream(7421);
  const dab = (channel, x, y, radius, strength) => {
    // x, y in metres; wraps at the tile edges.
    const px = (x / ACROSS) * W;
    const py = (y / ALONG) * H;
    const rx = Math.ceil((radius / ACROSS) * W) + 1;
    const ry = Math.ceil((radius / ALONG) * H) + 1;
    for (let j = -ry; j <= ry; j++) {
      for (let i = -rx; i <= rx; i++) {
        const ix = Math.floor(px) + i;
        const iy = Math.floor(py) + j;
        const dx = ((ix + 0.5) / W) * ACROSS - x;
        const dy = ((iy + 0.5) / H) * ALONG - y;
        const soft = ACROSS / W;
        const cover = Math.max(0, Math.min(1, (radius - Math.hypot(dx, dy)) / soft + 0.5)) * strength;
        if (cover <= 0) continue;
        const at = ((((iy % H) + H) % H) * W + (((ix % W) + W) % W)) * 3 + channel;
        data[at] = Math.max(data[at], cover);
      }
    }
  };
  const wander = (channel, x, y, heading, length, radius, jitter, strength) => {
    let a = heading;
    for (let d = 0; d < length; d += 0.02) {
      a += (random() - 0.5) * jitter + (heading - a) * 0.04;
      x += Math.sin(a) * 0.02;
      y += Math.cos(a) * 0.02;
      const swell = 0.75 + 0.5 * Math.abs(Math.sin(d * 4.1 + Math.sin(d * 11)));
      dab(channel, x, y, radius * swell * Math.min(1, (length - d) * 3, d * 3 + 0.2), strength);
    }
  };
  // Long sealed seams that follow the lanes, and cracks sealed across them.
  for (let i = 0; i < 11; i++) {
    wander(0, random() * ACROSS, random() * ALONG, 0, 3 + random() * 9, 0.017 + random() * 0.016, 0.32, 1);
  }
  for (let i = 0; i < 9; i++) {
    const side = random() < 0.5 ? 1 : -1;
    wander(0, random() * ACROSS, random() * ALONG, side * (Math.PI / 2 + (random() - 0.5) * 0.5),
      1.2 + random() * 3.4, 0.014 + random() * 0.012, 0.42, 1);
  }
  // Hairline cracks, gathered into worn clusters.
  for (let c = 0; c < 22; c++) {
    const cx = random() * ACROSS;
    const cy = random() * ALONG;
    for (let i = 0; i < 16; i++) {
      wander(1, cx + (random() - 0.5) * 1.1, cy + (random() - 0.5) * 2.6, random() * Math.PI * 2,
        0.2 + random() * 0.8, 0.006, 0.9, 0.45 + random() * 0.5);
    }
  }
  // Tileable value noise for blotches.
  const lattice = (period, seed) => {
    const r = stream(seed);
    const values = Array.from({ length: period * period }, () => r());
    return (u, v) => {
      const x = u * period;
      const y = v * period;
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = x - ix;
      const fy = y - iy;
      const at = (a, b) => values[(((b % period) + period) % period) * period + (((a % period) + period) % period)];
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
      const bottom = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
      return top + (bottom - top) * sy;
    };
  };
  const octaves = [lattice(4, 1), lattice(11, 2), lattice(29, 3), lattice(83, 4)];
  const out = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const at = (y * W + x) * 3;
      const mottle = octaves.reduce((n, f, k) => n + f(x / W, y / H) * [0.4, 0.3, 0.2, 0.1][k], 0);
      out[at] = Math.round(data[at] * 255);
      out[at + 1] = Math.round(data[at + 1] * 255);
      out[at + 2] = Math.round(mottle * 255);
    }
  }
  await sharp(out, { raw: { width: W, height: H, channels: 3 } })
    .webp({ quality: 90, effort: 6 })
    .toFile(path.join(OUT, 'road-detail.webp'));
  console.log('road detail');
}

await fs.mkdir(OUT, { recursive: true });
await buildSurfaces();
await buildRoadDetail();
