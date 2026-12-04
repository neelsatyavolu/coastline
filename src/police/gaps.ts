/**
 * Reading the road round a police unit: what is in each strip of it, which
 * strip to drive in, and how fast it may go behind what is ahead.
 *
 * Units overtake on their own side, on its shoulder, or across the middle when
 * the other side is clear for long enough. Caught on the wrong side by
 * something coming, a unit gets back over and drops behind whatever it was
 * passing rather than stopping head-on.
 */
import { clamp } from '../core/math';
import { vehicleBox, type Box } from '../traffic/sim/collision';
import { reachAcross, reachAlong, type Vehicle } from '../traffic/sim/state';
import { halfWidth as roadHalfWidth, laneCentre, openLanes } from '../world/lanes';
import { lateralX, roadSlopeX } from '../world/road';

/** Something to keep clear of, in road terms. */
export interface Obstacle {
  readonly id: number;
  readonly s: number;
  readonly u: number;
  /** Speed along increasing `s`. */
  readonly vs: number;
  readonly along: number;
  readonly across: number;
  readonly box: Box;
}

/** The unit doing the looking. */
export interface Looker {
  readonly s: number;
  readonly u: number;
  /** Speed along its way, m/s. */
  readonly v: number;
  readonly halfLength: number;
  readonly halfWidth: number;
}

const REACH = 260;
/** Seconds the far side must stay clear to be used for passing. */
const PASS_TIME = 5;
/** Clear road a bold unit needs on the wrong side, metres. */
const BOLD_ROOM = 12;

export function vehicleObstacles(around: readonly Vehicle[], s: number): Obstacle[] {
  const out: Obstacle[] = [];
  for (const car of around) {
    if (Math.abs(car.s - s) > REACH) continue;
    out.push({ id: -car.id, s: car.s, u: car.u, vs: car.v * car.dir, along: reachAlong(car), across: reachAcross(car), box: vehicleBox(car) });
  }
  return out;
}

export function boxObstacle(id: number, box: Box, vs = 0): Obstacle {
  const s = -box.z;
  const turn = Math.abs(Math.sin(box.heading));
  return {
    id, s, u: (box.x - lateralX(s, 0)) / Math.hypot(1, roadSlopeX(s)), vs, box,
    along: box.halfLength * (1 - turn) + box.halfWidth * turn,
    across: box.halfWidth * (1 - turn) + box.halfLength * turn,
  };
}

const inStrip = (o: Obstacle, centre: number, halfWidth: number, margin: number): boolean =>
  Math.abs(o.u - centre) <= o.across + halfWidth + margin;

/** Metres of road ahead in the strip at `centre` going `way`, less what closing speed costs. */
export function freeAhead(me: Looker, centre: number, way: 1 | -1, list: readonly Obstacle[], look: number): number {
  let free = look;
  for (const o of list) {
    if (!inStrip(o, centre, me.halfWidth, 0.45)) continue;
    const ahead = (o.s - me.s) * way - o.along - me.halfLength;
    if (ahead < -1 || ahead > look) continue;
    const theirs = o.vs * way;
    // Something coming the other way uses up the road at both speeds, for several seconds.
    const cost = theirs < -1 ? (me.v - theirs) * PASS_TIME : Math.max(0, me.v - theirs) * 1.2;
    free = Math.min(free, ahead - cost);
  }
  return free;
}

/** Whether something alongside stands between the unit and `target`. */
export function crossingBlocked(me: Looker, target: number, list: readonly Obstacle[]): boolean {
  if (Math.abs(target - me.u) < 0.3) return false;
  const side = Math.sign(target - me.u);
  const lo = Math.min(me.u, target) - me.halfWidth;
  const hi = Math.max(me.u, target) + me.halfWidth;
  for (const o of list) {
    if (o.u + o.across + 0.3 < lo || o.u - o.across - 0.3 > hi) continue;
    if (Math.sign(o.u - me.u) !== side || Math.abs(o.u - me.u) < 0.3) continue;
    if (Math.abs(o.s - me.s) < o.along + me.halfLength + 2) return true;
  }
  return false;
}

/** Something coming the other way in the strip the unit is in, due within `seconds`. */
export function headOn(me: Looker, way: 1 | -1, list: readonly Obstacle[], seconds: number): boolean {
  for (const o of list) {
    if (!inStrip(o, me.u, me.halfWidth, 0.3)) continue;
    const theirs = o.vs * way;
    if (theirs >= -1) continue;
    const gap = (o.s - me.s) * way - o.along - me.halfLength;
    if (gap > -1 && gap < (me.v - theirs) * seconds) return true;
  }
  return false;
}

export interface LaneChoice {
  readonly u: number;
  /** Speed to hold while getting there, when something alongside must be let past first. */
  readonly yield: number;
}

/**
 * The strip to drive in: near `wanted`, with the most free road. The near side
 * of the road's lanes and shoulder are always candidates; the far side's lanes
 * only while they are clear for PASS_TIME at the closing speed.
 */
export function chooseLane(
  me: Looker, wanted: number, way: 1 | -1, list: readonly Obstacle[], low: number, high: number, s: number,
  bold = false,
): LaneChoice {
  const look = Math.max(35, Math.abs(me.v) * 2.6 + 15);
  const lanes = openLanes(s);
  const near: number[] = [wanted, me.u, way * (roadHalfWidth(s) + 0.2)];
  const far: number[] = [];
  for (let i = 0; i < lanes; i++) {
    near.push(way * laneCentre(i as 0 | 1 | 2));
    far.push(-way * laneCentre(i as 0 | 1 | 2));
  }
  const fleeing = headOn(me, way, list, 3);
  let best: number | null = null;
  let score = -Infinity;
  const consider = (raw: number, wrongSide: boolean): void => {
    const c = clamp(raw, low, high);
    if (!fleeing && crossingBlocked(me, c, list)) return;
    const free = freeAhead(me, c, way, list, look);
    // Bold: staying with a player on the wrong side, it needs only enough clear road to dodge what comes.
    if (wrongSide && free < (bold ? Math.min(look * 0.9, BOLD_ROOM) : look * 0.9)) return;
    const value = Math.min(free, look) - 2.2 * Math.abs(c - wanted) - 1.2 * Math.abs(c - me.u) - (wrongSide ? 4 : 0);
    if (value > score) {
      score = value;
      best = c;
    }
  };
  for (const c of near) consider(c, c * way < -0.5);
  for (const c of far) consider(c, true);
  const u: number = best ?? clamp(me.u, low, high);
  if (!fleeing) return { u, yield: Infinity };
  // Back over: drop behind whatever is alongside on the way.
  let hold = Infinity;
  for (const o of list) {
    // The player is no one to give way to: a unit beside it stays.
    if (o.id === 0) continue;
    if (Math.sign(o.u - me.u) !== Math.sign(u - me.u) || Math.abs(o.s - me.s) > o.along + me.halfLength + 4) continue;
    if (Math.abs(o.u - me.u) > Math.abs(u - me.u) + o.across + me.halfWidth) continue;
    hold = Math.min(hold, Math.max(0, o.vs * way - 4));
  }
  return { u, yield: hold };
}

/** Fastest speed that still stops behind whatever travels its way in the unit's own strip. */
export function followLimit(me: Looker, way: 1 | -1, list: readonly Obstacle[]): number {
  let limit = Infinity;
  for (const o of list) {
    if (!inStrip(o, me.u, me.halfWidth, 0.25)) continue;
    const gap = (o.s - me.s) * way - o.along - me.halfLength;
    if (gap < -1 || gap > 200) continue;
    const theirs = o.vs * way;
    // Oncoming: steering away is the answer; only brake when it is nearly here.
    if (theirs < -1 && gap > 25) continue;
    limit = Math.min(limit, Math.sqrt(Math.max(0, theirs) ** 2 + 2 * 8 * Math.max(0, gap - 2.5)));
  }
  return limit;
}
