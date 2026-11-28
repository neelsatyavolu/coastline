/** Rocks, sea stacks and creeks: everything geological that sits on the terrain. */
import * as THREE from 'three';
import type { Feature, FeatureFactory } from '../../game/feature';
import type { SunDirection } from '../sunShadow';
import type { GeologyReply, GeologyRequest } from './chunkGeology';
import { creekMeshes, stackMesh } from './chunkMeshes';
import { createCreekMaterials } from './creekMaterial';
import { createRockPool, type RockBatch } from './pool';
import { rockMaterial } from './rockMaterial';
import { loadRockModels } from './rockModels';
import { ROCK_SHAPES } from './rockShapes';
import { terrainSurface } from './terrainMaterial';

export const geologyFeature: FeatureFactory = async ({ loader, sky }): Promise<Feature> => {
  const [models, turf] = await Promise.all([
    loadRockModels(loader), loader.texture('tex/grass_diff.webp', { colour: true }),
  ]);
  const pool = createRockPool(models, (id) => rockMaterial(models[id], ROCK_SHAPES[id], turf));
  const sun: SunDirection = [sky.sunDirection.x, sky.sunDirection.y, sky.sunDirection.z];
  const flow = { value: 0 };
  const creekMaterials = createCreekMaterials(flow);
  // Hidden stand-ins let the renderer compile the water shaders before a creek appears.
  const warmUp = [creekMaterials.water, creekMaterials.spray].map((material) => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    mesh.visible = false;
    return mesh;
  });

  const batches = new Set<RockBatch>();
  /** What each chunk last showed, so a change of detail never leaves a gap. */
  const shown = new Map<number, { readonly owner: number; readonly reply: GeologyReply }>();
  /** Chunks waiting for the worker, by request number. */
  const waiting = new Map<number, (reply: GeologyReply) => void>();
  let requests = 0;
  const worker = new Worker(new URL('./geology.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<GeologyReply>) => {
    waiting.get(data.id)?.(data);
    waiting.delete(data.id);
  };
  worker.onerror = (event) => {
    console.error(new Error(`Rock builder stopped: ${event.message}`));
  };

  const group = new THREE.Group().add(pool.group, ...warmUp);
  // The pool is filled with the rocks the main camera sees, none of which are behind the car.
  group.userData.notInMirror = true;

  return {
    group,
    buildChunk(index, lod) {
      const holder = new THREE.Group();
      let batch: RockBatch | null = null;
      const id = ++requests;
      const clear = (): void => {
        if (batch) batches.delete(batch);
        for (const child of holder.children) (child as THREE.Mesh).geometry.dispose();
        holder.clear();
      };
      const show = (reply: GeologyReply): void => {
        clear();
        batch = { rocks: reply.rocks, sun: reply.sun };
        batches.add(batch);
        for (const stack of reply.stacks) holder.add(stackMesh(stack, terrainSurface()));
        for (const water of reply.water) holder.add(...creekMeshes(water, creekMaterials));
      };
      const before = shown.get(index);
      // Water is laid on the detailed ground only, so it is not carried over.
      if (before) {
        show({ ...before.reply, water: lod === 0 ? before.reply.water : [] });
        shown.set(index, { owner: id, reply: before.reply });
      }
      waiting.set(id, (reply) => {
        shown.set(index, { owner: id, reply });
        show(reply);
      });
      worker.postMessage({ id, index, lod, sun } satisfies GeologyRequest);
      return {
        objects: [holder],
        dispose() {
          waiting.delete(id);
          if (shown.get(index)?.owner === id) shown.delete(index);
          clear();
        },
      };
    },
    update({ camera, originS, quality, time }) {
      flow.value = time;
      pool.render(batches, camera, originS, quality === 'low');
    },
  };
};
