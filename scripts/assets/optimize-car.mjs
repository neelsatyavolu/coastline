// Turns the downloaded Sketchfab AMG GT3 into a compact, rig-ready GLB.
//
//   node scripts/assets/optimize-car.mjs assets-raw/car/amg-gt3.glb
//
// The source merges parts by material, so triangles are regrouped by position
// into wheels, calipers, steering wheel, dash screen, lamps and body. The
// output faces -Z with +X to the driver's right, wheels pivoting at their hubs.
import path from 'node:path';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  compactPrimitive, dedup, flatten, joinPrimitives, meshopt, prune, simplifyPrimitive,
  transformPrimitive, weld,
} from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const ROOT = path.resolve(import.meta.dirname, '../..');
const source = process.argv[2] ?? path.join(ROOT, 'assets-raw/car/amg-gt3.glb');
const target = path.join(ROOT, 'public/assets/models/car.glb');

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(source);
const root = doc.getRoot();
const scene = root.getDefaultScene() ?? root.listScenes()[0];
await doc.transform(flatten());

const shortName = (material) => (material?.getName() ?? '').replace(/MI_Mercedes_AMG_GT3_Evo_|MI_/g, '');

const multiply = (a, b) => {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  }
  return out;
};
// Source faces +X. This column-major quarter turn maps +X to -Z (nose forward)
// and +Z to +X (driver's right).
const rotate = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1];

const parts = [];
for (const node of scene.listChildren()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  const matrix = multiply(rotate, node.getWorldMatrix());
  for (const primitive of mesh.listPrimitives()) {
    // Clone first: several nodes may share accessors.
    const copy = primitive.clone();
    for (const semantic of copy.listSemantics()) copy.setAttribute(semantic, copy.getAttribute(semantic).clone());
    if (copy.getIndices()) copy.setIndices(copy.getIndices().clone());
    transformPrimitive(copy, matrix);
    parts.push(copy);
  }
}

const element = [0, 0, 0];
function triangles(primitive) {
  const position = primitive.getAttribute('POSITION');
  const indices = primitive.getIndices();
  const count = indices ? indices.getCount() : position.getCount();
  const list = [];
  for (let i = 0; i < count; i += 3) {
    const ids = [0, 1, 2].map((k) => (indices ? indices.getScalar(i + k) : i + k));
    const centre = [0, 0, 0];
    for (const id of ids) {
      position.getElement(id, element);
      for (let a = 0; a < 3; a++) centre[a] += element[a] / 3;
    }
    list.push({ ids, centre });
  }
  return list;
}

const corner = ([x, , z]) => `${z < 0 ? 'F' : 'R'}${x < 0 ? 'L' : 'R'}`;

// Hub centres come from the tyres themselves.
const tyres = {};
for (const primitive of parts.filter((p) => shortName(p.getMaterial()).startsWith('Tyre'))) {
  const position = primitive.getAttribute('POSITION');
  for (let i = 0; i < position.getCount(); i++) {
    position.getElement(i, element);
    const box = (tyres[corner(element)] ??= { min: [...element], max: [...element] });
    for (let a = 0; a < 3; a++) {
      box.min[a] = Math.min(box.min[a], element[a]);
      box.max[a] = Math.max(box.max[a], element[a]);
    }
  }
}
const hubs = Object.fromEntries(Object.entries(tyres).map(([key, b]) =>
  [key, { centre: b.min.map((v, a) => (v + b.max[a]) / 2), radius: (b.max[1] - b.min[1]) / 2 }]));
if (Object.keys(hubs).length !== 4) throw new Error(`Expected 4 wheels, found ${Object.keys(hubs)}`);

const nearHub = (c, reach, minSide) => {
  const hub = hubs[corner(c)];
  return Math.hypot(c[1] - hub.centre[1], c[2] - hub.centre[2]) < reach && Math.abs(c[0]) > minSide;
};

// Cage padding and netting that sit right in front of the driver's eyes. They get
// their own group so the cockpit camera can leave them out.
const overDriver = ([x, y, z]) => y > 0.975 && z > -0.19 && z < 0.55 && x > -0.75 && x < 0.34;

function groupFor(name, c) {
  if (/Interior_Chassis|Interior_Details|WorldGrid/.test(name) && overDriver(c)) return 'overhead';
  // The same stand-in material covers the wing mirrors and a dash monitor.
  if (name === 'WorldGridMaterial' && Math.abs(c[0]) > 0.75) return 'mirrors';
  if (/^(Tyre|Rim|Brake_Disc)/.test(name)) return nearHub(c, 0.45, 0.45) ? `spin_${corner(c)}` : 'body';
  if (name.startsWith('Caliper')) return nearHub(c, 0.45, 0.45) ? `hub_${corner(c)}` : 'body';
  if (name.startsWith('Screws') && nearHub(c, 0.24, 0.72)) return `spin_${corner(c)}`;
  if (name === 'Steering_Wheel_Inst' || name === 'Carbon_Fiber_Tile_Tow_Normalmap_Steering_Wheel') return 'steering';
  if (name === 'Cockpit_Screen') return 'screen';
  if (name === 'Lights' || name === 'Interactive_Lights') {
    if (Math.abs(c[2]) < 1) return 'body';
    return c[2] < 0 ? 'lightsFront' : 'lightsRear';
  }
  return 'body';
}

const groups = new Map();
for (const primitive of parts) {
  const name = shortName(primitive.getMaterial());
  const buckets = new Map();
  for (const triangle of triangles(primitive)) {
    const key = groupFor(name, triangle.centre);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(...triangle.ids);
  }
  for (const [key, ids] of buckets) {
    const slice = primitive.clone();
    for (const semantic of slice.listSemantics()) slice.setAttribute(semantic, slice.getAttribute(semantic).clone());
    slice.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(ids))
      .setBuffer(root.listBuffers()[0]));
    compactPrimitive(slice);
    // Dense parts that are only ever seen up close or through glass.
    if (/Engine|Suspension|Interior_Details|Interior_Chassis|Exterior_Details/.test(name)) {
      simplifyPrimitive(slice, { simplifier: MeshoptSimplifier, ratio: 0.6, error: 0.0006, lockBorder: false });
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(slice);
  }
}

for (const node of scene.listChildren()) node.dispose();
for (const mesh of root.listMeshes()) mesh.dispose();

const car = doc.createNode('car');
scene.addChild(car);
const nodes = new Map();
const makeNode = (name, parent, translation = [0, 0, 0]) => {
  const node = doc.createNode(name).setTranslation(translation);
  parent.addChild(node);
  nodes.set(name, node);
  return node;
};
for (const [key, hub] of Object.entries(hubs)) makeNode(`wheel_${key}`, car, hub.centre).setExtras({ radius: hub.radius });

/** Centre of everything in a group, used as its pivot. */
function pivotOf(primitives) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const primitive of primitives) {
    const position = primitive.getAttribute('POSITION');
    for (let i = 0; i < position.getCount(); i++) {
      position.getElement(i, element);
      for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], element[a]); max[a] = Math.max(max[a], element[a]); }
    }
  }
  return min.map((v, a) => (v + max[a]) / 2);
}
const offset = (primitive, [x, y, z]) =>
  transformPrimitive(primitive, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1]);

for (const [key, primitives] of groups) {
  const wheel = key.match(/^(spin|hub)_(\w\w)$/);
  let node;
  if (wheel) {
    const hub = hubs[wheel[2]];
    primitives.forEach((p) => offset(p, hub.centre));
    node = makeNode(key, nodes.get(`wheel_${wheel[2]}`));
  } else if (key === 'steering') {
    const pivot = pivotOf(primitives);
    primitives.forEach((p) => offset(p, pivot));
    node = makeNode(key, car, pivot);
  } else {
    node = makeNode(key, car);
  }
  const mesh = doc.createMesh(key);
  const byMaterial = new Map();
  for (const p of primitives) {
    const signature = `${p.getMaterial()?.getName()}|${p.listSemantics().sort().join()}|${p.listSemantics()
      .map((s) => p.getAttribute(s).getComponentType() + (p.getAttribute(s).getNormalized() ? 'n' : '')).join()}`;
    if (!byMaterial.has(signature)) byMaterial.set(signature, []);
    byMaterial.get(signature).push(p);
  }
  for (const same of byMaterial.values()) mesh.addPrimitive(same.length > 1 ? joinPrimitives(same) : same[0]);
  node.setMesh(mesh);
}

for (const texture of root.listTextures()) {
  const used = root.listMaterials().filter((m) => m.getBaseColorTexture() === texture).map(shortName);
  const limit = used.includes('Livery') ? 2048 : 1024;
  const [width] = texture.getSize() ?? [0];
  const image = sharp(texture.getImage()).resize({ width: Math.min(width || limit, limit), withoutEnlargement: true });
  texture.setImage(await image.webp({ quality: 88 }).toBuffer()).setMimeType('image/webp');
}
const { EXTTextureWebP } = await import('@gltf-transform/extensions');
doc.createExtension(EXTTextureWebP).setRequired(true);

await doc.transform(dedup(), weld(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(target, doc);

const total = root.listMeshes().flatMap((m) => m.listPrimitives())
  .reduce((n, p) => n + p.getIndices().getCount() / 3, 0);
console.log('groups', [...groups.keys()].sort().join(' '));
console.log('draw calls', root.listMeshes().reduce((n, m) => n + m.listPrimitives().length, 0), 'triangles', total | 0);
console.log('hubs', JSON.stringify(hubs, (k, v) => (typeof v === 'number' ? +v.toFixed(3) : v)));
