/**
 * A closed circuit as data: the centre line sampled every STEP metres along a
 * closed centripetal Catmull-Rom spline through the layout's points, with the
 * height, heading and curvature at each sample. Queries map a world point to
 * distance round the lap `s` and offset `u` across the track, positive to the
 * right of the direction of racing. Headings follow the car's: 0 faces -Z and
 * they grow turning right. Pure apart from the cached lookup grid.
 */
import * as THREE from 'three';
import { clamp } from '../core/math';

export const STEP = 2;

export interface LayoutPoint {
  /** Plan position: x to the east, y to the north (world -Z). */
  readonly x: number;
  readonly y: number;
  /** Height of the track there, m. */
  readonly h: number;
}

export interface Track {
  readonly length: number;
  readonly count: number;
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly y: Float64Array;
  readonly heading: Float64Array;
  /** Signed, 1/m: positive bends right. */
  readonly curvature: Float64Array;
  /** Half the width of the asphalt, m. */
  readonly halfWidth: number;
  /** Offset of the walls on open track, m. */
  readonly wall: number;
  /** Offsets of the walls at each sample on the right and left: nearer on the inside of tight corners. */
  readonly wallRight: Float64Array;
  readonly wallLeft: Float64Array;
}

export interface TrackOptions {
  readonly halfWidth: number;
  readonly wall: number;
}

/** Wraps a distance into [0, length). */
export const wrapS = (track: Track, s: number): number => ((s % track.length) + track.length) % track.length;

const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** On the inside of a corner the wall stands no further out than this share of its radius. */
const INSIDE_SHARE = 0.75;
/** Run-off kept beyond the asphalt even there, m. */
const MIN_RUNOFF = 4;
/** Corners this near either way pull the wall in, m. */
const WALL_REACH = 30;

export function buildTrack(points: readonly LayoutPoint[], options: TrackOptions): Track {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p.x, p.h, -p.y)), true, 'centripetal');
  const rough = curve.getLength();
  const count = Math.round(rough / STEP);
  const spaced = curve.getSpacedPoints(count).slice(0, count);
  const x = new Float64Array(count);
  const z = new Float64Array(count);
  const y = new Float64Array(count);
  spaced.forEach((p, i) => {
    x[i] = p.x;
    y[i] = p.y;
    z[i] = p.z;
  });
  let length = 0;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    length += Math.hypot(x[j]! - x[i]!, z[j]! - z[i]!);
  }
  const heading = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const a = (i - 1 + count) % count;
    const b = (i + 1) % count;
    heading[i] = Math.atan2(x[b]! - x[a]!, -(z[b]! - z[a]!));
  }
  const curvature = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const a = (i - 2 + count) % count;
    const b = (i + 2) % count;
    curvature[i] = wrapAngle(heading[b]! - heading[a]!) / (4 * (length / count));
  }
  const reach = Math.round(WALL_REACH / (length / count));
  const wallRight = new Float64Array(count);
  const wallLeft = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    let right = 0;
    let left = 0;
    for (let d = -reach; d <= reach; d++) {
      const k = curvature[(i + d + count) % count]!;
      right = Math.max(right, k);
      left = Math.max(left, -k);
    }
    const inside = (k: number): number =>
      clamp(INSIDE_SHARE / Math.max(k, 1e-6), options.halfWidth + MIN_RUNOFF, options.wall);
    wallRight[i] = inside(right);
    wallLeft[i] = inside(left);
  }
  return { length, count, x, z, y, heading, curvature, ...options, wallRight, wallLeft };
}

/** Linear read of a per-sample array at distance `s`. */
export function sampleAt(track: Track, values: Float64Array, s: number): number {
  const at = wrapS(track, s) / (track.length / track.count);
  const i = Math.floor(at) % track.count;
  const j = (i + 1) % track.count;
  const t = at - Math.floor(at);
  return values[i]! + (values[j]! - values[i]!) * t;
}

export function headingAt(track: Track, s: number): number {
  const at = wrapS(track, s) / (track.length / track.count);
  const i = Math.floor(at) % track.count;
  const j = (i + 1) % track.count;
  const t = at - Math.floor(at);
  return track.heading[i]! + wrapAngle(track.heading[j]! - track.heading[i]!) * t;
}

/** World X and Z of the point `u` to the right of the centre line at `s`. */
export function pointAt(track: Track, s: number, u = 0): { x: number; z: number } {
  const h = headingAt(track, s);
  return { x: sampleAt(track, track.x, s) + Math.cos(h) * u, z: sampleAt(track, track.z, s) + Math.sin(h) * u };
}

/** Rise per metre along the track at `s`. */
export const gradeAt = (track: Track, s: number): number =>
  (sampleAt(track, track.y, s + 1) - sampleAt(track, track.y, s - 1)) / 2;

const CELL = 40;
const grids = new WeakMap<Track, Map<number, number[]>>();
const key = (cx: number, cz: number): number => (cx + 2048) * 4096 + (cz + 2048);

function gridOf(track: Track): Map<number, number[]> {
  let grid = grids.get(track);
  if (grid) return grid;
  grid = new Map();
  for (let i = 0; i < track.count; i++) {
    const k = key(Math.floor(track.x[i]! / CELL), Math.floor(track.z[i]! / CELL));
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  }
  grids.set(track, grid);
  return grid;
}

function nearestSample(track: Track, x: number, z: number): number {
  const grid = gridOf(track);
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  let best = -1;
  let bestD = Infinity;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      for (const i of grid.get(key(cx + dx, cz + dz)) ?? []) {
        const d = (track.x[i]! - x) ** 2 + (track.z[i]! - z) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }
  }
  if (best >= 0) return best;
  // Far from the track: look everywhere.
  for (let i = 0; i < track.count; i++) {
    const d = (track.x[i]! - x) ** 2 + (track.z[i]! - z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Distance round the lap and offset across the track of a world point. */
export function trackCoords(track: Track, x: number, z: number): { s: number; u: number } {
  const i = nearestSample(track, x, z);
  const spacing = track.length / track.count;
  // Onto whichever neighbouring segment the point lies along.
  const h = track.heading[i]!;
  const fx = Math.sin(h);
  const fz = -Math.cos(h);
  const along = (x - track.x[i]!) * fx + (z - track.z[i]!) * fz;
  const s = wrapS(track, i * spacing + clamp(along, -spacing, spacing));
  const c = pointAt(track, s);
  const hs = headingAt(track, s);
  return { s, u: (x - c.x) * Math.cos(hs) + (z - c.z) * Math.sin(hs) };
}
