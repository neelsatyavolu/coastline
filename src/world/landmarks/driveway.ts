/** A gravel ribbon draped over the ground between the verge and a site. */
import * as THREE from 'three';
import { smoothstep } from '../../core/math';
import { CHUNK_LENGTH, type Lod } from '../chunkTypes';
import { sceneX } from '../lanes';
import { roadSurfaceOffset, roadY } from '../road';
import { createMeshGround, gridIndex } from '../terrainMesh';
import { SHOULDER } from '../terrain';
import type { Driveway } from './placement';
import { S, type Surface } from './surfaces';

/** Metres across, and what lies there: verge, gravel, wheel rut or the grassy crown. */
const SECTION = [
  [-1.75, 'verge'], [-1.3, 'gravel'], [-0.95, 'rut'], [-0.6, 'rut'], [-0.28, 'gravel'], [0, 'crown'],
  [0.28, 'gravel'], [0.6, 'rut'], [0.95, 'rut'], [1.3, 'gravel'], [1.75, 'verge'],
] as const;
const COLUMNS = SECTION.map(([offset]) => offset);
const ROWS = 28;
/** Metres the ribbon runs on past the track's end, to meet the yard. */
const TAIL = 3.5;

/** Geometry in chunk-local space, painted as the landmark gravel. */
export function drivewayGeometry(
  track: Driveway, s0: number, lod: Lod, yard: Surface = S.gravel,
): THREE.BufferGeometry {
  const ground = createMeshGround(s0, lod);
  const count = (ROWS + 1) * COLUMNS.length;
  const position = new Float32Array(count * 3);
  const colour = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const surf = new Float32Array(count * 4);
  const sway = new Float32Array(count);
  const tone = new THREE.Color(S.gravel.colour);
  const tones = {
    gravel: tone,
    rut: new THREE.Color(S.dirt.colour).multiplyScalar(0.85),
    verge: new THREE.Color(0x6a6234),
    crown: new THREE.Color(0x77723c),
  };
  const c = new THREE.Color();
  const there = new THREE.Color(yard.colour);
  const reach = 1 + TAIL / Math.abs(track.end.u - track.mouth.u);
  for (let i = 0; i <= ROWS; i++) {
    const t = (i / ROWS) * reach;
    const u = track.mouth.u + (track.end.u - track.mouth.u) * t;
    const s = track.mouth.s + (track.end.s - track.mouth.s) * smoothstep(0, 1, Math.min(1, t));
    // Flared where it meets the road, then a single lane.
    const spent = smoothstep(reach - 0.14, reach, t);
    const width = 1 + smoothstep(0.25, 0, t) * 0.9 - spent * 0.45;
    COLUMNS.forEach((offset, j) => {
      const v = i * COLUMNS.length + j;
      const at = s + offset * width;
      const near = Math.abs(u) < SHOULDER + 3;
      const base = near
        ? Math.max(ground(at, u), roadY(at) + roadSurfaceOffset(at, u) - 0.12)
        : ground(at, u);
      const edge = j === 0 || j === COLUMNS.length - 1;
      // It dips beneath the yard's gravel rather than lying across it.
      const lift = 0.09 - 0.052 * smoothstep(0.62, 0.9, t);
      position.set([sceneX(at, u), base + (edge ? -0.05 : lift - spent * 0.03), -(at - s0)], v * 3);
      // The track loses itself in the yard it leads to, and its very end thins
      // away into the soil so that no ruled edge shows.
      const arrived = smoothstep(0.55, reach - 0.08, t);
      c.copy(tones[SECTION[j]![1]]).lerp(there, SECTION[j]![1] === 'rut' ? arrived * 0.6 : arrived)
        .lerp(tones.verge, spent);
      colour.set([c.r, c.g, c.b], v * 3);
      uv.set([u / S.gravel.tile, at % (CHUNK_LENGTH * 4) / S.gravel.tile], v * 2);
      surf.set([S.gravel.layer, S.gravel.roughness, 0, 0], v * 4);
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('surf', new THREE.BufferAttribute(surf, 4));
  geometry.setAttribute('sway', new THREE.BufferAttribute(sway, 1));
  const index = gridIndex(ROWS, COLUMNS.length);
  // Seaward tracks run the other way across, which would turn them face down.
  if (track.end.u > track.mouth.u) {
    for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2]!, index[i + 1]!];
  }
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
