/** Streams chunks around the car, building them on background workers. */
import * as THREE from 'three';
import type { ChunkContent, Feature } from '../game/feature';
import { CHUNK_LENGTH, type ChunkData, type Lod, type MeshData, type WorkerRequest } from './chunkTypes';
import type { WorldMaterials } from './materials';
import type { Props, ScatterObject } from './props';
import { ROAD_DATA_SIZE } from './terrainMesh';

const BEHIND = 3;
const NEAR_AHEAD = 7;

interface Loaded {
  readonly lod: Lod;
  readonly group: THREE.Group;
  readonly scatter: readonly ScatterObject[];
  readonly geometries: readonly THREE.BufferGeometry[];
  readonly extras: readonly ChunkContent[];
}

export interface World {
  readonly group: THREE.Group;
  /** Distance of the render origin down the road. */
  readonly originS: number;
  update(carS: number, originS: number): void;
  /** Resolves once the surroundings of `carS` exist. */
  ready(carS: number, onProgress: (fraction: number) => void): Promise<void>;
}

function geometry(data: MeshData, extra?: [string, number]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3));
  if (data.uv) g.setAttribute('uv', new THREE.BufferAttribute(data.uv, 2));
  if (data.data && extra) g.setAttribute(extra[0], new THREE.BufferAttribute(data.data, extra[1]));
  g.setIndex(new THREE.BufferAttribute(data.index, 1));
  g.computeBoundingSphere();
  return g;
}

export function createWorld(
  materials: WorldMaterials, props: Props, sun: THREE.Vector3, farAhead: () => number,
  features: readonly Feature[],
): World {
  const group = new THREE.Group();
  const loaded = new Map<number, Loaded>();
  const pending = new Set<number>();
  const arrived: ChunkData[] = [];
  let originS = 0;
  let centre = 0;
  let failure: Error | null = null;

  const workers = Array.from({ length: Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 2)) }, () => {
    const worker = new Worker(new URL('./chunk.worker.ts', import.meta.url), { type: 'module' });
    const slot = { worker, busy: false };
    worker.onmessage = ({ data }: MessageEvent<ChunkData>) => {
      slot.busy = false;
      pending.delete(data.index);
      arrived.push(data);
    };
    worker.onerror = (event) => {
      failure = new Error(`Terrain builder stopped: ${event.message}`);
      console.error(failure);
    };
    worker.postMessage({ type: 'init', sun: [sun.x, sun.y, sun.z] } satisfies WorkerRequest);
    return slot;
  });

  const wantedLod = (index: number): Lod | null => {
    const offset = index - centre;
    if (offset < -BEHIND || offset > farAhead()) return null;
    return offset <= NEAR_AHEAD && offset >= -2 ? 0 : 1;
  };

  const remove = (index: number): void => {
    const chunk = loaded.get(index);
    if (!chunk) return;
    group.remove(chunk.group);
    // Instanced meshes share vertex buffers with their templates, so only free
    // their own instance data.
    for (const { mesh } of chunk.scatter) {
      const own = mesh.geometry;
      for (const name of Object.keys(own.attributes)) if (name !== 'info') own.deleteAttribute(name);
      own.index = null;
      own.dispose();
      mesh.dispose();
    }
    for (const g of chunk.geometries) g.dispose();
    for (const extra of chunk.extras) extra.dispose();
    loaded.delete(index);
  };

  const add = (data: ChunkData): void => {
    if (wantedLod(data.index) !== data.lod) return;
    const holder = new THREE.Group();
    const geometries: THREE.BufferGeometry[] = [];
    const mesh = (
      source: MeshData | null, material: THREE.Material, extra?: [string, number], cast = false,
    ): void => {
      if (!source) return;
      const g = geometry(source, extra);
      geometries.push(g);
      const object = new THREE.Mesh(g, material);
      object.castShadow = cast && data.lod === 0;
      object.receiveShadow = data.lod === 0;
      holder.add(object);
    };
    mesh(data.terrain, materials.terrain, ['splat', 4]);
    mesh(data.road, materials.road, ['shade', ROAD_DATA_SIZE]);
    mesh(data.foam, materials.foam);
    mesh(data.steel, materials.steel, undefined, true);
    mesh(data.timber, materials.timber, ['mark', 2], true);
    mesh(data.concrete, materials.concrete, ['mark', 2], true);
    const scatter = props.build(data);
    for (const { mesh: object } of scatter) holder.add(object);
    const extras = features.flatMap((f) => f.buildChunk?.(data.index, data.lod) ?? []);
    for (const extra of extras) if (extra.objects.length) holder.add(...extra.objects);
    holder.position.z = -(data.index * CHUNK_LENGTH - originS);
    holder.matrixAutoUpdate = false;
    holder.updateMatrix();
    remove(data.index);
    loaded.set(data.index, { lod: data.lod, group: holder, scatter, geometries, extras });
    group.add(holder);
  };

  const dispatch = (): void => {
    const idle = workers.filter((w) => !w.busy);
    if (idle.length === 0) return;
    // Closest first, looking ahead before behind.
    const order = [0, 1, -1, 2, 3, -2, 4, 5, 6, 7, -3];
    for (let i = 8; i <= farAhead(); i++) order.push(i);
    for (const offset of order) {
      const index = centre + offset;
      const lod = wantedLod(index);
      if (lod === null || pending.has(index) || loaded.get(index)?.lod === lod) continue;
      if (arrived.some((c) => c.index === index && c.lod === lod)) continue;
      const slot = idle.pop();
      if (!slot) return;
      slot.busy = true;
      pending.add(index);
      slot.worker.postMessage({ type: 'build', index, lod } satisfies WorkerRequest);
    }
  };

  const update = (carS: number, origin: number): void => {
    if (origin !== originS) {
      originS = origin;
      for (const [index, chunk] of loaded) {
        chunk.group.position.z = -(index * CHUNK_LENGTH - originS);
        chunk.group.updateMatrix();
      }
    }
    centre = Math.floor(carS / CHUNK_LENGTH);
    // One new chunk per frame keeps GPU uploads from causing a hitch.
    const next = arrived.shift();
    if (next) add(next);
    for (const index of loaded.keys()) if (wantedLod(index) === null) remove(index);
    for (const [index, chunk] of loaded) {
      const distance = Math.abs(index - centre);
      for (const item of chunk.scatter) item.mesh.visible = distance <= item.reach;
      for (const extra of chunk.extras) {
        if (extra.reach !== undefined) for (const o of extra.objects) o.visible = distance <= extra.reach;
      }
    }
    dispatch();
  };

  return {
    group,
    get originS() { return originS; },
    update,
    ready(carS, onProgress) {
      return new Promise((resolve, reject) => {
        const needed = (): number[] => {
          const here = Math.floor(carS / CHUNK_LENGTH);
          return Array.from({ length: farAhead() + BEHIND + 1 }, (_, i) => here - BEHIND + i);
        };
        const tick = (): void => {
          if (failure) return reject(failure);
          update(carS, originS);
          while (arrived.length) add(arrived.shift()!);
          const list = needed();
          const done = list.filter((i) => loaded.has(i)).length;
          onProgress(done / list.length);
          if (done === list.length) resolve();
          else setTimeout(tick, 16);
        };
        tick();
      });
    },
  };
}
