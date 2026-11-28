/**
 * Distance to the shore and to the nearest rock, kept in a ring of texture rows
 * that follows the car. The water reads it to break waves and lay foam.
 */
import * as THREE from 'three';
import { smoothstep } from '../../core/math';
import { noise1 } from '../../core/noise';
import { lateralX } from '../road';
import { shoreline } from '../terrainMesh';
import { SHOULDER, canyonFactor } from '../terrain';
import { rockEdge, rocksAround, type Rock } from './rocks';

/** Metres of road per texture row. */
export const ROW = 4;
export const ROWS = 512;
export const COLUMNS = 96;
/** Columns cover this far landward (negative) to seaward of the waterline. */
export const ACROSS_MIN = -16;
export const ACROSS_STEP = 2;
const ACROSS_MAX = ACROSS_MIN + (COLUMNS - 1) * ACROSS_STEP;
const BEHIND = 90;
const AHEAD = 400;
const SEARCH_LIMIT = 24;
const NOWHERE = 400;

const lineCache = new Map<number, number>();

/** World X of the waterline at distance `s`. */
export function waterlineX(s: number): number {
  return lateralX(s, SHOULDER + shoreline(s));
}

function rowLine(k: number): number {
  let x = lineCache.get(k);
  if (x === undefined) {
    x = waterlineX(k * ROW);
    if (lineCache.size > 1500) lineCache.delete(lineCache.keys().next().value!);
    lineCache.set(k, x);
  }
  return x;
}

/** Distance from (x, s) to the segment (ax, as)-(bx, bs). */
function toSegment(x: number, s: number, ax: number, as: number, bx: number, bs: number): number {
  const dx = bx - ax;
  const ds = bs - as;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (s - as) * ds) / (dx * dx + ds * ds)));
  return Math.hypot(x - ax - dx * t, s - as - ds * t);
}

/**
 * One row of the field: (shore distance, rock distance, sandiness) per column.
 * Shore distance is negative on the landward side.
 */
export function fieldRow(k: number, lineAt: (row: number) => number, rocks: readonly Rock[]): Float32Array {
  const out = new Float32Array(COLUMNS * 3);
  const line = lineAt(k);
  const s = k * ROW;
  const sand = Math.max(canyonFactor(s), smoothstep(0.34, 0.62, noise1(s / 330, 881)));
  const near = rocks.filter((rock) => Math.abs(rock.s - s) < rock.radius + 70);
  for (let j = 0; j < COLUMNS; j++) {
    const across = ACROSS_MIN + j * ACROSS_STEP;
    const x = line + across;
    // Nothing farther along the coast than `across` can be nearer.
    const reach = Math.min(SEARCH_LIMIT, Math.ceil(Math.abs(across) / ROW) + 1);
    let shore = Infinity;
    for (let i = -reach; i < reach; i++) {
      shore = Math.min(shore, toSegment(x, s, lineAt(k + i), (k + i) * ROW, lineAt(k + i + 1), (k + i + 1) * ROW));
    }
    let rockDistance = NOWHERE;
    for (const rock of near) {
      const edge = rockEdge(rock, Math.atan2(s - rock.s, x - rock.x));
      rockDistance = Math.min(rockDistance, Math.hypot(x - rock.x, s - rock.s) - edge);
    }
    out.set([across < 0 ? -shore : shore, rockDistance, sand], j * 3);
  }
  return out;
}

export interface ShoreField {
  readonly line: THREE.DataTexture;
  readonly field: THREE.DataTexture;
  /**
   * Fills in up to `budget` missing rows, nearest the car first. Returns the
   * stretch of road (from, to) that is complete around the car.
   */
  update(carS: number, budget: number): readonly [number, number];
}

function ringTexture(width: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(
    new Uint16Array(width * ROWS * 4), width, ROWS, THREE.RGBAFormat, THREE.HalfFloatType,
  );
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export const rowSlot = (k: number): number => ((k % ROWS) + ROWS) % ROWS;

export function createShoreField(): ShoreField {
  const line = ringTexture(1);
  const field = ringTexture(COLUMNS);
  const lineData = line.image.data as Uint16Array;
  const fieldData = field.image.data as Uint16Array;
  const held = new Int32Array(ROWS).fill(-1_000_000);
  const half = THREE.DataUtils.toHalfFloat;
  let unsent = 0;
  const span: [number, number] = [0, 0];

  const write = (k: number): void => {
    const slot = rowSlot(k);
    const values = fieldRow(k, rowLine, rocksAround(k * ROW));
    lineData[slot * 4] = half(rowLine(k));
    for (let j = 0; j < COLUMNS; j++) {
      const o = (slot * COLUMNS + j) * 4;
      fieldData[o] = half(values[j * 3]!);
      fieldData[o + 1] = half(values[j * 3 + 1]!);
      fieldData[o + 2] = half(values[j * 3 + 2]!);
    }
    held[slot] = k;
  };

  return {
    line,
    field,
    update(carS, budget) {
      const here = Math.floor(carS / ROW);
      let left = budget;
      for (let step = 0; step <= AHEAD && left > 0; step++) {
        const rows = step === 0 || step > BEHIND ? [here + step] : [here + step, here - step];
        for (const k of rows) {
          if (held[rowSlot(k)] === k) continue;
          write(k);
          left--;
          unsent++;
        }
      }
      // Rows far ahead can wait a few frames and share one upload.
      if (unsent >= 6 || (unsent > 0 && left === budget)) {
        line.needsUpdate = field.needsUpdate = true;
        unsent = 0;
      }
      let from = here;
      let to = here;
      while (from > here - BEHIND && held[rowSlot(from - 1)] === from - 1) from--;
      while (to < here + AHEAD && held[rowSlot(to + 1)] === to + 1) to++;
      span[0] = from * ROW;
      span[1] = to * ROW;
      return span;
    },
  };
}

export const SHORE_GLSL = /* glsl */ `
uniform sampler2D uShoreLine;
uniform sampler2D uShoreField;
uniform float uOrigin;
uniform vec2 uShoreSpan;
/** x: metres off the shore, y: metres to a rock, z: sandy cove, w: how far to trust it. */
vec4 shoreSample(vec2 p) {
  float known = smoothstep(uShoreSpan.x, uShoreSpan.x + 90.0, p.y)
    * (1.0 - smoothstep(uShoreSpan.y - 60.0, uShoreSpan.y, p.y));
  if (known <= 0.0) return vec4(400.0, 400.0, 0.0, 0.0);
  float v = ((uOrigin - p.y) / ${ROW.toFixed(1)} + 0.5) / ${ROWS.toFixed(1)};
  float across = p.x - textureLod(uShoreLine, vec2(0.5, v), 0.0).r;
  float u = clamp((across - ${ACROSS_MIN.toFixed(1)}) / ${ACROSS_STEP.toFixed(1)} + 0.5, 0.5,
    ${(COLUMNS - 0.5).toFixed(1)}) / ${COLUMNS.toFixed(1)};
  vec3 held = textureLod(uShoreField, vec2(u, v), 0.0).rgb;
  float beyond = max(0.0, across - ${ACROSS_MAX.toFixed(1)});
  return vec4(held.x + beyond, held.y + beyond, held.z, known);
}
`;
