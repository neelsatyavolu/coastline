/** Signs, walls, wires, studs and gravel in a window that travels with the car. */
import * as THREE from 'three';
import type { Feature, FeatureFactory, FrameContext } from '../../../game/feature';
import { hazed } from '../../atmosphere';
import { CHUNK_LENGTH } from '../../chunkTypes';
import type { SunDirection } from '../../sunShadow';
import { createKit } from '../kit';
import { buildBeasts, type Beasts } from '../models';
import { roadFinery } from '../roadSurface';
import { grazeShift, landmarkMaterial, loadSurfaces, type Surfaces } from '../material';
import { S } from '../surfaces';
import { layoutChunk, type ChunkRoadside, type PoolName } from './layout';
import { callBox, fenceStretch, mailbox, pebble, stud, wallSegment } from './models';
import { createPool, type Pool } from './pool';
import { paintSignAtlas, type SignAtlas } from './signAtlas';
import { createWires } from './wires';

/** Parapets reach back over both full-detail chunks behind; the rest only one. */
const BEHIND = 2;
/** Matches the last full-detail chunk; beyond it the worker draws plain walls. */
const AHEAD = 7;
/** Chunks ahead within which small things are worth drawing. */
const SMALL_AHEAD: Partial<Record<PoolName, number>> = {
  pebble: 1, stud: 4, mailbox: 4, fence: 3, cow: 4, horse: 4, sheep: 3,
};

function signMaterial(atlas: SignAtlas): THREE.Material {
  const material = new THREE.MeshStandardMaterial({
    map: atlas.texture, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.42, metalness: 0.15,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 cell;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = cell.xy + uv * cell.zw;');
    shader.fragmentShader = shader.fragmentShader
      // The back of a sign is bare, weathered aluminium.
      .replace('#include <map_fragment>', `#include <map_fragment>
        if (!gl_FrontFacing) diffuseColor.rgb = vec3(0.2, 0.21, 0.21);`)
      // Retroreflective sheeting stays legible against the light.
      .replace('#include <emissivemap_fragment>', 'if (gl_FrontFacing) totalEmissiveRadiance += diffuseColor.rgb * 0.24;');
  };
  material.customProgramCacheKey = () => 'road-sign';
  return hazed(material);
}

function studMaterial(): THREE.Material {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.18, metalness: 0.35, flatShading: true });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * 0.22;');
  };
  material.customProgramCacheKey = () => 'road-stud';
  return hazed(material);
}

function signPost(): THREE.BufferGeometry {
  const kit = createKit();
  kit.box(S.timberGrey, [0.1, 1, 0.1], [0, 0, 0]);
  return kit.build();
}

function createPools(
  surfaces: Surfaces, atlas: SignAtlas, models: Beasts, time: { value: number }, shift: { value: number },
): Record<PoolName, Pool> {
  const built = landmarkMaterial(surfaces);
  const grazing = landmarkMaterial(surfaces, { graze: time, grazeShift: shift });
  const lit = { name: 'lit', size: 1 };
  const stones = hazed(new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }));
  const pools: Record<PoolName, Pool> = {
    wallA: createPool(wallSegment(5), built, 240, lit),
    wallB: createPool(wallSegment(23), built, 240, lit),
    mailbox: createPool(mailbox(), built, 8, lit),
    sign: createPool(new THREE.PlaneGeometry(1, 1), signMaterial(atlas), 320, { name: 'cell', size: 4 }),
    post: createPool(signPost(), built, 160, lit),
    stud: createPool(stud(), studMaterial(), 360),
    pebble: createPool(pebble(), stones, 1000),
    fence: createPool(fenceStretch(), built, 220, lit),
    callBox: createPool(callBox(), built, 4, lit),
    cow: createPool(models.cow, grazing, 60, lit),
    horse: createPool(models.horse, grazing, 24, lit),
    sheep: createPool(models.sheep, grazing, 48, lit),
  };
  pools.cow.mesh.castShadow = pools.horse.mesh.castShadow = pools.sheep.mesh.castShadow = true;
  pools.wallA.mesh.castShadow = pools.wallB.mesh.castShadow = true;
  pools.post.mesh.castShadow = pools.mailbox.mesh.castShadow = pools.sign.mesh.castShadow = true;
  // Colours must exist before the shaders compile.
  const white = new THREE.Color(1, 1, 1);
  for (const name of ['stud', 'pebble'] as const) pools[name].mesh.setColorAt(0, white);
  return pools;
}

export const createRoadside: FeatureFactory = async ({ renderer, loader, sky }): Promise<Feature> => {
  const [surfaces, atlas] = await Promise.all([
    loadSurfaces(loader), paintSignAtlas(Math.min(8, renderer.capabilities.getMaxAnisotropy())),
  ]);
  const time = { value: 0 };
  const sun: SunDirection = [sky.sunDirection.x, sky.sunDirection.y, sky.sunDirection.z];
  const shift = { value: 0 };
  const pools = createPools(surfaces, atlas, buildBeasts(), time, shift);
  const wires = createWires();
  const group = new THREE.Group();
  group.add(wires.mesh, ...Object.values(pools).map((p) => p.mesh));
  const cache = new Map<number, ChunkRoadside>();
  const matrix = new THREE.Matrix4();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  let shown = Number.NaN;
  let low = false;
  let anchor = 0;

  const refill = (centre: number): void => {
    anchor = centre * CHUNK_LENGTH;
    shift.value = grazeShift(anchor);
    for (const pool of Object.values(pools)) pool.clear();
    wires.clear();
    for (let index = centre - BEHIND; index <= centre + AHEAD; index++) {
      const chunk = cache.get(index)!;
      const offset = index * CHUNK_LENGTH - anchor;
      const walls = index < centre - 1;
      for (const item of chunk.items) {
        if (walls && item.pool !== 'wallA' && item.pool !== 'wallB') continue;
        if (index - centre > (SMALL_AHEAD[item.pool] ?? AHEAD)) continue;
        if (low && (item.pool === 'pebble' || item.pool === 'sheep')) continue;
        const pool = pools[item.pool];
        matrix.copy(item.matrix);
        matrix.elements[14]! -= offset;
        pool.push(matrix, ...item.data);
        if (item.colour) pool.mesh.setColorAt(pool.mesh.count - 1, item.colour);
      }
      for (const [from, to] of walls ? [] : chunk.wires) {
        a.copy(from).setZ(from.z - offset);
        b.copy(to).setZ(to.z - offset);
        wires.span(a, b);
      }
    }
    for (const pool of Object.values(pools)) pool.commit();
    wires.commit();
  };

  return {
    group,
    update(frame: FrameContext) {
      const centre = Math.floor(Math.max(0, frame.carS) / CHUNK_LENGTH);
      const wantLow = frame.quality === 'low';
      roadFinery.value = wantLow ? 0 : 1;
      time.value = frame.time;
      if (centre !== shown || wantLow !== low) {
        // Lay out at most one new chunk per frame, then swap the whole window in.
        let missing = -Infinity;
        for (let index = centre + AHEAD; index >= centre - BEHIND; index--) {
          if (!cache.has(index)) missing = index;
        }
        if (missing !== -Infinity) cache.set(missing, layoutChunk(missing, atlas, sun));
        const complete = Array.from({ length: BEHIND + AHEAD + 1 }, (_, i) => centre - BEHIND + i).every((i) => cache.has(i));
        if (complete) {
          low = wantLow;
          shown = centre;
          refill(centre);
          for (const index of cache.keys()) {
            if (index < centre - BEHIND - 2 || index > centre + AHEAD + 2) cache.delete(index);
          }
        }
      }
      group.position.z = -(anchor - frame.originS);
      wires.resize(frame.renderHeight);
    },
  };
};
