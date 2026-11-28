/**
 * The rival: where it waits and how it drives. It chases the finish the way a
 * pursuit car chases the player: lane by lane, as fast as the bends allow, round
 * whatever is slower, using the other side of the road only when it is clear. It
 * is a traffic `Vehicle`, so the same contact and drawing code serve it.
 */
import { clamp, damp, smoothstep } from '../core/math';
import { hash } from '../core/noise';
import { VEHICLES } from '../traffic/specs';
import { halfLength, halfWidth, perMetre, type Vehicle } from '../traffic/sim/state';
import { roadCurvature } from '../world/road';
import { barrierLand, barrierSea, laneCentre, openLanes, widen } from '../world/lanes';
import { openSpot, nextTrap, trapAt } from './speedTrap';

export const RIVAL_KIND = VEHICLES.findIndex((v) => v.id === 'coupe');
export const RIVAL_SPACING = 6000;
const FIRST = 2600;
const SPREAD = 500;
/** Rivals keep this far from a speed trap. */
const FROM_TRAPS = 150;
/** Offset on the shoulder of the narrow road where it waits. */
const SHOULDER = 5.1;

/** Fastest it goes on a clear straight, m/s. */
export const RIVAL_TOP = 58;
const ACCEL = 7.5;
/** Acceleration also falls with speed, as engine power runs out (m²/s³). */
const POWER = 330;
const BRAKE = 11;
const PLAN_BRAKE = 7;
const SIDEWAYS = 3.6;
/** Seconds of clear road it wants before staying in, or pulling into, a lane. */
const CLEAR_OWN = 2.5;
const CLEAR_RETURN = 3;
const CLEAR_ONCOMING = 3.6;
const CLEAR_STAY_OUT = 2.4;
/** Room it leaves when queuing, m. */
const QUEUE_GAP = 3;
const PLAYER_HALF_LENGTH = 2.4;
const PLAYER_HALF_WIDTH = 1.05;

const places = new Map<number, number>();

const clearOfTraps = (s: number): number => {
  let at = openSpot(s, 120);
  for (;;) {
    const next = nextTrap(at - FROM_TRAPS);
    if (trapAt(next) > at + FROM_TRAPS) return at;
    at = openSpot(trapAt(next) + FROM_TRAPS + 20, 120);
  }
};

/** Distance of the rival's waiting place `n`, counting from 0. */
export function rivalSpot(n: number): number {
  let at = places.get(n);
  if (at === undefined) {
    at = clearOfTraps(FIRST + n * RIVAL_SPACING + (hash(n, 977) - 0.5) * SPREAD);
    places.set(n, at);
  }
  return at;
}

/** Sideways grip and top speed the rival plans its bends with, m/s² and m/s. */
const CORNER_GRIP = 9.5;
const PLAN_TOP = 150;

/** Fastest the rival may go at `s` to take every bend ahead, braking at `decel`. */
function cornerLimit(s: number, decel: number): number {
  let limit = PLAN_TOP;
  for (let d = 0; 2 * decel * d < limit * limit; d += 4) {
    const k = Math.abs(roadCurvature(s + d));
    limit = Math.min(limit, Math.sqrt(CORNER_GRIP / Math.max(k, 1e-4) + 2 * decel * d));
  }
  return limit;
}

export const parkedRival = (s: number): Vehicle => ({
  id: -1, kind: RIVAL_KIND, paint: 0, plate: 0, dir: 1, s, u: widen(s, SHOULDER), v: 0, vu: 0, yaw: 0, yawRate: 0,
  cruise: RIVAL_TOP, bias: 0, accel: 0, stun: 0, held: 0, wheel: 0, lane: 0, since: 0,
});

/** The player, as the rival sees them. */
export interface Quarry {
  readonly s: number;
  readonly u: number;
  /** Speed along increasing distance. */
  readonly v: number;
}

interface Obstacle {
  readonly s: number;
  readonly u: number;
  /** Speed along increasing distance. */
  readonly vs: number;
  readonly halfLength: number;
  readonly halfWidth: number;
}

const obstacles = (quarry: Quarry, around: readonly Vehicle[]): readonly Obstacle[] => [
  { s: quarry.s, u: quarry.u, vs: quarry.v, halfLength: PLAYER_HALF_LENGTH, halfWidth: PLAYER_HALF_WIDTH },
  ...around.map((v) => ({ s: v.s, u: v.u, vs: v.v * v.dir, halfLength: halfLength(v), halfWidth: halfWidth(v) })),
];

const across = (car: Vehicle, o: Obstacle, u: number, margin: number): boolean =>
  Math.abs(o.u - u) < o.halfWidth + halfWidth(car) + margin;

/** Seconds until the lane at `u` runs out; 0 when something is alongside in it. */
function clearTime(car: Vehicle, u: number, road: readonly Obstacle[]): number {
  let time = Infinity;
  for (const o of road) {
    if (!across(car, o, u, 0.35)) continue;
    const reach = o.halfLength + halfLength(car);
    const gap = o.s - car.s - reach;
    if (gap < -2 * reach - 2) continue;
    // Behind but alongside: only in the way of a car not already in that lane.
    if (gap < 1) {
      if (gap > -2 * reach - 1.5 && !across(car, o, car.u, 0)) return 0;
      if (gap < -reach) continue;
    }
    const closing = Math.max(car.v, 15) - o.vs;
    if (closing > 0) time = Math.min(time, Math.max(0, gap) / closing);
  }
  return time;
}

/** The offset to steer for: a lane while it can, then the shoulder or the other side to get by. */
function chooseLane(car: Vehicle, road: readonly Obstacle[]): number {
  const open = Math.min(openLanes(car.s), openLanes(car.s + 80));
  const lanes = Array.from({ length: open }, (_, k) => laneCentre(k as 0 | 1 | 2));
  const passing = car.u < 0 || car.u > lanes[open - 1]! + 1.5;
  const own = lanes
    .map((u) => ({ u, time: clearTime(car, u, road) }))
    // The lane it is nearest to first, so it does not weave between clear ones.
    .sort((a, b) => Math.abs(a.u - car.u) - Math.abs(b.u - car.u));
  const clear = own.find((lane) => lane.time > (passing ? CLEAR_RETURN : CLEAR_OWN));
  if (clear) return clear.u;
  const shoulder = widen(car.s, SHOULDER);
  if (clearTime(car, shoulder, road) > CLEAR_OWN) return shoulder;
  const other = -laneCentre(0);
  if (clearTime(car, other, road) > (car.u < 0 ? CLEAR_STAY_OUT : CLEAR_ONCOMING)) return other;
  return own.reduce((best, lane) => (lane.time > best.time ? lane : best)).u;
}

/** The fastest it can go and still not run into what is in front of it. */
function followLimit(car: Vehicle, road: readonly Obstacle[]): number {
  let limit = Infinity;
  for (const o of road) {
    if (o.s <= car.s || !across(car, o, car.u + car.vu * 0.35, 0.2)) continue;
    const gap = o.s - car.s - o.halfLength - halfLength(car) - QUEUE_GAP;
    limit = Math.min(limit, Math.max(0, o.vs + Math.sign(gap) * Math.sqrt(2 * PLAN_BRAKE * Math.abs(gap))));
  }
  return limit;
}

/** Eases off well ahead of the player and pushes on well behind, so a race stays a race. */
const pace = (lead: number): number => 1 - 0.14 * smoothstep(100, 320, lead) + 0.1 * smoothstep(80, 300, -lead);

const between = (s: number, u: number): number => clamp(u, barrierLand(s) + 1.2, barrierSea(s) - 1.2);

/** Sliding and turning after a knock, until it has itself gathered up. */
function knocked(car: Vehicle, dt: number): Vehicle {
  const s = car.s + car.v * perMetre(car.s) * dt;
  return {
    ...car, s, u: between(s, car.u + car.vu * dt), v: Math.max(0, car.v - 4 * dt),
    vu: damp(car.vu, 0, 3, dt), yaw: car.yaw + car.yawRate * dt, yawRate: damp(car.yawRate, 0, 3, dt),
    stun: Math.max(0, car.stun - Math.max(dt, car.stun * dt * 2)), wheel: car.wheel + car.v * dt,
  };
}

export function rivalStep(
  car: Vehicle, quarry: Quarry, around: readonly Vehicle[], dt: number, top = RIVAL_TOP,
): Vehicle {
  if (!(dt > 0)) return car;
  if (car.stun > 0.01) return knocked(car, dt);
  const road = obstacles(quarry, around);
  const factor = pace(car.s - quarry.s);
  const target = Math.min(
    top * factor, cornerLimit(car.s, PLAN_BRAKE) * Math.min(1, factor), followLimit(car, road),
  );
  const v = target > car.v
    ? Math.min(target, car.v + Math.min(ACCEL, POWER / Math.max(car.v, 1)) * factor * dt)
    : Math.max(target, car.v - BRAKE * dt, 0);

  const lane = chooseLane(car, road);
  let wanted = clamp((lane - car.u) * 2, -SIDEWAYS, SIDEWAYS) * Math.min(1, v / 10);
  const blocked = road.some((o) => Math.abs(o.s - car.s) < o.halfLength + halfLength(car) + 1.5
    && Math.sign(o.u - car.u) === Math.sign(wanted) && across(car, o, car.u + wanted * 0.5, 0.2));
  if (blocked) wanted = 0;
  const vu = blocked ? 0 : damp(car.vu, wanted, 8, dt);
  const s = car.s + v * perMetre(car.s) * dt;
  return {
    ...car, s, u: between(s, car.u + vu * dt), v, vu, yaw: damp(car.yaw, Math.atan2(vu, Math.max(v, 6)), 6, dt),
    yawRate: 0, stun: 0, accel: (v - car.v) / dt, wheel: car.wheel + v * dt,
  };
}
