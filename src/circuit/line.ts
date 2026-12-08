/**
 * The racing line and how fast a car can follow it. The line is the centre line
 * pulled tight inside the track limits: each point is moved towards the middle
 * of its neighbours, across the track only, over coarse then fine spans, which
 * straightens the path and so opens up the corners. The speed profile then
 * takes the fastest each point allows at a given share of the car's grip, and
 * works back from every corner so the car is slowed in time for it.
 */
import { cornerHelp } from '../car/physics';
import type { CarSpec } from '../car/catalog/types';
import { clamp } from '../core/math';
import type { Track } from './track';

const GRAVITY = 9.81;
const AIR = 1.2;

export interface RacingLine {
  /** Offset across the track at each sample. */
  readonly offset: Float64Array;
  readonly x: Float64Array;
  readonly z: Float64Array;
  /** Unsigned curvature of the line, 1/m. */
  readonly bend: Float64Array;
}

/** Room left between the line and the edge of the asphalt, m. */
const EDGE = 1.6;
const PASSES: ReadonlyArray<readonly [span: number, rounds: number]> = [[24, 150], [12, 200], [6, 300], [3, 400], [1, 400]];

export function racingLine(track: Track): RacingLine {
  const n = track.count;
  const limit = track.halfWidth - EDGE;
  const rx = new Float64Array(n);
  const rz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    rx[i] = Math.cos(track.heading[i]!);
    rz[i] = Math.sin(track.heading[i]!);
  }
  const offset = new Float64Array(n);
  const px = (i: number): number => track.x[i]! + offset[i]! * rx[i]!;
  const pz = (i: number): number => track.z[i]! + offset[i]! * rz[i]!;
  for (const [span, rounds] of PASSES) {
    for (let r = 0; r < rounds; r++) {
      for (let i = 0; i < n; i++) {
        const a = (i - span + n) % n;
        const b = (i + span) % n;
        const mx = (px(a) + px(b)) / 2 - px(i);
        const mz = (pz(a) + pz(b)) / 2 - pz(i);
        offset[i] = clamp(offset[i]! + 0.5 * (mx * rx[i]! + mz * rz[i]!), -limit, limit);
      }
    }
  }
  const x = new Float64Array(n);
  const z = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = px(i);
    z[i] = pz(i);
  }
  const bend = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // Circumradius of three points a few metres apart.
    const a = (i - 3 + n) % n;
    const b = (i + 3) % n;
    const abx = x[i]! - x[a]!;
    const abz = z[i]! - z[a]!;
    const bcx = x[b]! - x[i]!;
    const bcz = z[b]! - z[i]!;
    const cross = abx * bcz - abz * bcx;
    const lengths = Math.hypot(abx, abz) * Math.hypot(bcx, bcz) * Math.hypot(x[b]! - x[a]!, z[b]! - z[a]!);
    bend[i] = lengths > 0 ? Math.abs((2 * cross) / lengths) : 0;
  }
  return { offset, x, z, bend };
}

/** Sideways grip the car has at `speed` on its own tyres and wings, with the aids' help. */
export function cornerGrip(spec: CarSpec, speed: number, assisted: boolean): number {
  const capacity = spec.grip * (GRAVITY + (0.5 * AIR * spec.downforceArea * speed * speed) / spec.mass);
  return capacity * (assisted ? cornerHelp(spec, speed) : 1);
}

export interface Pace {
  /** Share of the cornering grip used. */
  readonly corner: number;
  /** Share of the braking grip used. */
  readonly brake: number;
  /** Share of the car's top speed it will go to; 1 unless given. */
  readonly top?: number;
}

/** The fastest a car of figures `spec` should be going at each sample of `line`. */
export function speedProfile(track: Track, line: RacingLine, spec: CarSpec, pace: Pace, assisted = true): Float64Array {
  const n = track.count;
  const spacing = track.length / n;
  const speeds = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const k = Math.max(line.bend[i]!, 1e-5);
    // v² k = grip(v): a few rounds settle the downforce term.
    let v = 40;
    for (let r = 0; r < 6; r++) v = Math.sqrt((pace.corner * cornerGrip(spec, v, assisted)) / k);
    speeds[i] = Math.min(v, spec.topSpeed * (pace.top ?? 1));
  }
  const braking = (v: number): number =>
    pace.brake * Math.min(spec.brakeForce / spec.mass, cornerGrip(spec, v, false));
  // Backwards round the lap twice, so the corner after the line is seen from before it.
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 2 * n - 1; j >= 0; j--) {
      const i = j % n;
      const next = speeds[(i + 1) % n]!;
      speeds[i] = Math.min(speeds[i]!, Math.sqrt(next * next + 2 * braking(next) * spacing));
    }
  }
  return speeds;
}
