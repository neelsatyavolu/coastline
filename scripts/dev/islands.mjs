// Lists the connected pieces of a source car model inside a box of frame M, to write
// group rules: node scripts/dev/islands.mjs <id> minX,minY,minZ maxX,maxY,maxZ
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { islandsOf, trianglesOf } from '../assets/car/select.mjs';
import { readParts, toFrameM } from '../assets/car/source.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const [id, low, high] = process.argv.slice(2);
if (!id || !low || !high) {
  console.error('Usage: node scripts/dev/islands.mjs <id> minX,minY,minZ maxX,maxY,maxZ');
  process.exit(1);
}
const min = low.split(',').map(Number);
const max = high.split(',').map(Number);
const config = (await import(pathToFileURL(path.join(ROOT, 'scripts/assets/cars', `${id}.mjs`)).href)).default;
const catalog = await import(pathToFileURL(path.join(ROOT, 'src/car/catalog', `${id}.ts`)).href);
const spec = Object.values(catalog).find((v) => v?.spec?.id === id)?.spec;

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(path.join(ROOT, 'assets-raw/cars', config.source ?? `${id}.glb`));
const { parts } = readParts(doc, config);
toFrameM(parts, { ...config, length: config.length ?? spec.halfLength * 2 });
const f = (v) => v.map((n) => n.toFixed(3)).join(',');
const inside = (p) => p.every((v, a) => v >= min[a] && v <= max[a]);
for (const part of parts) {
  const { boxes } = islandsOf(part.primitive, trianglesOf(part.primitive));
  const material = part.primitive.getMaterial();
  const maps = material ? ['BaseColor', 'Emissive'].filter((m) => material[`get${m}Texture`]()).join('+') : '';
  for (const box of boxes.values()) {
    if (!inside(box.centre)) continue;
    console.log(`${part.material} [${maps}] ${part.path.split('/').slice(-1)} ${box.triangles}t min ${f(box.min)} max ${f(box.max)}`);
  }
}
