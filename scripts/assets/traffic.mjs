// Builds the traffic vehicles: downloads the two third-party cars, models the
// rest in Blender, then packs everything into compact GLBs.
// Run with `node scripts/assets/traffic.mjs`. Needs Blender.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dequantize, prune, quantize, reorder, simplifyPrimitive, weldPrimitive, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { fetchSources, RAW } from './traffic-fetch.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SOUP = path.join(RAW, 'out');
const OUT = path.join(ROOT, 'public/assets/traffic');
const FLOATS = 10;
const PLATES = ['7CVE 219', 'SEA 4417', '5KLP 083', 'PCH 6021', '8FOG 350', 'TIDE 77', '2MRN 904', 'KELP 12'];

function blender() {
  const found = ['/opt/homebrew/bin/blender', '/Applications/Blender.app/Contents/MacOS/Blender']
    .find((p) => existsSync(p));
  return process.env.BLENDER ?? found ?? 'blender';
}

/** Turns one triangle soup into a primitive: position, normal, uv and (occlusion, part). */
function primitive(doc, buffer, data) {
  const count = data.length / FLOATS;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const surf = new Uint8Array(count * 2);
  for (let i = 0; i < count; i++) {
    const at = i * FLOATS;
    position.set(data.subarray(at, at + 3), i * 3);
    normal.set(data.subarray(at + 3, at + 6), i * 3);
    uv.set(data.subarray(at + 6, at + 8), i * 2);
    surf[i * 2] = Math.round(Math.min(1, Math.max(0, data[at + 8])) * 255);
    surf[i * 2 + 1] = Math.round(data[at + 9]);
  }
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  return doc.createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', position))
    .setAttribute('NORMAL', accessor('VEC3', normal))
    .setAttribute('TEXCOORD_0', accessor('VEC2', uv))
    .setAttribute('_SURF', accessor('VEC2', surf));
}

async function pack(io, entry) {
  const bytes = await fs.readFile(path.join(SOUP, `${entry.file}.bin`));
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  for (const group of entry.layout) {
    if (group.count === 0) continue;
    const slice = bytes.buffer.slice(bytes.byteOffset + group.offset, bytes.byteOffset + group.offset + group.count * FLOATS * 4);
    const mesh = doc.createMesh(group.name).addPrimitive(primitive(doc, buffer, new Float32Array(slice)));
    scene.addChild(doc.createNode(group.name).setMesh(mesh));
  }
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  // Positions stay floating point so the loader can instance them untransformed.
  await doc.transform(
    weld(),
    quantize({ pattern: /^(NORMAL|TEXCOORD_0)$/, quantizeNormal: 10, quantizeTexcoord: 12 }),
    reorder({ encoder: MeshoptEncoder }),
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await io.write(path.join(OUT, `${entry.file}.glb`), doc);
}

async function plates() {
  const rows = PLATES.map((text, i) => `
    <g transform="translate(0 ${i * 128})">
      <rect width="256" height="128" fill="#e9e8df"/>
      <rect x="5" y="5" width="246" height="118" rx="10" fill="none" stroke="#20343c" stroke-width="3"/>
      <text x="128" y="34" font-family="Helvetica, Arial" font-size="25" font-style="italic" font-weight="700"
        text-anchor="middle" fill="#8e2f25">Pacifica</text>
      <text x="128" y="101" font-family="Helvetica, Arial" font-size="54" font-weight="700" letter-spacing="1"
        text-anchor="middle" fill="#13263c">${text}</text>
    </g>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="${PLATES.length * 128}">${rows}</svg>`;
  await sharp(Buffer.from(svg)).webp({ quality: 88 }).toFile(path.join(OUT, 'plates.webp'));
}

/** The player cars that also appear, reduced, as rare traffic. */
const SUPERCARS = ['jesko', '765lt', 'nevera'];

/** Plain, texture-free copies of the player cars that Blender can read. */
async function supercarSources(io) {
  await fs.mkdir(path.join(RAW, 'supercars'), { recursive: true });
  for (const id of SUPERCARS) {
    const doc = await io.read(path.join(ROOT, 'public/assets/models/cars', `${id}.glb`));
    // The windowed 765LT uses numbered materials. Name them for the traffic part classifier.
    if (id === '765lt') for (const material of doc.getRoot().listMaterials()) {
      const name = material.getName();
      if (/^Material\.(001|006|010)$/.test(name)) material.setName('glass');
      else if (/^Material\.(022|023|024|028|029)$/.test(name)) material.setName('interior');
      else if (!/^Material\.(002|003)$/.test(name)) material.setName('black');
    }
    for (const texture of doc.getRoot().listTextures()) texture.dispose();
    for (const name of ['EXT_meshopt_compression', 'KHR_mesh_quantization', 'KHR_texture_basisu', 'EXT_texture_webp']) {
      doc.getRoot().listExtensionsUsed().find((e) => e.extensionName === name)?.dispose();
    }
    await doc.transform(dequantize(), prune());
    // Thin doubled panels on this model leave spikes when decimated directly in Blender.
    if (id === '765lt') {
      await MeshoptSimplifier.ready;
      for (const mesh of doc.getRoot().listMeshes()) for (const part of mesh.listPrimitives()) {
        if (part.getIndices().getCount() < 3000) continue;
        part.setAttribute('NORMAL', null);
        weldPrimitive(part);
        simplifyPrimitive(part, { simplifier: MeshoptSimplifier, ratio: 0.12, error: 0.01 });
      }
    }
    await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(path.join(RAW, 'supercars', `${id}.glb`), doc);
  }
}

await fetchSources();
await MeshoptDecoder.ready;
await supercarSources(new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }));
if (!process.argv.includes('--pack-only')) {
  execFileSync(blender(), ['-b', '--factory-startup', '--python-exit-code', '1',
    '-P', path.join(import.meta.dirname, 'traffic/build.py'), '--', RAW, SOUP, SUPERCARS.join(',')],
  { stdio: ['ignore', 'ignore', 'inherit'] });
}
await fs.mkdir(OUT, { recursive: true });
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const manifest = JSON.parse(await fs.readFile(path.join(SOUP, 'manifest.json'), 'utf8'));
for (const vehicle of manifest.vehicles) await pack(io, { file: vehicle.name, layout: vehicle.layout });
for (const wheel of manifest.wheels) await pack(io, { file: `wheel-${wheel.name}`, layout: wheel.layout });
const strip = ({ layout, ...rest }) => rest;
await fs.writeFile(path.join(OUT, 'manifest.json'), JSON.stringify({
  parts: manifest.parts,
  plates: PLATES.length,
  vehicles: manifest.vehicles.map(strip),
  wheels: manifest.wheels.map(strip),
}));
await sharp(path.join(RAW, 'ferrari_ao.png')).flatten({ background: '#ffffff' }).webp({ quality: 90 })
  .toFile(path.join(OUT, 'shadow.webp'));
await plates();
console.log('traffic assets written to', OUT);
