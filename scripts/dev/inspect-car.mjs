// Prints the node tree of a car model with world-space bounds and materials.
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(process.argv[2]);
const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
const f = (v) => v.map((n) => n.toFixed(2)).join(' ');
console.log('scene bounds', JSON.stringify(getBounds(scene), (k, v) => Array.isArray(v) ? f(v) : v));
const walk = (node, depth) => {
  const mesh = node.getMesh();
  const b = getBounds(node);
  const mats = mesh ? [...new Set(mesh.listPrimitives().map((p) => (p.getMaterial()?.getName() ?? '?').replace(/MI_Mercedes_AMG_GT3_Evo_|MI_/g, '')))].join(',') : '';
  const tris = mesh ? mesh.listPrimitives().reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0) : 0;
  const c = b.min.map((v, i) => (v + b.max[i]) / 2), s = b.max.map((v, i) => v - b.min[i]);
  console.log(`${' '.repeat(depth)}${node.getName()} ${mesh ? `[${mats}] ${tris | 0}t c=${f(c)} s=${f(s)}` : ''}`);
  node.listChildren().forEach((n) => walk(n, depth + 1));
};
scene.listChildren().forEach((n) => walk(n, 0));
