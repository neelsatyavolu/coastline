/**
 * How tightly each car really turns for the lock the simple steering sum gives,
 * found by driving it round a few circles on a flat plain, once per car and
 * road surface.
 */
import { clamp } from '../core/math';
import { surfaceGrip } from '../world/conditions/grip';
import type { CarSpec } from './catalog/types';
import { spawn, speedOf, stepCar, steeringLimit, type CarState, type Ground } from './physics';

const STEP = 1 / 120;
const SETTLE_STEPS = 200;
const SPEEDS = [8, 16, 26, 38, 52, 68] as const;
/** Sideways accelerations on a dry road, m/s². */
const PULLS = [2, 6, 10, 13] as const;
/** The share by which lock falls short per (m/s)², as the car's stability control reckons it. */
const UNDERSTEER = 0.0006;

const PLAIN: Ground = {
  corridor: { coords: (x, z) => ({ s: -z, u: x }), heading: () => 0, right: () => 1e6, left: () => -1e6 },
  offroad: () => 0, grade: () => 0, strip: () => 1e6,
};

const tables = new Map<string, readonly number[][]>();

const simpleLock = (spec: CarSpec, speed: number, curvature: number): number =>
  Math.atan(spec.wheelbase * curvature * (1 + UNDERSTEER * speed * speed));

/** Curvature the car settles to over what was asked for. */
function measure(spec: CarSpec, speed: number, pull: number): number {
  const wanted = (pull * surfaceGrip.value) / (speed * speed);
  const steer = Math.min(1, simpleLock(spec, speed, wanted) / steeringLimit(spec, speed));
  let car: CarState = { ...spawn(0), heading: 0, vf: speed };
  for (let i = 0; i < SETTLE_STEPS; i++) {
    const controls = {
      steer, throttle: clamp((speed - speedOf(car)) * 0.5, 0, 1), brake: 0,
      handbrake: false, shiftUp: false, shiftDown: false, analogue: true,
    };
    car = stepCar(car, controls, { spec, assist: 'full', transmission: 'auto', ground: PLAIN }, STEP).car;
  }
  const lock = Math.tan(steer * steeringLimit(spec, speed)) / (spec.wheelbase * (1 + UNDERSTEER * speed * speed));
  return clamp(car.yawRate / Math.max(1, speedOf(car)) / lock, 0.5, 4);
}

function tableFor(spec: CarSpec): readonly number[][] {
  // The road's grip is part of what was measured.
  const key = `${spec.id} ${surfaceGrip.value}`;
  const found = tables.get(key);
  if (found) return found;
  const table = SPEEDS.map((speed) => PULLS.map((pull) => measure(spec, speed, pull)));
  tables.set(key, table);
  return table;
}

/** Where `x` falls among `points`: the index below it and the share of the way to the next. */
function between(points: readonly number[], x: number): [number, number] {
  let i = 0;
  while (i < points.length - 2 && x > points[i + 1]!) i++;
  return [i, clamp((x - points[i]!) / (points[i + 1]! - points[i]!), 0, 1)];
}

/** The front wheel angle that turns this car at `curvature`, 1/m, at `speed`. */
export function lockFor(spec: CarSpec, speed: number, curvature: number): number {
  const table = tableFor(spec);
  const [i, a] = between(SPEEDS, speed);
  const [j, b] = between(PULLS, (Math.abs(curvature) * speed * speed) / surfaceGrip.value);
  const low = table[i]![j]! * (1 - b) + table[i]![j + 1]! * b;
  const high = table[i + 1]![j]! * (1 - b) + table[i + 1]![j + 1]! * b;
  return simpleLock(spec, speed, curvature / (low * (1 - a) + high * a));
}
