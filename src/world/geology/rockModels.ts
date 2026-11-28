/** The photoscanned rocks, resized to a unit box facing +Z so placement can stretch them. */
import * as THREE from 'three';
import type { Loader } from '../../core/assets';
import { ROCK_IDS, ROCK_SHAPES, type RockId } from './rockShapes';

export interface RockModel {
  readonly near: THREE.BufferGeometry;
  readonly far: THREE.BufferGeometry;
  readonly map: THREE.Texture | null;
  readonly normalMap: THREE.Texture | null;
}

const FILES: Record<RockId, { near: string; far: string }> = {
  ledge: { near: 'terrain/ledge.glb', far: 'terrain/ledge_far.glb' },
  blocks: { near: 'terrain/blocks.glb', far: 'terrain/blocks_far.glb' },
  slab: { near: 'terrain/slab.glb', far: 'terrain/slab_far.glb' },
  stack: { near: 'models/seastack.glb', far: 'terrain/stack_far.glb' },
  platform: { near: 'models/shelf.glb', far: 'terrain/platform_far.glb' },
  boulder: { near: 'models/boulder.glb', far: 'terrain/boulder_far.glb' },
};

function meshOf(scene: THREE.Group, file: string): THREE.Mesh {
  scene.updateMatrixWorld(true);
  let found: THREE.Mesh | undefined;
  scene.traverse((o) => { if (!found && o instanceof THREE.Mesh) found = o; });
  if (!found) throw new Error(`${file} has no mesh. Run "node scripts/assets/terrain.mjs".`);
  return found;
}

/** Meshopt stores quantised integers; this expands them and applies the node transform. */
function expanded(mesh: THREE.Mesh): THREE.BufferGeometry {
  const source = mesh.geometry as THREE.BufferGeometry;
  const geometry = new THREE.BufferGeometry();
  geometry.index = source.index;
  for (const name of ['position', 'normal', 'uv']) {
    const attribute = source.getAttribute(name);
    if (!attribute) continue;
    const array = new Float32Array(attribute.count * attribute.itemSize);
    for (let i = 0; i < attribute.count; i++) {
      for (let c = 0; c < attribute.itemSize; c++) array[i * attribute.itemSize + c] = attribute.getComponent(i, c);
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(array, attribute.itemSize));
  }
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  return geometry.applyMatrix4(mesh.matrixWorld);
}

/** Quarter turns that bring a cliff scan's length along X and its face towards +Z. */
export function facingTurn(geometry: THREE.BufferGeometry): number {
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new THREE.Vector3());
  const lengthAlongZ = size.z > size.x;
  const normal = geometry.getAttribute('normal');
  let sum = 0;
  for (let i = 0; i < normal.count; i++) sum += lengthAlongZ ? normal.getX(i) : normal.getZ(i);
  // A turn of +90 degrees about Y carries +X to -Z.
  if (lengthAlongZ) return sum > 0 ? -Math.PI / 2 : Math.PI / 2;
  return sum >= 0 ? 0 : Math.PI;
}

/** Fits a geometry into x and z of [-0.5, 0.5] and y of [0, 1]. */
function unitBox(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const size = box.getSize(new THREE.Vector3());
  geometry.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  geometry.scale(1 / size.x, 1 / size.y, 1 / size.z);
  geometry.computeBoundingSphere();
  return geometry;
}

export async function loadRockModels(loader: Loader): Promise<Record<RockId, RockModel>> {
  const entries = await Promise.all(ROCK_IDS.map(async (id): Promise<[RockId, RockModel]> => {
    const files = FILES[id];
    const [nearScene, farScene] = await Promise.all([loader.model(files.near), loader.model(files.far)]);
    const nearMesh = meshOf(nearScene, files.near);
    const near = expanded(nearMesh);
    const far = expanded(meshOf(farScene, files.far));
    const turn = ROCK_SHAPES[id].cliff ? facingTurn(near) : 0;
    for (const geometry of [near, far]) unitBox(geometry.rotateY(turn));
    const material = nearMesh.material as THREE.MeshStandardMaterial;
    return [id, { near, far, map: material.map, normalMap: material.normalMap }];
  }));
  return Object.fromEntries(entries) as Record<RockId, RockModel>;
}
