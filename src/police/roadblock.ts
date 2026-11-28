/**
 * Roadblocks (level 3 and up): police cars parked at an angle across the road,
 * leaving one gap any of the drivable cars fits through, and from level 4 a
 * spike strip laid across that gap a little before the cars. Placed on a
 * straight, open stretch the player can see from far off, never near a bridge,
 * a tunnel, a sharp bend or a lane taper. Deterministic in `s`.
 */
import { landLimit } from '../car/barriers';
import { CARS } from '../car/catalog';
import { hash } from '../core/noise';
import type { Box } from '../traffic/sim/collision';
import { bendNear } from '../world/bends';
import { BRIDGE_SPACING, bridgeInCell } from '../world/bridges';
import { barrierSea, laneCount } from '../world/lanes';
import { lateralX, roadHeading } from '../world/road';
import { inTunnel } from '../world/tunnels';
import { UNIT_SIZE, type UnitKind } from './driver';
import { SPIKE_DEPTH } from './spikes';

/** The widest drivable car fits with 0.3 m either side; never narrower than this anyway. */
export const GAP = Math.max(Math.max(...CARS.map((c) => c.spec.halfWidth)) * 2 + 0.6, 3.6);
/** Clear road kept from each end of every bridge. */
export const BRIDGE_CLEAR = 100;
/** Metres before the cars that the spikes lie. */
export const SPIKE_LEAD = 30;
/** No car is left a slot narrower than this beside a barrier: too narrow for anyone. */
const SLIVER = 1.75;

export interface ParkedCar {
  readonly kind: UnitKind;
  readonly s: number;
  readonly u: number;
  /** Against the road's own heading, radians. */
  readonly yaw: number;
}

export interface RoadblockPlan {
  readonly s: number;
  readonly parked: readonly ParkedCar[];
  readonly cars: readonly Box[];
  /** Middle of the gap across the road. */
  readonly gapU: number;
  readonly spikes: Box | null;
}

const clearOfBridges = (s: number): boolean => {
  for (let cell = Math.floor(s / BRIDGE_SPACING) - 1; cell <= Math.floor(s / BRIDGE_SPACING) + 1; cell++) {
    const bridge = bridgeInCell(cell);
    if (Math.abs(s - bridge.centre) < bridge.halfSpan + BRIDGE_CLEAR) return false;
  }
  return true;
};

/** Whether a roadblock may stand at `s`. */
export function goodSite(s: number): boolean {
  if (!clearOfBridges(s) || bendNear(s, 350)) return false;
  for (let k = -200; k <= 200; k += 25) if (inTunnel(s + k)) return false;
  const lanes = laneCount(s);
  if (Math.abs(lanes - Math.round(lanes)) > 1e-6) return false;
  return Math.abs(laneCount(s - 80) - lanes) < 1e-6 && Math.abs(laneCount(s + 80) - lanes) < 1e-6;
}

/** The first good site at or beyond `from` travelling `dir`; `from` itself if none within 4 km. */
export function roadblockSite(from: number, dir: 1 | -1): number {
  for (let t = 0; t <= 4000; t += 20) {
    const s = from + dir * t;
    if (goodSite(s)) return s;
  }
  return from;
}

const across = (size: { halfLength: number; halfWidth: number }, yaw: number): number =>
  size.halfWidth * Math.abs(Math.cos(yaw)) + size.halfLength * Math.abs(Math.sin(yaw));

/** The angle at which a car reaches `half` across the road (or as near as it can). */
function angleFor(size: { halfLength: number; halfWidth: number }, half: number): number {
  let low = 0;
  let high = Math.atan2(size.halfLength, size.halfWidth);
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2;
    if (across(size, mid) < half) low = mid;
    else high = mid;
  }
  return low;
}

/**
 * Cars across [a, b], none reaching past `b` when the gap is above it
 * (`gapSide` +1) or past `a` when it is below (-1).
 */
function fill(s: number, a: number, b: number, gapSide: 1 | -1, seed: number, start: number): ParkedCar[] {
  const length = b - a;
  if (length < SLIVER) return [];
  const count = Math.max(1, Math.ceil(length / 5.4));
  const span = length / count;
  const out: ParkedCar[] = [];
  for (let i = 0; i < count; i++) {
    const kind: UnitKind = (start + i) % 2 === 0 ? 'cruiser' : 'suv';
    const size = UNIT_SIZE[kind];
    const lean = (i + start) % 2 === 0 ? 1 : -1;
    const yaw = lean * angleFor(size, span / 2);
    const half = across(size, yaw);
    let u = a + span * (i + 0.5);
    // A car wider than its share keeps its gap-side edge and sticks out towards the barrier.
    if (half > span / 2) {
      if (gapSide > 0 && i === count - 1) u = b - half;
      if (gapSide < 0 && i === 0) u = a + half;
    }
    out.push({ kind, s: s + (hash(seed + i, 91) - 0.5) * 1.6, u, yaw });
  }
  return out;
}

const boxOf = (car: ParkedCar): Box => ({
  x: lateralX(car.s, car.u), z: -car.s, heading: roadHeading(car.s) + car.yaw,
  halfLength: UNIT_SIZE[car.kind].halfLength, halfWidth: UNIT_SIZE[car.kind].halfWidth,
});

/** The roadblock at `s` for a pursuit at `level`, met by a player driving `dir`. */
export function planRoadblock(s: number, level: number, dir: 1 | -1): RoadblockPlan {
  const lo = landLimit(s) + 0.05;
  const hi = barrierSea(s) - 0.05;
  const seed = Math.round(s);
  const roll = hash(seed, 77);
  const wide = hi - lo > GAP + 2 * SLIVER + 4;
  let gapLo: number;
  if (roll < 0.33) gapLo = lo;
  else if (roll < 0.66 || !wide) gapLo = hi - GAP;
  else gapLo = lo + SLIVER + 2 + hash(seed, 78) * (hi - lo - GAP - 2 * SLIVER - 4);
  // No slot too narrow to fill beside the gap: the gap takes it instead.
  if (gapLo - lo < SLIVER) gapLo = lo;
  if (hi - (gapLo + GAP) < SLIVER) gapLo = hi - GAP;
  const gapHi = gapLo + GAP;
  const below = fill(s, lo, gapLo, 1, seed, 0);
  const above = fill(s, gapHi, hi, -1, seed + 50, below.length);
  const parked = [...below, ...above];
  const gapU = (gapLo + gapHi) / 2;
  let spikes: Box | null = null;
  if (level >= 4) {
    const at = s - dir * SPIKE_LEAD;
    spikes = {
      x: lateralX(at, gapU), z: -at, heading: roadHeading(at),
      halfLength: SPIKE_DEPTH / 2, halfWidth: GAP / 2 + 0.6,
    };
  }
  return { s, parked, cars: parked.map(boxOf), gapU, spikes };
}

/** How far before a roadblock the self-driving car starts lining up, metres. */
const LINE_AHEAD = 400;
/** Room kept between the car's middle and the spike strip's end, metres (half the widest car plus a margin). */
const SPIKE_CLEAR = 1.4;
/** The car is past the strip this far beyond its line, metres. */
const SPIKES_PASSED = 3.5;

/**
 * Where across the road (`u`) the self-driving car should be at `s`, driving
 * `way`, to get through `plan`: beside the spike strip as it crosses its line,
 * then in the gap between the parked cars. Null when the roadblock is far off
 * or behind. The strip is 30 m before the cars, so there is room to move over.
 */
export function lineThrough(plan: RoadblockPlan, s: number, way: 1 | -1): number | null {
  const toCars = (plan.s - s) * way;
  if (toCars > LINE_AHEAD || toCars < -8) return null;
  if (!plan.spikes) return plan.gapU;
  const line = plan.s - way * SPIKE_LEAD;
  if ((line - s) * way < -SPIKES_PASSED) return plan.gapU;
  const half = plan.spikes.halfWidth;
  const below = plan.gapU - half - landLimit(line);
  const above = barrierSea(line) - (plan.gapU + half);
  // Round the strip on its own side of the road when there is room, away from oncoming traffic.
  const fits = (room: number): boolean => room >= 2 * SPIKE_CLEAR;
  const high = way > 0 ? fits(above) || !fits(below) && above >= below : !fits(below) && (fits(above) || above >= below);
  return high ? plan.gapU + half + SPIKE_CLEAR : plan.gapU - half - SPIKE_CLEAR;
}
