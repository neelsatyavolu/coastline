// Rock scans and ground textures for the terrain: Poly Haven (CC0) downloads,
// decimated and recompressed into public/assets/terrain.
// Run with `node scripts/assets/terrain.mjs`.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, flatten, join, weld, simplify, prune, textureCompress, meshopt } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

const ROOT = path.resolve(import.meta.dirname, '../..');
const RAW = path.join(ROOT, 'assets-raw/terrain');
const OUT = path.join(ROOT, 'public/assets/terrain');
const HEADERS = { 'User-Agent': 'asset-fetch/1.0' };

const TEXTURES = {
  cliff: { id: 'marble_cliff_03', maps: { diff: ['Diffuse', '2k', 80], nor: ['nor_gl', '1k', 86] } },
  sand: { id: 'coast_sand_05', maps: { diff: ['Diffuse', '1k', 80] } },
  pebble: { id: 'ganges_river_pebbles', maps: { diff: ['Diffuse', '1k', 80], nor: ['nor_gl', '1k', 84] } },
  soil: { id: 'coast_sand_rocks_02', maps: { diff: ['Diffuse', '1k', 80] } },
};

/** Near and far triangle targets for each scan. */
const SCANS = {
  ledge: { id: 'coastal_cliff_02', near: 5200, far: 700 },
  blocks: { id: 'namaqualand_cliff_02', near: 4800, far: 600 },
  slab: { id: 'rock_face_02', near: 2600, far: 360 },
};

/** Rocks already built by build-assets.mjs that only need a distant version. */
const EXISTING = {
  stack: { file: 'seastack', far: 500 },
  platform: { file: 'shelf', far: 600 },
  boulder: { file: 'boulder', far: 160 },
};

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

async function buildTextures() {
  for (const [name, spec] of Object.entries(TEXTURES)) {
    const files = await filesFor(spec.id);
    for (const [short, [key, res, quality]] of Object.entries(spec.maps)) {
      const raw = await download(files[key][res].jpg.url, path.join(RAW, 'tex', `${spec.id}_${short}_${res}.jpg`));
      await sharp(raw).webp({ quality, effort: 6 }).toFile(path.join(OUT, `${name}_${short}.webp`));
    }
    console.log('texture', name);
  }
}

const countTriangles = (doc) => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())
  .reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0);

/** Simplifies to about `target` triangles, falling back to clustering when seams get in the way. */
async function decimate(doc, target) {
  await doc.transform(dedup(), flatten(), join(), weld());
  await doc.transform(simplify({
    simplifier: MeshoptSimplifier, ratio: Math.min(1, target / countTriangles(doc)), error: 1,
  }));
  if (countTriangles(doc) <= target * 1.6) return;
  for (const primitive of doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())) {
    const position = primitive.getAttribute('POSITION');
    const floats = new Float32Array(position.getCount() * 3);
    const element = [0, 0, 0];
    for (let i = 0; i < position.getCount(); i++) floats.set(position.getElement(i, element), i * 3);
    const indices = new Uint32Array(primitive.getIndices().getArray());
    const [reduced] = MeshoptSimplifier.simplifySloppy(indices, floats, 3, null, target * 3, 1);
    primitive.getIndices().setArray(reduced);
  }
}

const stripMaterials = (doc) => {
  for (const texture of doc.getRoot().listTextures()) texture.dispose();
  for (const material of doc.getRoot().listMaterials()) material.dispose();
};

async function buildScans(io) {
  for (const [name, spec] of Object.entries(SCANS)) {
    const files = await filesFor(spec.id);
    const entry = files.gltf['1k'].gltf;
    const dir = path.join(RAW, 'models', spec.id);
    const main = await download(entry.url, path.join(dir, `${spec.id}.gltf`));
    for (const [rel, item] of Object.entries(entry.include)) await download(item.url, path.join(dir, rel));

    const near = await io.read(main);
    const before = countTriangles(near);
    await decimate(near, spec.near);
    // The packed roughness/AO map is not used by the rock shader.
    for (const material of near.getRoot().listMaterials()) {
      material.setMetallicRoughnessTexture(null);
      material.setOcclusionTexture(null);
    }
    await near.transform(
      prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 80 }),
      meshopt({ encoder: MeshoptEncoder }),
    );
    await io.write(path.join(OUT, `${name}.glb`), near);

    const far = await io.read(main);
    await decimate(far, spec.far);
    stripMaterials(far);
    await far.transform(prune(), meshopt({ encoder: MeshoptEncoder }));
    await io.write(path.join(OUT, `${name}_far.glb`), far);
    console.log('scan', name, Math.round(before), '->', countTriangles(near), '/', countTriangles(far));
  }
}

async function buildFarRocks(io) {
  for (const [name, spec] of Object.entries(EXISTING)) {
    const doc = await io.read(path.join(ROOT, 'public/assets/models', `${spec.file}.glb`));
    stripMaterials(doc);
    await decimate(doc, spec.far);
    await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder }));
    await io.write(path.join(OUT, `${name}_far.glb`), doc);
    console.log('far rock', name, countTriangles(doc));
  }
}

await fs.mkdir(OUT, { recursive: true });
await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
await buildTextures();
await buildScans(io);
await buildFarRocks(io);
