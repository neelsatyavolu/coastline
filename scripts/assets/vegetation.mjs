// Downloads the CC0 Poly Haven plants used by the vegetation and prepares the
// fallen wood. Raw files are cached in assets-raw/vegetation/.
//
//   node scripts/assets/vegetation.mjs
//   blender -b -P scripts/assets/render-foliage.py
//   node scripts/assets/pack-foliage.mjs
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
const RAW = path.join(ROOT, 'assets-raw/vegetation');
const OUT = path.join(ROOT, 'public/assets/vegetation');
const HEADERS = { 'User-Agent': 'asset-fetch/1.0' };

/** Plants rendered to cards by render-foliage.py. */
const PLANTS = [
  'grass_medium_01', 'grass_medium_02', 'shrub_02', 'shrub_04', 'wild_rooibos_bush',
  'fern_02', 'flower_ursinia', 'periwinkle_plant', 'pine_sapling_small', 'fir_sapling', 'searsia_lucida',
];

/** Fallen wood that ships as small meshes. */
const WOOD = {
  log: { id: 'dead_tree_trunk_02', triangles: 520 },
  stump: { id: 'tree_stump_01', triangles: 420 },
};

async function download(url, file) {
  if (existsSync(file)) return file;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
  await fs.writeFile(`${file}.part`, Buffer.from(await res.arrayBuffer()));
  await fs.rename(`${file}.part`, file);
  return file;
}

async function fetchModel(id) {
  const res = await fetch(`https://api.polyhaven.com/files/${id}`, { headers: HEADERS });
  if (!res.ok) throw new Error(`Poly Haven has no asset "${id}" (${res.status})`);
  const files = await res.json();
  const entry = files.gltf['1k'].gltf;
  const dir = path.join(RAW, id);
  const main = await download(entry.url, path.join(dir, `${id}.gltf`));
  for (const [rel, item] of Object.entries(entry.include)) await download(item.url, path.join(dir, rel));
  // Leaf cut-outs ship as separate maps; the glTF diffuse JPG has no alpha.
  for (const [key, value] of Object.entries(files)) {
    if (!/alpha|opacity/i.test(key)) continue;
    const url = value['1k']?.png?.url;
    if (url) await download(url, path.join(dir, `${key.toLowerCase()}.png`));
  }
  return main;
}

async function buildWood() {
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  for (const [name, spec] of Object.entries(WOOD)) {
    const doc = await io.read(await fetchModel(spec.id));
    const triangles = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())
      .reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0);
    await doc.transform(
      dedup(), flatten(), join(), weld(),
      simplify({ simplifier: MeshoptSimplifier, ratio: Math.min(1, spec.triangles / triangles), error: 1 }),
      prune(),
      textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 82 }),
      meshopt({ encoder: MeshoptEncoder }),
    );
    await io.write(path.join(OUT, `${name}.glb`), doc);
    console.log('wood', name, Math.round(triangles), '->', spec.triangles);
  }
}

await fs.mkdir(OUT, { recursive: true });
for (const id of PLANTS) {
  await fetchModel(id);
  console.log('plant', id);
}
await buildWood();
console.log('Done. Now run render-foliage.py in Blender, then pack-foliage.mjs.');
