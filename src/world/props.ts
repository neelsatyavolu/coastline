/** Instanced meshes for everything scattered through a chunk. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Loader } from '../core/assets';
import { hazed } from './atmosphere';
import { INSTANCE_STRIDE, type ChunkData, type ScatterKind } from './chunkTypes';
import { FOLIAGE_CELLS } from './flora/atlas';
import { bushGeometry, matGeometry, tuftGeometry } from './flora/cards';
import { floraDetail } from './flora/detail';
import { woodMaterial } from './flora/wood';
import { createWoodland } from './flora/woodland';
import { foliageMaterial, type FoliageTime } from './foliage';

interface Model {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
  readonly shadows: boolean;
}

interface Batch {
  readonly kind: ScatterKind;
  /** Atlas cells for plants; each instance picks one, so a drift isn't all one picture. */
  readonly cells: readonly number[];
  /** Chunk distance from the car beyond which this batch is hidden. */
  readonly reach: number;
}

const CARD_GROUPS: ReadonlyArray<{
  geometry: 'tuft' | 'bush' | 'mat'; reach: number; fade: number; batches: readonly Batch[];
}> = [
  { geometry: 'tuft', reach: 2, fade: 200, batches: [
    { kind: 'grass', cells: [FOLIAGE_CELLS.grassA], reach: 2 },
    { kind: 'tallGrass', cells: [FOLIAGE_CELLS.grassB], reach: 2 },
    { kind: 'goldGrass', cells: [FOLIAGE_CELLS.seedHeads, FOLIAGE_CELLS.grassDry, FOLIAGE_CELLS.grassDry], reach: 2 },
    { kind: 'fern', cells: [FOLIAGE_CELLS.fern], reach: 2 },
    { kind: 'poppy', cells: [FOLIAGE_CELLS.poppy, FOLIAGE_CELLS.poppy, FOLIAGE_CELLS.poppy, FOLIAGE_CELLS.ursinia], reach: 2 },
    { kind: 'lupine', cells: [FOLIAGE_CELLS.lupine, FOLIAGE_CELLS.lupine, FOLIAGE_CELLS.lupine, FOLIAGE_CELLS.lupine, FOLIAGE_CELLS.periwinkle], reach: 2 },
    { kind: 'goldfield', cells: [FOLIAGE_CELLS.goldfield], reach: 2 },
    { kind: 'daisy', cells: [FOLIAGE_CELLS.daisy], reach: 2 },
  ] },
  { geometry: 'bush', reach: 5, fade: 430, batches: [
    { kind: 'shrub', cells: [FOLIAGE_CELLS.brush], reach: 5 },
    { kind: 'sage', cells: [FOLIAGE_CELLS.sage, FOLIAGE_CELLS.sage, FOLIAGE_CELLS.shrubLow], reach: 5 },
    { kind: 'toyon', cells: [FOLIAGE_CELLS.toyon, FOLIAGE_CELLS.oakSide], reach: 5 },
  ] },
  { geometry: 'mat', reach: 2, fade: 210, batches: [
    { kind: 'iceplant', cells: [FOLIAGE_CELLS.iceplant], reach: 2 },
    { kind: 'iceBloom', cells: [FOLIAGE_CELLS.iceBloom], reach: 2 },
  ] },
];

export interface ScatterObject {
  readonly mesh: THREE.InstancedMesh;
  readonly reach: number;
}

export interface Props {
  readonly time: FoliageTime;
  build(chunk: ChunkData): ScatterObject[];
}

const placement = new THREE.Object3D();

function instances(
  model: Model, values: ReadonlyArray<readonly [Float32Array, number | readonly number[]]>, squash: number,
): THREE.InstancedMesh | null {
  const total = values.reduce((n, [list]) => n + list.length / INSTANCE_STRIDE, 0);
  if (total === 0) return null;
  // Share vertex buffers and add this chunk's per-instance data.
  const geometry = new THREE.BufferGeometry();
  geometry.index = model.geometry.index;
  Object.assign(geometry.attributes, model.geometry.attributes);
  const info = new Float32Array(total * 3);
  geometry.setAttribute('info', new THREE.InstancedBufferAttribute(info, 3));
  const mesh = new THREE.InstancedMesh(geometry, model.material, total);
  let n = 0;
  for (const [list, cell] of values) {
    for (let i = 0; i < list.length; i += INSTANCE_STRIDE) {
      placement.position.set(list[i]!, list[i + 1]!, list[i + 2]!);
      placement.rotation.set(0, list[i + 3]!, 0);
      placement.scale.set(list[i + 4]!, list[i + 5]! * squash, list[i + 4]!);
      placement.updateMatrix();
      mesh.setMatrixAt(n, placement.matrix);
      const pick = typeof cell === 'number' ? cell : cell[Math.floor(list[i + 6]! * 977) % cell.length]!;
      info.set([pick, list[i + 6]!, list[i + 7]!], n * 3);
      n++;
    }
  }
  mesh.castShadow = model.shadows;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

/** Scales a model to a convenient size with its base centred on the origin. */
function normalise(scene: THREE.Group, width: number): { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial } {
  scene.updateMatrixWorld(true);
  let found: THREE.Mesh | undefined;
  scene.traverse((o) => { if (!found && o instanceof THREE.Mesh) found = o; });
  if (!found) throw new Error('Rock model has no mesh');
  const source = found.geometry as THREE.BufferGeometry;
  // Meshopt stores quantised integers; expand them before transforming.
  const geometry = new THREE.BufferGeometry();
  geometry.index = source.index;
  for (const name of ['position', 'normal', 'uv']) {
    const attribute = source.getAttribute(name);
    const array = new Float32Array(attribute.count * attribute.itemSize);
    for (let i = 0; i < attribute.count; i++) {
      for (let c = 0; c < attribute.itemSize; c++) array[i * attribute.itemSize + c] = attribute.getComponent(i, c);
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(array, attribute.itemSize));
  }
  geometry.applyMatrix4(found.matrixWorld);
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const size = box.getSize(new THREE.Vector3());
  const scale = width / Math.max(size.x, size.z);
  geometry.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  geometry.scale(scale, scale, scale);
  return { geometry, material: found.material as THREE.MeshStandardMaterial };
}

function furnitureModels(): Record<'reflector' | 'pole', Model> {
  const paint = (colour: THREE.ColorRepresentation, geometry: THREE.BufferGeometry): THREE.BufferGeometry => {
    const c = new THREE.Color(colour);
    const count = geometry.getAttribute('position').count;
    const array = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) array.set([c.r, c.g, c.b], i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(array, 3));
    return geometry;
  };
  const post = mergeGeometries([
    paint(0xdedad0, new THREE.BoxGeometry(0.1, 0.92, 0.055).translate(0, 0.46, 0)),
    paint(0xdedad0, new THREE.CylinderGeometry(0.05, 0.05, 0.055, 8, 1, false, -Math.PI / 2, Math.PI)
      .rotateX(-Math.PI / 2).translate(0, 0.92, 0)),
    paint(0xffb326, new THREE.BoxGeometry(0.07, 0.15, 0.07).translate(0, 0.79, 0)),
    paint(0x1b1b1b, new THREE.BoxGeometry(0.108, 0.1, 0.063).translate(0, 0.62, 0)),
  ])!;
  // Crossarm with its braces, three glass insulators and a lower telephone arm.
  const brace = (side: number): THREE.BufferGeometry => paint(0x2e2823,
    new THREE.BoxGeometry(0.05, 0.86, 0.04).rotateZ(side * -0.86).translate(side * 0.33, 8.18, 0.09));
  const insulator = (x: number, y: number): THREE.BufferGeometry => paint(0x3f6a68,
    new THREE.CylinderGeometry(0.035, 0.065, 0.19, 6).translate(x, y, 0));
  const pole = mergeGeometries([
    paint(0x54402f, new THREE.CylinderGeometry(0.115, 0.19, 9, 9).translate(0, 4.5, 0)),
    paint(0x3d2e22, new THREE.BoxGeometry(2.0, 0.12, 0.12).translate(0, 8.55, 0.07)),
    paint(0x3d2e22, new THREE.BoxGeometry(1.1, 0.09, 0.09).translate(0, 7.1, 0.12)),
    brace(-1), brace(1),
    insulator(-0.82, 8.71), insulator(0, 9.08), insulator(0.82, 8.71),
    insulator(-0.45, 7.22), insulator(0.45, 7.22),
    paint(0x8e9497, new THREE.BoxGeometry(0.17, 0.24, 0.02).translate(0, 1.75, 0.17)),
  ])!;
  const material = hazed(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }));
  return {
    reflector: { geometry: post, material, shadows: true },
    pole: { geometry: pole, material, shadows: true },
  };
}

export async function createProps(
  renderer: THREE.WebGLRenderer, loader: Loader, sun: THREE.Vector3,
): Promise<Props> {
  const time: FoliageTime = { value: 0 };
  const [atlas, bark, log, stump] = await Promise.all([
    loader.texture('vegetation/atlas.webp', { colour: true, repeat: false }),
    loader.texture('tex/bark_diff.webp', { colour: true }),
    loader.model('vegetation/log.glb'), loader.model('vegetation/stump.glb'),
  ]);

  const cards = { tuft: tuftGeometry(), bush: bushGeometry(), mat: matGeometry() };
  const cardMaterials = new Map(CARD_GROUPS.map((group) => [group.fade, foliageMaterial({
    atlas, sun, time, fade: group.fade, reach: floraDetail.coverReach,
  })]));
  const woodland = createWoodland(renderer, { atlas, bark }, sun, time);
  const deadwood = ([['log', log, 3.8], ['stump', stump, 1.5]] as const).map(([kind, scene, width]) => {
    const { geometry, material } = normalise(scene, width);
    return { kind, model: { geometry, material: woodMaterial(material), shadows: true } };
  });
  const furniture = furnitureModels();

  return {
    time,
    build(chunk) {
      const out: ScatterObject[] = [];
      const add = (mesh: THREE.InstancedMesh | null, reach: number): void => {
        if (mesh) out.push({ mesh, reach });
      };
      // Short-range vegetation draws in fewer chunks on the low setting.
      const addNear = (mesh: THREE.InstancedMesh | null): void => {
        if (mesh) out.push({ mesh, get reach() { return floraDetail.chunkReach; } });
      };
      if (chunk.lod === 0) {
        for (const group of CARD_GROUPS) {
          const lists = group.batches.flatMap((b): Array<[Float32Array, readonly number[]]> => {
            const list = chunk.scatter[b.kind];
            return list ? [[list, b.cells]] : [];
          });
          const model = { geometry: cards[group.geometry], material: cardMaterials.get(group.fade)!, shadows: false };
          const mesh = instances(model, lists, 1);
          if (group.reach <= 2) addNear(mesh);
          else add(mesh, group.reach);
        }
        for (const kind of ['reflector', 'pole'] as const) {
          const list = chunk.scatter[kind];
          if (list) add(instances(furniture[kind], [[list, 0]], 1), 8);
        }
      }
      out.push(...woodland(chunk));
      for (const { kind, model } of deadwood) {
        const list = chunk.scatter[kind];
        if (list) addNear(instances(model, [[list, 0]], 1));
      }
      return out;
    },
  };
}
