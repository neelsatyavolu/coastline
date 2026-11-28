/**
 * Speed limits through the sharp bends, worked out once per bend and driver
 * type. Each profile holds, every STEP metres, the fastest a car can be going
 * and still brake at `decel` to a speed that keeps its sideways acceleration
 * under `lateral` all through the section.
 */
import { BEND_SPACING, bendInCell, type Bend } from './bends';
import { roadCurvature } from './road';

const STEP = 2;
/** Profiles plan braking from this speed down; faster than this, braking starts beyond the profile. */
const PLAN_FROM = 65;
/** Curvature is read this far either side of a section, for the road's own bends leading into it. */
const EDGE = 20;
/** Profiles and curvature runs kept before starting afresh. */
const KEEP = 160;

interface Profile {
  readonly from: number;
  readonly speeds: Float32Array;
}

/** Profiles by lateral and braking limits, then by cell and direction. */
const profiles = new Map<number, Map<number, Profile | null>>();
let held = 0;
/** Curvature of each section every STEP metres from `start - EDGE`, shared by all its profiles. */
const curvatures = new Map<number, Float32Array>();

function curvatureOf(cell: number, bend: Bend): Float32Array {
  let k = curvatures.get(cell);
  if (!k) {
    const count = Math.ceil((bend.end - bend.start + 2 * EDGE) / STEP) + 1;
    k = new Float32Array(count);
    for (let i = 0; i < count; i++) k[i] = Math.abs(roadCurvature(bend.start - EDGE + i * STEP));
    curvatures.set(cell, k);
    if (curvatures.size > KEEP) curvatures.delete(curvatures.keys().next().value!);
  }
  return k;
}

function build(cell: number, dir: 1 | -1, lateral: number, decel: number): Profile | null {
  const bend = bendInCell(cell);
  if (!bend) return null;
  const k = curvatureOf(cell, bend);
  const runUp = Math.ceil((PLAN_FROM * PLAN_FROM) / (2 * decel) / STEP);
  const count = k.length + runUp;
  const speeds = new Float32Array(count);
  // Up the road the run-up comes first; down it, last.
  const from = dir > 0 ? bend.start - EDGE - runUp * STEP : bend.start - EDGE;
  const corner = (i: number): number => {
    const j = dir > 0 ? i - runUp : i;
    const bendK = j >= 0 && j < k.length ? k[j]! : 0;
    return bendK > 0 ? Math.sqrt(lateral / bendK) : Infinity;
  };
  const gain = 2 * decel * STEP;
  if (dir > 0) {
    let next = Infinity;
    for (let i = count - 1; i >= 0; i--) speeds[i] = next = Math.min(corner(i), Math.sqrt(next * next + gain));
  } else {
    let next = Infinity;
    for (let i = 0; i < count; i++) speeds[i] = next = Math.min(corner(i), Math.sqrt(next * next + gain));
  }
  return { from, speeds };
}

function profile(cell: number, dir: 1 | -1, lateral: number, decel: number): Profile | null {
  const limits = Math.round(lateral * 1000) * 1000 + Math.round(decel * 100);
  let byCell = profiles.get(limits);
  if (!byCell) profiles.set(limits, byCell = new Map());
  const key = cell * 2 + (dir > 0 ? 1 : 0);
  let found = byCell.get(key);
  if (found === undefined) {
    found = build(cell, dir, lateral, decel);
    byCell.set(key, found);
    // A long drive passes many bends: start again rather than keep them all.
    if (++held > KEEP) {
      profiles.clear();
      held = 0;
    }
  }
  return found;
}

const read = (p: Profile, s: number): number => {
  const at = (s - p.from) / STEP;
  if (at < 0 || at > p.speeds.length - 1) return Infinity;
  const i = Math.floor(at);
  const a = p.speeds[i]!;
  const b = p.speeds[Math.min(i + 1, p.speeds.length - 1)]!;
  return a + (b - a) * (at - i);
};

/**
 * The fastest a car at `s` travelling `dir` may go for every curve ahead (not
 * only the sharp sections), taking `grip` m/s² sideways and braking at `decel`.
 * A plain scan; for one or two cars (the rival, police units), not traffic.
 */
export function cornerSpeed(s: number, dir: 1 | -1, decel: number, grip = 9.5): number {
  let limit = 150;
  for (let d = 0; 2 * decel * d < limit * limit; d += 4) {
    const k = Math.abs(roadCurvature(s + dir * d));
    limit = Math.min(limit, Math.sqrt(grip / Math.max(k, 1e-4) + 2 * decel * d));
  }
  return limit;
}

/**
 * The fastest a car at `s` travelling `dir` may go for the sharp bends, keeping
 * under `lateral` m/s² round them and braking at no more than `decel`.
 * Infinity away from any section.
 */
export function bendLimit(s: number, dir: 1 | -1, lateral: number, decel: number): number {
  const cell = Math.floor(s / BEND_SPACING);
  let limit = Infinity;
  for (let c = cell - 1; c <= cell + 1; c++) {
    const p = profile(c, dir, lateral, decel);
    if (p) limit = Math.min(limit, read(p, s));
  }
  return limit;
}
