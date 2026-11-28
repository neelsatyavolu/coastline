/** The hillside carried over the bore, drawn with the terrain's own material. */
import * as THREE from 'three';
import { clamp01, lerp } from '../../core/math';
import { noise2 } from '../../core/noise';
import { CHUNK_LENGTH, type Lod } from '../chunkTypes';
import { gridIndex } from '../terrainMesh';
import { lateralX } from '../road';
import { sunVisibility, type SunDirection } from '../sunShadow';
import type { Tunnel } from '../tunnels';
import { LID_LAND, LID_SEA, lidHeight } from './shape';

const COLUMNS = 30;
const ROW_STEP: Record<Lod, number> = { 0: 3, 1: 12 };

/** The roof's ground within the chunk at `s0`, or null if the bore is elsewhere. */
export function lidGeometry(tunnel: Tunnel, s0: number, lod: Lod, sun: SunDirection): THREE.BufferGeometry | null {
  const a = Math.max(tunnel.start, s0);
  const b = Math.min(tunnel.end, s0 + CHUNK_LENGTH);
  if (a >= b) return null;
  const rows = Math.max(1, Math.ceil((b - a) / ROW_STEP[lod]));
  const count = (rows + 1) * COLUMNS;
  const position = new Float32Array(count * 3);
  const splat = new Float32Array(count * 4);
  for (let i = 0; i <= rows; i++) {
    const s = lerp(a, b, i / rows);
    for (let j = 0; j < COLUMNS; j++) {
      const u = lerp(LID_LAND, LID_SEA, j / (COLUMNS - 1));
      const x = lateralX(s, u);
      const y = lidHeight(s, u, tunnel.start, tunnel.end);
      const v = i * COLUMNS + j;
      position.set([x, y, -(s - s0)], v * 3);
      const stony = clamp01(0.25 + noise2(s / 7, u / 5, 1311) * 0.5);
      const dry = clamp01(0.55 + 0.9 * noise2(x / 74, s / 74, 64));
      splat.set([stony, 0, dry, sunVisibility(x, y, -s, sun)], v * 4);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('splat', new THREE.BufferAttribute(splat, 4));
  // The terrain's grid faces up for rows running down the road.
  geometry.setIndex(new THREE.BufferAttribute(gridIndex(rows, COLUMNS), 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
