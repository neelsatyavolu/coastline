// Downloads CC0 assets from Poly Haven and prepares them for the web.
// Run with `npm run assets`. Raw downloads are cached in assets-raw/.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  dedup, flatten, join, weld, simplify, prune, textureCompress, meshopt,
} from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

const ROOT = path.resolve(import.meta.dirname, '../..');
const RAW = path.join(ROOT, 'assets-raw');
const OUT = path.join(ROOT, 'public/assets');
const HEADERS = { 'User-Agent': 'asset-fetch/1.0' };

const TEXTURES = {
  asphalt: { id: 'asphalt_02', res: '2k', maps: { diff: 'Diffuse', nor: 'nor_gl', rough: 'Rough' } },
  grass: { id: 'aerial_grass_rock', res: '2k', maps: { diff: 'Diffuse', nor: 'nor_gl' } },
  gravel: { id: 'gravelly_sand', res: '1k', maps: { diff: 'Diffuse' } },
  bark: { id: 'pine_bark', res: '1k', maps: { diff: 'Diffuse' } },
};

// Rocks simplify well; the ratio targets a few thousand triangles each.
const ROCKS = {
  seastack: { id: 'coast_rocks_05', triangles: 5000 },
  shelf: { id: 'coast_land_rocks_02', triangles: 6000 },
  boulder: { id: 'namaqualand_boulder_03', triangles: 1500 },
};

// Plants are rendered to alpha cards by render-foliage.py.
const PLANTS = ['shrub_02', 'shrub_04', 'grass_medium_01', 'crystalline_iceplant', 'flower_gazania', 'pine_sapling_small'];

const SKY = 'kloppenheim_06_puresky';

async function download(url, file) {
  if (existsSync(file)) return file;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
  await fs.writeFile(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

async function filesFor(id) {
  const res = await fetch(`https://api.polyhaven.com/files/${id}`, { headers: HEADERS });
  if (!res.ok) throw new Error(`Poly Haven has no asset "${id}" (${res.status})`);
  return res.json();
}

async function fetchModel(id) {
  const files = await filesFor(id);
  const entry = files.gltf['1k'].gltf;
  const dir = path.join(RAW, 'models', id);
  const main = await download(entry.url, path.join(dir, `${id}.gltf`));
  for (const [rel, item] of Object.entries(entry.include)) await download(item.url, path.join(dir, rel));
  return main;
}

async function buildTextures() {
  for (const [name, spec] of Object.entries(TEXTURES)) {
    const files = await filesFor(spec.id);
    for (const [short, key] of Object.entries(spec.maps)) {
      const url = files[key][spec.res].jpg.url;
      const raw = await download(url, path.join(RAW, 'tex', `${name}_${short}.jpg`));
      // Normal maps need the higher quality to avoid blocky shading.
      await sharp(raw).webp({ quality: short === 'nor' ? 86 : 80, effort: 6 })
        .toFile(path.join(OUT, 'tex', `${name}_${short}.webp`));
    }
    console.log('texture', name);
  }
}

async function buildSky() {
  const files = await filesFor(SKY);
  await download(files.hdri['2k'].hdr.url, path.join(OUT, 'sky', 'sky.hdr'));
  const jpg = await download(files.tonemapped.url, path.join(RAW, 'sky', `${SKY}.jpg`));
  // Only the sky above the horizon is ever visible; keep the top 9/16.
  await sharp(jpg, { limitInputPixels: false })
    .resize(8192, 4096)
    .extract({ left: 0, top: 0, width: 8192, height: 2304 })
    .jpeg({ quality: 86, mozjpeg: true })
    .toFile(path.join(OUT, 'sky', 'sky-detail.jpg'));
  console.log('sky');
}

async function buildRocks() {
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  for (const [name, spec] of Object.entries(ROCKS)) {
    const doc = await io.read(await fetchModel(spec.id));
    const triangles = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())
      .reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0);
    await doc.transform(
      dedup(), flatten(), join(), weld(),
      simplify({ simplifier: MeshoptSimplifier, ratio: Math.min(1, spec.triangles / triangles), error: 1 }),
      prune(),
      textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 84 }),
      meshopt({ encoder: MeshoptEncoder }),
    );
    await io.write(path.join(OUT, 'models', `${name}.glb`), doc);
    console.log('rock', name, Math.round(triangles), '->', spec.triangles);
  }
}

for (const dir of ['tex', 'models', 'sky']) await fs.mkdir(path.join(OUT, dir), { recursive: true });
await buildTextures();
await buildSky();
await buildRocks();
for (const id of PLANTS) {
  await fetchModel(id);
  // Leaf cut-outs ship as a separate map; the glTF diffuse JPG has no alpha.
  const alpha = (await filesFor(id)).Alpha?.['1k']?.png?.url;
  if (alpha) await download(alpha, path.join(RAW, 'models', id, 'alpha.png'));
  console.log('plant source', id, alpha ? '(with alpha)' : '');
}
console.log(`Done. Then:
  node scripts/assets/vegetation.mjs
  blender -b -P scripts/assets/render-foliage.py
  node scripts/assets/pack-foliage.mjs
  node scripts/assets/optimize-car.mjs <id>   (per car in scripts/assets/cars/, model in assets-raw/cars/)`);
