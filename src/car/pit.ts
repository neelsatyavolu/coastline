/**
 * The PIT manoeuvre: a front corner put into the rear quarter of a car going
 * the same way spins that car. Here are the rule for what counts, what it does
 * to the player, when the assist offers it and how the assist drives. Sides are
 * the target's: +1 its right, -1 its left. Pure.
 */
import { clamp, wrapAngle } from '../core/math';
import { roadHeading } from '../world/road';
import type { Box, Overlap } from '../traffic/sim/collision';
import { bodyAhead, type CarSpec } from './catalog/types';
import type { CarState, Controls } from './physics';

/** Another car, as a box with a velocity (m/s, world axes). */
export interface PitTarget extends Box {
  readonly id: number;
  readonly vx: number;
  readonly vz: number;
}

export interface PitOffer {
  readonly id: number;
  readonly side: 1 | -1;
}

/** Both cars must be going at least this fast: 40 km/h. */
export const PIT_SPEED = 40 / 3.6;
/** Longest the assist steers, seconds. */
export const ASSIST_TIME = 3.2;
/** Headings further apart than this are not going the same way, radians. */
const SAME_WAY = 0.4;
/** Slowest sideways closing that spins a car, m/s. */
const SIDEWAYS = 0.5;
/** Speed the player keeps through a PIT. */
const KEPT = 0.97;

/** The offer: how far behind the target's tail the nose may be, and how far to the side the middles are. */
const REACH = 8;
const OFFERED = { near: 0.7, far: 4 };

/** How a PITted car is spun (rad/s), pushed away (m/s) and slowed, and how long it is out (s). */
export const SPUN = { yawRate: 4.2, push: 2.4, kept: 0.85, police: 4.5, traffic: 4 };
/** Seconds after a PIT in which the two cars pass without touching, while the spun one swings clear. */
export const PIT_CLEAR = 0.7;
/** The knock the player feels, as a closing speed for sound and camera, m/s. */
export const PIT_KNOCK = 3;

/** How the assist closes in: sideways and along, m/s. */
const SWING = 3.4;
const CATCH_UP = 5;
/** Room it keeps to the side until the nose is this far past the target's tail, metres. */
const CLEAR = 0.3;
const LEVEL = 0.35;

const velocity = (car: Pick<CarState, 'heading' | 'vf' | 'vr'>): { x: number; z: number } => {
  const sin = Math.sin(car.heading);
  const cos = Math.cos(car.heading);
  return { x: sin * car.vf + cos * car.vr, z: -cos * car.vf + sin * car.vr };
};

/** A point or vector in the target's frame: `along` its nose, `across` to its right. */
const seen = (target: PitTarget, x: number, z: number): { along: number; across: number } => {
  const sin = Math.sin(target.heading);
  const cos = Math.cos(target.heading);
  return { along: x * sin - z * cos, across: x * cos + z * sin };
};

/** The middle of the player's body and of its nose, from the target's middle. */
function placed(spec: CarSpec, car: CarState, target: PitTarget) {
  const sin = Math.sin(car.heading);
  const cos = Math.cos(car.heading);
  const at = (ahead: number) => seen(target, car.x + sin * ahead - target.x, car.z - cos * ahead - target.z);
  return { middle: at(bodyAhead(spec)), nose: at(bodyAhead(spec) + spec.halfLength) };
}

const goingTogether = (car: CarState, target: PitTarget): boolean =>
  car.vf >= PIT_SPEED && seen(target, target.vx, target.vz).along >= PIT_SPEED
    && Math.abs(wrapAngle(car.heading - target.heading)) <= SAME_WAY;

/** The car the assist is steering into, if any: its touch needs less to count. */
let assisted: PitOffer | null = null;
export const setAssisted = (offer: PitOffer | null): void => { assisted = offer; };

/** Which side was PITted, if this contact is a PIT. */
/** `sideways`: the slowest move across the road that counts, m/s; a braced police driver needs a harder one. */
export function pitContact(spec: CarSpec, car: CarState, target: PitTarget, hit: Overlap, sideways = SIDEWAYS): 1 | -1 | null {
  if (!goingTogether(car, target)) return null;
  if (target.id === assisted?.id) return assistedContact(spec, car, target, hit, assisted.side);
  const at = seen(target, hit.x - target.x, hit.z - target.z);
  const { middle, nose } = placed(spec, car, target);
  // The rear quarter, struck by the front of a car that is off to that side.
  if (at.along > -target.halfLength * 0.25 || nose.along > target.halfLength * 0.3) return null;
  if (Math.abs(middle.across) < target.halfWidth * 0.6) return null;
  const side = middle.across > 0 ? 1 : -1;
  // The player's own move across the road: a car that cuts into you is not your PIT.
  const own = velocity(car);
  const road = roadHeading(-target.z);
  const across = own.x * Math.cos(road) + own.z * Math.sin(road);
  return -side * across >= sideways ? side : null;
}

/**
 * With the assist on, any touch on the back half is a PIT, from the side the
 * player is on, or the side offered if the car has swerved straight in front.
 */
function assistedContact(spec: CarSpec, car: CarState, target: PitTarget, hit: Overlap, offered: 1 | -1): 1 | -1 | null {
  const at = seen(target, hit.x - target.x, hit.z - target.z);
  const { middle } = placed(spec, car, target);
  if (at.along > target.halfLength * 0.25 || middle.along > 0) return null;
  if (Math.abs(middle.across) < 0.25) return offered;
  return middle.across > 0 ? 1 : -1;
}

/** The player after a PIT: nudged clear, no longer moving sideways into the target, and straight. */
export function pitOutcome(car: CarState, target: PitTarget, side: 1 | -1, hit: Overlap): CarState {
  const own = velocity(car);
  const rx = Math.cos(target.heading);
  const rz = Math.sin(target.heading);
  const closing = Math.max(0, -side * seen(target, own.x - target.vx, own.z - target.vz).across);
  const x = (own.x + rx * side * closing) * KEPT;
  const z = (own.z + rz * side * closing) * KEPT;
  const sin = Math.sin(car.heading);
  const cos = Math.cos(car.heading);
  const out = hit.depth + 0.05;
  return {
    ...car, x: car.x + hit.nx * out, z: car.z + hit.nz * out,
    vf: x * sin - z * cos, vr: x * cos + z * sin, yawRate: car.yawRate * 0.25,
  };
}

/** The car whose rear quarter the player is lined up on, the nearest if several. */
export function offerPit(spec: CarSpec, car: CarState, targets: readonly PitTarget[]): PitOffer | null {
  let best: PitOffer | null = null;
  let nearest = Infinity;
  for (const target of targets) {
    if (!goingTogether(car, target)) continue;
    const { middle, nose } = placed(spec, car, target);
    const behind = -target.halfLength - nose.along;
    const off = Math.abs(middle.across);
    if (behind > REACH || nose.along > target.halfLength * 0.2 || off < OFFERED.near || off > OFFERED.far) continue;
    const distance = Math.hypot(behind, off);
    if (distance < nearest) {
      nearest = distance;
      best = { id: target.id, side: middle.across > 0 ? 1 : -1 };
    }
  }
  return best;
}

/** Pedals and wheel that put the nose into the target's rear quarter. */
export function assistControls(spec: CarSpec, car: CarState, target: PitTarget, side: 1 | -1): Controls {
  const { middle, nose } = placed(spec, car, target);
  const theirs = seen(target, target.vx, target.vz).along;
  // First the nose draws level with the rear quarter, holding clear to the side; then it moves across.
  const short = -target.halfLength * 0.55 - nose.along;
  const wanted = theirs + clamp(short * 2.5 + 0.5, -2, CATCH_UP);
  const clear = target.halfWidth + spec.halfWidth + CLEAR;
  const level = nose.along > -target.halfLength + LEVEL;
  const swing = level ? SWING : clamp((side * middle.across - clear) * 2, -SWING, SWING);
  const aim = target.heading - side * Math.atan2(swing, Math.max(car.vf, PIT_SPEED));
  const steer = clamp(wrapAngle(aim - car.heading) * 14 - car.yawRate * 1.5, -1, 1);
  const gap = wanted - car.vf;
  return {
    steer, throttle: clamp(gap * 0.5 + 0.25, 0, 1), brake: gap < -3 ? clamp(-gap * 0.15, 0, 0.6) : 0,
    handbrake: false, shiftUp: false, shiftDown: false,
  };
}
