/**
 * Woods and lone trees round the circuit, using the coast's own tree models:
 * groves where a noise field is high, kept clear of the track, its run-off and
 * anything built beside it.
 */
import * as THREE from 'three';
import type { Loader } from '../core/assets';
import { noise2, randomStream } from '../core/noise';
import { foliageDepthMaterial, foliageMaterial } from '../world/foliage';
import { SPECIES, treeGeometry, type TreeKind } from '../world/flora/trees';
import { sceneryHeight } from './surfaces';
import type { Track } from './track';

/** Trees keep this far from the centre line, m, and from the points in `clear`. */
const TRACK_CLEARANCE = 46;
const PLANT_REACH = 520;
const TRIES = 16000;
const HEIGHTS: Readonly<Record<TreeKind, readonly [number, number]>> = {
  cypress: [7, 13], pine: [9, 17], redwood: [16, 26], oak: [5, 9], eucalyptus: [13, 21], snag: [5, 9],
};
const KINDS: readonly TreeKind[] = ['pine', 'oak', 'cypress', 'eucalyptus'];
const VARIANTS = 2;

/** Areas to leave empty: a centre and a radius, m. */
export interface Clearing {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

function nearestCentre(track: Track, x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < track.count; i += 3) best = Math.min(best, (track.x[i]! - x) ** 2 + (track.z[i]! - z) ** 2);
  return Math.sqrt(best);
}

export async function createTrees(
  track: Track, loader: Loader, sun: THREE.Vector3, clear: readonly Clearing[],
): Promise<THREE.Group> {
  const [atlas, bark] = await Promise.all([
    loader.texture('vegetation/atlas.webp', { colour: true, repeat: false }),
    loader.texture('tex/bark_diff.webp', { colour: true }),
  ]);
  const material = foliageMaterial({ atlas, bark, sun, time: { value: 0 }, fade: 0 });
  const depth = foliageDepthMaterial(atlas);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < track.count; i++) {
    minX = Math.min(minX, track.x[i]!);
    maxX = Math.max(maxX, track.x[i]!);
    minZ = Math.min(minZ, track.z[i]!);
    maxZ = Math.max(maxZ, track.z[i]!);
  }
  const random = randomStream(77);
  const planted = new Map<string, Array<{ x: number; y: number; z: number; yaw: number; height: number; width: number; tint: number }>>();
  for (let n = 0; n < TRIES; n++) {
    const x = minX - PLANT_REACH + random() * (maxX - minX + 2 * PLANT_REACH);
    const z = minZ - PLANT_REACH + random() * (maxZ - minZ + 2 * PLANT_REACH);
    // Groves where the noise is high, a few lone trees elsewhere.
    const grove = noise2(x / 140, z / 140, 41) + 0.35 * noise2(x / 45, z / 45, 42);
    if (grove < 0.12 && random() > 0.05) continue;
    if (clear.some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < c.radius ** 2)) continue;
    const away = nearestCentre(track, x, z);
    if (away < TRACK_CLEARANCE) continue;
    const kind = KINDS[Math.floor((noise2(x / 300, z / 300, 43) * 0.5 + 0.5) * KINDS.length + random() * 1.2) % KINDS.length]!;
    const [low, high] = HEIGHTS[kind];
    const height = low + (high - low) * random();
    const key = `${kind}:${Math.floor(random() * VARIANTS)}`;
    const list = planted.get(key) ?? [];
    list.push({
      x, z, y: sceneryHeight(track, x, z) - 0.3, yaw: random() * Math.PI * 2, height,
      width: height * (0.85 + random() * 0.3), tint: random(),
    });
    planted.set(key, list);
  }

  const group = new THREE.Group();
  group.name = 'trees';
  const place = new THREE.Object3D();
  for (const [key, list] of planted) {
    const [kind, variant] = key.split(':') as [TreeKind, string];
    const template = treeGeometry(kind, 700 + KINDS.indexOf(kind) * 10 + Number(variant));
    const info = new Float32Array(list.length * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.index = template.index;
    Object.assign(geometry.attributes, template.attributes);
    geometry.setAttribute('info', new THREE.InstancedBufferAttribute(info, 3));
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    list.forEach((tree, n) => {
      place.position.set(tree.x, tree.y, tree.z);
      place.rotation.set(0, tree.yaw, 0);
      place.scale.set(tree.width, tree.height, tree.width);
      place.updateMatrix();
      mesh.setMatrixAt(n, place.matrix);
      info.set([SPECIES[kind].cell, tree.tint, 1], n * 3);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.customDepthMaterial = depth;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}
