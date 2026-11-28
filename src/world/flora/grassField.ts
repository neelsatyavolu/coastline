/** A field of grass tiles that follows the camera, built on a background worker. */
import * as THREE from 'three';
import type { GrassRequest } from './grass.worker';
import { GRASS_FAR, grassKeep } from './grassDensity';
import { clumpGeometry, grassMaterial } from './grassMaterial';
import { BLADE_STRIDE, TILE_CANDIDATES, TILE_LENGTH, type GrassTile } from './grassTile';

/** Tiles kept behind and ahead of the camera. */
const BEHIND = 3;
const AHEAD = 5;
/** One spare lets a new tile load before the oldest is dropped. */
const POOL = BEHIND + AHEAD + 3;
const IN_FLIGHT = 2;

interface Slot {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  readonly buffer: THREE.InstancedInterleavedBuffer;
  tile: number | null;
  count: number;
}

export interface GrassField {
  readonly group: THREE.Group;
  /** `cameraS` is the camera's distance down the road; `reach` scales draw distance. */
  update(cameraS: number, originS: number, reach: number, time: number): void;
}

export function createGrassField(sun: THREE.Vector3): GrassField {
  const time = { value: 0 };
  const material = grassMaterial(sun, time);
  const template = clumpGeometry();
  const group = new THREE.Group();

  const slots: Slot[] = Array.from({ length: POOL }, () => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = template.index;
    geometry.setAttribute('position', template.getAttribute('position'));
    geometry.setAttribute('normal', template.getAttribute('normal'));
    const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(TILE_CANDIDATES * BLADE_STRIDE), BLADE_STRIDE);
    buffer.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('place', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
    geometry.setAttribute('shape', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
    geometry.boundingSphere = new THREE.Sphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.visible = false;
    group.add(mesh);
    return { mesh, buffer, tile: null, count: 0 };
  });

  const worker = new Worker(new URL('./grass.worker.ts', import.meta.url), { type: 'module' });
  const pending = new Set<number>();
  let centre = 0;
  worker.onerror = (event) => console.error(new Error(`Grass builder stopped: ${event.message}`));
  worker.postMessage({ type: 'init', sun: [sun.x, sun.y, sun.z] } satisfies GrassRequest);

  const wanted = (tile: number): boolean => tile >= centre - BEHIND && tile <= centre + AHEAD;
  const box = new THREE.Box3();

  worker.onmessage = ({ data }: MessageEvent<GrassTile>) => {
    pending.delete(data.tile);
    if (!wanted(data.tile)) return;
    const slot = slots.find((s) => s.tile === null || !wanted(s.tile));
    if (!slot) return;
    const values = slot.buffer.array as Float32Array;
    values.set(data.data);
    slot.buffer.clearUpdateRanges();
    slot.buffer.addUpdateRange(0, data.data.length);
    slot.buffer.needsUpdate = true;
    slot.tile = data.tile;
    slot.count = data.data.length / BLADE_STRIDE;
    const b = data.bounds;
    box.min.set(b[0]!, b[1]!, b[2]!);
    box.max.set(b[3]!, b[4]!, b[5]!);
    box.getBoundingSphere(slot.mesh.geometry.boundingSphere!);
  };

  const request = (): void => {
    // Nearest first, looking ahead before behind.
    for (let i = 0; i <= AHEAD + BEHIND && pending.size < IN_FLIGHT; i++) {
      const offset = i <= AHEAD ? i : AHEAD - i;
      const tile = centre + offset;
      if (pending.has(tile) || slots.some((s) => s.tile === tile)) continue;
      pending.add(tile);
      worker.postMessage({ type: 'build', tile } satisfies GrassRequest);
    }
  };

  return {
    group,
    update(cameraS, originS, reach, now) {
      time.value = now;
      centre = Math.floor(cameraS / TILE_LENGTH);
      request();
      for (const slot of slots) {
        const { mesh, tile } = slot;
        if (tile === null || !wanted(tile)) {
          mesh.visible = false;
          continue;
        }
        mesh.position.z = -(tile * TILE_LENGTH - originS);
        // The densest part of a tile is its closest point along the road.
        const start = tile * TILE_LENGTH;
        const along = Math.max(0, start - cameraS, cameraS - start - TILE_LENGTH);
        const count = along < GRASS_FAR * reach ? Math.ceil(slot.count * grassKeep(along, reach)) : 0;
        mesh.geometry.instanceCount = count;
        mesh.visible = count > 0;
      }
    },
  };
}
