/** Instanced trees for a chunk: full geometry near the road, one impostor mesh for all. */
import * as THREE from 'three';
import { INSTANCE_STRIDE, CHUNK_LENGTH, type ChunkData } from '../chunkTypes';
import { foliageDepthMaterial, foliageMaterial, type FoliageTime } from '../foliage';
import { roadX } from '../road';
import { floraDetail } from './detail';
import { NEAR_TREE_OFFSET } from './forest';
import { bakeImpostors, impostorCell, impostorGeometry, impostorMaterial, IMPOSTOR_VARIANTS } from './impostor';
import { treeShape } from './treeShape';
import { SPECIES, TREE_KINDS, treeGeometry, type TreeKind } from './trees';

export interface WoodlandObject {
  readonly mesh: THREE.InstancedMesh;
  readonly reach: number;
}

interface Textures {
  readonly atlas: THREE.Texture;
  readonly bark: THREE.Texture;
}

const place = new THREE.Object3D();

/** Species seen side by side, which mix shapes within a chunk to avoid twins. */
const MIXED: ReadonlySet<TreeKind> = new Set(['cypress', 'eucalyptus']);

/** An instanced mesh that shares `template`'s vertex buffers. */
function share(
  template: THREE.BufferGeometry, material: THREE.Material, info: Float32Array, size: number,
): THREE.InstancedMesh {
  const geometry = new THREE.BufferGeometry();
  geometry.index = template.index;
  Object.assign(geometry.attributes, template.attributes);
  geometry.setAttribute('info', new THREE.InstancedBufferAttribute(info, size));
  const mesh = new THREE.InstancedMesh(geometry, material, info.length / size);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

export function createWoodland(
  renderer: THREE.WebGLRenderer, textures: Textures, sun: THREE.Vector3, time: FoliageTime,
): (chunk: ChunkData) => WoodlandObject[] {
  const variants = Object.fromEntries(TREE_KINDS.map((kind, k) => [
    kind, Array.from({ length: IMPOSTOR_VARIANTS }, (_, i) => treeGeometry(kind, 900 + k * 10 + i)),
  ])) as Record<TreeKind, THREE.BufferGeometry[]>;
  const near = foliageMaterial({
    atlas: textures.atlas, bark: textures.bark, sun, time, fade: 0, near: floraDetail.treeRange,
  });
  const depth = foliageDepthMaterial(textures.atlas);
  const far = impostorMaterial(
    bakeImpostors(renderer, textures.atlas, textures.bark, variants), sun, floraDetail.treeRange,
  );
  const quad = impostorGeometry();

  const nearMesh = (kind: TreeKind, variant: number, list: Float32Array, rows: readonly number[]): THREE.InstancedMesh => {
    const info = new Float32Array(rows.length * 3);
    const mesh = share(variants[kind][variant]!, near, info, 3);
    rows.forEach((at, n) => {
      place.position.set(list[at]!, list[at + 1]!, list[at + 2]!);
      place.rotation.set(0, list[at + 3]!, 0);
      const depth = MIXED.has(kind) ? treeShape(list[at + 6]!).depth : 1;
      place.scale.set(list[at + 4]!, list[at + 5]!, list[at + 4]! * depth);
      place.updateMatrix();
      mesh.setMatrixAt(n, place.matrix);
      info.set([SPECIES[kind].cell, list[at + 6]!, list[at + 7]!], n * 3);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.customDepthMaterial = depth;
    mesh.computeBoundingSphere();
    return mesh;
  };

  return (chunk) => {
    const s0 = chunk.index * CHUNK_LENGTH;
    const variant = ((chunk.index % IMPOSTOR_VARIANTS) + IMPOSTOR_VARIANTS) % IMPOSTOR_VARIANTS;
    const total = TREE_KINDS.reduce((n, k) => n + (chunk.scatter[k]?.length ?? 0) / INSTANCE_STRIDE, 0);
    if (total === 0) return [];
    const info = new Float32Array(total * 4);
    const distant = share(quad, far, info, 4);
    const out: WoodlandObject[] = [];
    let n = 0;
    for (const kind of TREE_KINDS) {
      const list = chunk.scatter[kind];
      if (!list) continue;
      const close: number[][] = Array.from({ length: IMPOSTOR_VARIANTS }, () => []);
      for (let at = 0; at < list.length; at += INSTANCE_STRIDE) {
        const x = list[at]!;
        const inland = Math.abs(x - roadX(s0 - list[at + 2]!)) > NEAR_TREE_OFFSET;
        const farOnly = chunk.lod === 1 || inland;
        const shape = MIXED.has(kind) ? (variant + treeShape(list[at + 6]!).variant) % IMPOSTOR_VARIANTS : variant;
        if (!farOnly) close[shape]!.push(at);
        const width = list[at + 4]! * SPECIES[kind].frame;
        place.position.set(x, list[at + 1]!, list[at + 2]!);
        place.rotation.set(0, 0, 0);
        place.scale.set(width, list[at + 5]!, width);
        place.updateMatrix();
        distant.setMatrixAt(n, place.matrix);
        info.set([impostorCell(kind, shape), list[at + 6]!, list[at + 7]!, farOnly ? 1 : 0], n * 4);
        n++;
      }
      close.forEach((rows, shape) => {
        if (rows.length === 0) return;
        const mesh = nearMesh(kind, shape, list, rows);
        // Read every frame, so the quality setting applies to chunks already built.
        out.push({ mesh, get reach() { return floraDetail.chunkReach; } });
      });
    }
    distant.computeBoundingSphere();
    out.push({ mesh: distant, reach: 99 });
    return out;
  };
}
