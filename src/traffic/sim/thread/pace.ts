/** How the car's speed may develop over the plan: what its engine, its brakes and the bends ahead allow. */
import type { CarSpec } from '../../../car/catalog/types';
import { surfaceGrip } from '../../../world/conditions/grip';
import { roadCurvature } from '../../../world/road';
import { perMetre } from '../state';
import { TICK, TICKS } from './forecast';

const AIR = 1.2;
const CELL = 6;
const KEEP = 4000;
/** Hardest braking for a bend come upon late, on a dry road, m/s². */
const BEND_MOST = 9;
const curvatures = new Map<number, number>();

/** The road's curvature near `s`, remembered: it is asked for again on every plan. */
export function curvatureNear(s: number): number {
  const cell = Math.round(s / CELL);
  let k = curvatures.get(cell);
  if (k === undefined) {
    if (curvatures.size > KEEP) curvatures.clear();
    curvatures.set(cell, k = roadCurvature(cell * CELL));
  }
  return k;
}

const powers = new Map<string, number>();
function power(spec: CarSpec): number {
  let most = powers.get(spec.id);
  if (most === undefined) {
    most = Math.max(...spec.torque.map(([rpm, torque]) => (rpm * torque * Math.PI) / 30)) * spec.efficiency;
    powers.set(spec.id, most);
  }
  return most;
}

/** Acceleration at full throttle, m/s²; a little under what the car can really do. */
export function pull(spec: CarSpec, speed: number): number {
  const drag = (0.5 * AIR * spec.dragArea * speed * speed) / spec.mass;
  if (speed >= spec.topSpeed - 0.5) return 0;
  return Math.max(0, Math.min(7.5 * surfaceGrip.value, (0.85 * power(spec)) / (spec.mass * Math.max(speed, 5))) - drag);
}

/** Speed limits from here on, every CELL metres of distance, for the bends and the braking they need. */
export function bendLimits(s: number, speed: number, cruise: number, pullLimit: number, braking: number): Float64Array {
  const reach = speed * TICK * TICKS + 12 * TICKS + (cruise * cruise) / (2 * braking);
  const limits = new Float64Array(Math.ceil(reach / CELL) + 2);
  let next = cruise;
  for (let i = limits.length - 1; i >= 0; i--) {
    const bend = Math.sqrt(pullLimit / Math.max(1e-5, Math.abs(curvatureNear(s + i * CELL))));
    next = Math.min(cruise, bend, Math.sqrt(next * next + 2 * braking * CELL));
    limits[i] = next;
  }
  return limits;
}

export interface Pace {
  readonly s: Float64Array;
  readonly v: Float64Array;
}

/** Change speed by `accel` for `seconds`, or until `until` m/s is reached, which is then held; then go again. */
export interface Tactic {
  readonly accel: number;
  readonly seconds: number;
  readonly until?: number;
}

export const FLAT_OUT: Tactic = { accel: Infinity, seconds: Infinity };

/** The speeds and places a tactic leads to. */
export function rollOut(spec: CarSpec, s: number, speed: number, limits: Float64Array, tactic: Tactic): Pace {
  const out = { s: new Float64Array(TICKS + 1), v: new Float64Array(TICKS + 1) };
  out.s[0] = s;
  out.v[0] = speed;
  const along = perMetre(s);
  let v = speed;
  let at = s;
  for (let i = 1; i <= TICKS; i++) {
    const before = v;
    const most = v + pull(spec, v) * TICK;
    if ((i - 1) * TICK >= tactic.seconds - 1e-6) v = most;
    else v = Math.min(most, v + tactic.accel * TICK);
    if (tactic.until !== undefined && (i - 1) * TICK < tactic.seconds) v = tactic.accel < 0 ? Math.max(v, Math.min(before, tactic.until)) : Math.min(v, Math.max(before, tactic.until));
    v = Math.max(0, v);
    const limit = limits[Math.min(limits.length - 1, Math.max(0, Math.round((at - s) / CELL)))]!;
    // Over the limit, it brakes for the bend as hard as it may.
    if (v > limit) v = Math.max(limit, Math.min(v, before - BEND_MOST * surfaceGrip.value * TICK));
    v = Math.max(0, v);
    at += ((before + v) / 2) * TICK * along;
    out.s[i] = at;
    out.v[i] = v;
  }
  return out;
}
