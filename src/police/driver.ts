/**
 * How one police car drives: catch the player, keep to a place round them,
 * overtake traffic, slow for bends and, from level 2, nudge the rear quarter.
 *
 * A unit lives in road terms: `s` down the road, `u` across it (positive
 * towards the ocean, to the right going up the road) and `yaw` against the
 * road's own heading (0 drives up the road, PI down it, positive turns right).
 * Pure: every step returns a new unit.
 */
import { landLimit } from '../car/barriers';
import { clamp, wrapAngle } from '../core/math';
import { overlap, type Box } from '../traffic/sim/collision';
import { perMetre, type Player, type Vehicle } from '../traffic/sim/state';
import { boxObstacle, chooseLane, followLimit, vehicleObstacles, type Looker, type Obstacle } from './gaps';
import { cornerSpeed } from '../world/bendSpeed';
import { barrierSea } from '../world/lanes';
import { lateralX, roadHeading } from '../world/road';

export type UnitKind = 'cruiser' | 'suv';
/** `chase` drives at the player, `parked` is part of a roadblock, `leave` has given up. */
export type Role = 'chase' | 'parked' | 'leave';

export interface Unit {
  readonly id: number;
  readonly kind: UnitKind;
  readonly s: number;
  readonly u: number;
  readonly yaw: number;
  /** Speed along its heading, m/s; a little negative while reversing. */
  readonly v: number;
  /** Speed sideways (to its right) after a knock, m/s. */
  readonly side: number;
  /** Yaw rate after a knock, rad/s. */
  readonly spin: number;
  /** Seconds left of being knocked about. */
  readonly stun: number;
  /** Which place round the player it keeps: 0 behind (the one that nudges), 1 beside, 2 ahead... */
  readonly slot: number;
  /** The wanted level it was sent at. */
  readonly level: number;
  /** Positive: seconds left of a nudge. Negative: seconds before the next may start. */
  readonly nudge: number;
  /** Seconds it has held its place behind; a nudge needs a steady start. */
  readonly settled: number;
  /** Rolled distance of the wheels, metres. */
  readonly wheel: number;
  /** Front wheel angle for drawing, radians. */
  readonly steer: number;
  readonly role: Role;
}

export interface UnitSize {
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly height: number;
  readonly mass: number;
}

/** Footprints from the models (car-models.md), without mirrors. */
export const UNIT_SIZE: Readonly<Record<UnitKind, UnitSize>> = {
  cruiser: { halfLength: 2.69, halfWidth: 0.96, height: 1.59, mass: 1900 },
  suv: { halfLength: 2.52, halfWidth: 1.0, height: 1.71, mass: 2300 },
};

/** Fastest any unit drives, m/s. */
export const TOP_SPEED = 95;
/** Share of the player's speed a unit may run at while closing in. */
export const CHASE_SHARE = 1.08;
/** A unit far off drives at least this fast, so a slow player is caught. */
const RESPONSE_SPEED = 45;
/** Beyond this, a unit is closing in rather than keeping its place. */
const FAR = 80;
const ACCEL = 6.5;
const BRAKE = 9;
/** Braking the bend check allows for; harder than traffic, short of a panic stop. */
const BEND_BRAKE = 7;
const LATERAL_GRIP = 9;
/**
 * `cornerSpeed` allows 9.5 m/s² round a bend; a pursuit driver takes about 12, as
 * a sports car can, so the speed scales by the square root of 12 / 9.5.
 */
const BEND_MARGIN = 1.12;
const PLAYER_HALF_LENGTH = 2.32;
const PLAYER_HALF_WIDTH = 1.02;
/** Places round the player: metres ahead along its way, and which side (0 in line). */
const SLOTS: ReadonlyArray<{ readonly along: number; readonly side: number }> = [
  { along: -13, side: 0 }, { along: -1, side: 1 }, { along: 18, side: 0 }, { along: -1, side: -1 }, { along: -26, side: 0 },
];
/** Tighter places once the player has all but stopped. */
const BOX: ReadonlyArray<{ readonly along: number; readonly side: number }> = [
  { along: -7.5, side: 0 }, { along: 0, side: 1 }, { along: 7.5, side: 0 }, { along: 0, side: -1 }, { along: -14, side: 0 },
];
const BESIDE = 2.75;
const NUDGE_TIME = 2.6;
const NUDGE_REST = 9;
const NUDGE_READY = 2;
/** Fastest a nudging unit closes sideways, m/s: well under a hard hit. */
const NUDGE_RATE = 1.6;

export function createUnit(
  id: number, kind: UnitKind, s: number, u: number, yaw: number, v: number, slot: number, level: number,
  role: Role = 'chase',
): Unit {
  return { id, kind, s, u, yaw, v, side: 0, spin: 0, stun: 0, slot, level, nudge: -NUDGE_REST / 2, settled: 0, wheel: 0, steer: 0, role };
}

export const worldHeading = (unit: Pick<Unit, 's' | 'yaw'>): number => wrapAngle(roadHeading(unit.s) + unit.yaw);

export function unitBox(unit: Unit): Box {
  const size = UNIT_SIZE[unit.kind];
  return { x: lateralX(unit.s, unit.u), z: -unit.s, heading: worldHeading(unit), halfLength: size.halfLength, halfWidth: size.halfWidth };
}

const reach = (yaw: number, size: UnitSize): { along: number; across: number } => ({
  along: size.halfLength * Math.abs(Math.cos(yaw)) + size.halfWidth * Math.abs(Math.sin(yaw)),
  across: size.halfWidth * Math.abs(Math.cos(yaw)) + size.halfLength * Math.abs(Math.sin(yaw)),
});

function obstacles(unit: Unit, around: readonly Vehicle[], others: readonly Unit[], blocks: readonly Box[]): Obstacle[] {
  const out = vehicleObstacles(around, unit.s);
  for (const other of others) {
    if (other.id === unit.id || Math.abs(other.s - unit.s) > 260) continue;
    const r = reach(other.yaw, UNIT_SIZE[other.kind]);
    out.push({ id: other.id, s: other.s, u: other.u, vs: other.v * Math.cos(other.yaw), ...r, box: unitBox(other) });
  }
  blocks.forEach((box, i) => {
    if (Math.abs(-box.z - unit.s) < 260) out.push(boxObstacle(-1e6 - i, box));
  });
  return out;
}

/** Coasts and spins after a knock, braking, with the driver off the wheel. */
function tumble(unit: Unit, dt: number): Unit {
  const slow = 6 * dt;
  const v = Math.abs(unit.v) <= slow ? 0 : unit.v - Math.sign(unit.v) * slow;
  return move({ ...unit, v, side: unit.side * Math.exp(-3 * dt), spin: unit.spin * Math.exp(-2.2 * dt), stun: Math.max(0, unit.stun - dt) }, unit.spin, dt);
}

function move(unit: Unit, yawRate: number, dt: number): Unit {
  const yaw = wrapAngle(unit.yaw + yawRate * dt);
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const s = unit.s + (unit.v * cos - unit.side * sin) * dt * perMetre(unit.s);
  const u = unit.u + (unit.v * sin + unit.side * cos) * dt;
  return keepInside({ ...unit, s, u, yaw, wheel: unit.wheel + unit.v * dt });
}

/** Holds a unit, however it is turned, between the barriers. */
export function keepInside(unit: Unit): Unit {
  const { across } = reach(unit.yaw, UNIT_SIZE[unit.kind]);
  const u = clamp(unit.u, landLimit(unit.s) + across, barrierSea(unit.s) - across);
  return u === unit.u ? unit : { ...unit, u, side: unit.side * -0.2 };
}

/** The way the unit should travel and where along the road it wants to be. */
function plan(unit: Unit, quarry: Player): { way: 1 | -1; target: number; along: number; far: boolean; side: number; boxed: boolean } {
  const facing: 1 | -1 = Math.cos(unit.yaw) >= 0 ? 1 : -1;
  const qWay: 1 | -1 = Math.abs(quarry.vs) > 1.5 ? (quarry.vs > 0 ? 1 : -1) : facing;
  const behind = (quarry.s - unit.s) * qWay > 0;
  // Coming the other way it carries on past, then turns; ahead and turned, it holds the place ahead.
  const way: 1 | -1 = behind ? qWay : facing;
  const boxed = Math.abs(quarry.vs) < 6;
  const slot = (boxed ? BOX : SLOTS)[unit.slot % SLOTS.length]!;
  const target = quarry.s + qWay * slot.along;
  const along = (target - unit.s) * way;
  const far = Math.abs(quarry.s - unit.s) > FAR || (!behind && facing !== qWay);
  return { way, target, along, far, side: slot.side, boxed };
}

/** The side of the player with more room, +1 towards the ocean. */
function roomySide(quarry: Player): 1 | -1 {
  const sea = barrierSea(quarry.s) - quarry.u;
  const land = quarry.u - landLimit(quarry.s);
  return sea >= land ? 1 : -1;
}

/**
 * One fixed step of a unit chasing `quarry`, among traffic `around`, other
 * units `others` and fixed `blocks` (roadblock cars, as boxes).
 */
export function chaseStep(
  unit: Unit, quarry: Player, around: readonly Vehicle[], dt: number,
  others: readonly Unit[] = [], blocks: readonly Box[] = [],
): Unit {
  if (unit.role === 'parked') return unit.stun > 0 || unit.v !== 0 || unit.side !== 0 ? tumble({ ...unit, stun: Math.max(unit.stun, dt) }, dt) : unit;
  if (unit.stun > 0) return tumble(unit, dt);
  const size = UNIT_SIZE[unit.kind];
  const list = obstacles(unit, around, others, blocks);
  const qSpeed = Math.abs(quarry.vs);
  const { way, along, far, side, boxed } = plan(unit, quarry);
  const facing = Math.cos(unit.yaw) >= 0 ? 1 : -1;
  const turning = facing !== way;

  // Nudge clock: a unit settled in the place behind may lean on the rear quarter.
  const canNudge = unit.slot === 0 && unit.level >= 2 && unit.role === 'chase' && !far && !boxed && qSpeed > 12;
  const settled = canNudge && Math.abs(along) < 6 ? unit.settled + dt : 0;
  let nudge = unit.nudge > 0 ? unit.nudge - dt : Math.min(0, unit.nudge + dt);
  if (unit.nudge > 0 && nudge <= 0) nudge = -NUDGE_REST;
  if (nudge === 0 && settled > NUDGE_READY) nudge = NUDGE_TIME;
  const nudging = nudge > 0 && canNudge;

  // Where across the road it wants to be.
  const low = landLimit(unit.s) + size.halfWidth + 0.35;
  const high = barrierSea(unit.s) - size.halfWidth - 0.35;
  const roomy = roomySide(quarry);
  let wanted = quarry.u + side * roomy * BESIDE;
  if (far) wanted = (behind(unit, quarry) ? quarry.u : way * 1.9);
  let alongTarget = along;
  if (nudging) {
    const into = (NUDGE_TIME - nudge) / NUDGE_TIME;
    const offset = PLAYER_HALF_WIDTH + size.halfWidth + 0.1 - into * 0.9;
    wanted = quarry.u + roomy * offset;
    alongTarget = (quarry.s - unit.s) * way - (PLAYER_HALF_LENGTH + size.halfLength - 1.3);
  }
  const everyone = nudging ? list : [...list, playerObstacle(quarry)];
  const me: Looker = { s: unit.s, u: unit.u, v: Math.abs(unit.v), halfLength: size.halfLength, halfWidth: size.halfWidth };
  const choice = turning ? { u: clamp(unit.u, low, high), yield: Infinity } : chooseLane(me, clamp(wanted, low, high), way, everyone, low, high, unit.s);
  const lane = choice.u;

  // How fast.
  const chase = Math.min(TOP_SPEED, Math.max(qSpeed * CHASE_SHARE, Math.abs(quarry.s - unit.s) > FAR ? RESPONSE_SPEED : qSpeed + 6));
  let speed = far ? (facing !== way || !behind(unit, quarry) ? 28 : chase) : clamp(qSpeed + alongTarget * 0.45, 0, chase);
  if (!far && !nudging && unit.slot === 2 && alongTarget < 4) speed = Math.max(0, Math.min(speed, qSpeed - 1.5));
  if (unit.role === 'leave') speed = 24;
  if (turning) speed = 6;
  speed = Math.min(speed, cornerSpeed(unit.s, facing, BEND_BRAKE) * BEND_MARGIN, followLimit(me, facing, everyone), choice.yield);
  // Reverse a little when parked just past its place round a stopped player.
  if (boxed && !far && alongTarget < -2 && Math.abs(along) < 25) speed = -3;
  const accel = speed > unit.v ? ACCEL : BRAKE;
  const v = unit.v + clamp(speed - unit.v, -accel * dt, accel * dt);

  // Steering: aim the heading at a sideways speed that brings it into its strip.
  const lateralLimit = nudging ? NUDGE_RATE : Math.min(7, 0.28 * Math.abs(v) + 1);
  const vu = clamp((lane - unit.u) * (nudging ? 2.4 : 1.4), -lateralLimit, lateralLimit);
  const forward = Math.max(Math.abs(v), 4);
  const aim = way > 0 ? Math.atan2(vu, forward) : Math.PI - Math.atan2(vu, forward);
  const error = wrapAngle((turning ? (way > 0 ? 0 : Math.PI) : aim) - unit.yaw);
  const maxRate = Math.min(2.2, LATERAL_GRIP / Math.max(Math.abs(v), 1)) * (Math.abs(v) < 0.5 ? 0.2 : 1);
  const yawRate = clamp(error * 4, -maxRate, maxRate);
  const steer = clamp(Math.atan((yawRate * 2.9) / Math.max(Math.abs(v), 1)) * Math.sign(v || 1), -0.6, 0.6);
  const next = move({ ...unit, v, nudge, settled, steer, side: unit.side * Math.exp(-4 * dt), spin: 0 }, yawRate, dt);
  return clearOf(next, list);
}

const behind = (unit: Unit, quarry: Player): boolean => {
  const qWay = Math.abs(quarry.vs) > 1.5 ? Math.sign(quarry.vs) : Math.cos(unit.yaw) >= 0 ? 1 : -1;
  return (quarry.s - unit.s) * qWay > 0;
};

function playerObstacle(quarry: Player): Obstacle {
  const box = { x: lateralX(quarry.s, quarry.u), z: -quarry.s, heading: roadHeading(quarry.s), halfLength: PLAYER_HALF_LENGTH, halfWidth: PLAYER_HALF_WIDTH };
  return { id: 0, s: quarry.s, u: quarry.u, vs: quarry.vs, along: PLAYER_HALF_LENGTH, across: PLAYER_HALF_WIDTH, box };
}

/** Never inside a vehicle: backs out of any overlap and matches its speed. */
function clearOf(unit: Unit, list: readonly Obstacle[]): Unit {
  let out = unit;
  for (const o of list) {
    if (Math.abs(o.s - out.s) > 12) continue;
    const hit = overlap(unitBox(out), o.box);
    if (!hit) continue;
    const road = roadHeading(out.s);
    // The push, from world axes into road terms.
    const ds = -(hit.nx * Math.sin(road) - hit.nz * Math.cos(road)) * (hit.depth + 0.01);
    const du = (hit.nx * Math.cos(road) + hit.nz * Math.sin(road)) * (hit.depth + 0.01);
    out = { ...out, s: out.s - ds, u: out.u + du, v: Math.min(out.v, Math.max(0, o.vs * Math.sign(Math.cos(out.yaw)))) };
  }
  return out;
}
