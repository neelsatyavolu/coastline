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
import { ENCLOSE_RANGE, ENCLOSE_SPEED, encloseStep } from './enclose';
import { UNIT_PERFORMANCE, type Performance, type UnitKind } from './tiers';
import { cornerSpeed } from '../world/bendSpeed';
import { barrierSea } from '../world/lanes';
import { lateralX, roadHeading } from '../world/road';

export type { UnitKind } from './tiers';
/** `chase` drives at the player, `ram` comes at them head-on (ram.ts), `parked` is part of a roadblock, `leave` has given up. */
export type Role = 'chase' | 'ram' | 'parked' | 'leave';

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
  /** Which place round the player it keeps: 0 behind (the one that nudges), 1 ahead, 2 and 3 beside... */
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

/** Footprints from the models (car-models.md and the catalog), without mirrors. */
export const UNIT_SIZE: Readonly<Record<UnitKind, UnitSize>> = {
  cruiser: { halfLength: 2.69, halfWidth: 0.96, height: 1.59, mass: 1900 },
  suv: { halfLength: 2.52, halfWidth: 1.0, height: 1.71, mass: 2300 },
  emira: { halfLength: 2.21, halfWidth: 0.95, height: 1.23, mass: 1650 },
  '765lt': { halfLength: 2.3, halfWidth: 0.98, height: 1.2, mass: 1650 },
  jesko: { halfLength: 2.31, halfWidth: 1.02, height: 1.21, mass: 1700 },
};

/** Share of the player's speed a unit may run at while closing in, at level 1 and per level above. */
const CHASE_SHARE = 1.06;
const SHARE_PER_LEVEL = 0.02;
/** A unit far off drives at least this fast, so a slow player is caught. */
const RESPONSE_SPEED = 45;
/**
 * Behind the player, a unit closes as fast as it could still brake out of at
 * this many m/s² (and this much more per level), so a gap shrinks in seconds.
 */
const CLOSE_DECEL = 2;
const CLOSE_PER_LEVEL = 1;
/** Near the player, m/s more for each metre short of its place. */
const CLOSE_GAIN = 0.6;
/** Closing the last few metres, it plans to ease off at this many m/s². */
const SETTLE_DECEL = 3;
/** Beyond this, a unit is closing in rather than keeping its place. */
const FAR = 80;
/** Further behind the player than this a unit is out of its mirrors, metres. */
const UNSEEN = 140;
/** The bend check allows for this much less than full braking: short of a panic stop. */
const BEND_SPARE = 2;
/** Least share of its pull from rest a car keeps near its top speed, where drag takes the rest. */
const PULL_AT_TOP = 0.08;
const PLAYER_HALF_LENGTH = 2.32;
const PLAYER_HALF_WIDTH = 1.02;
/** Places round the player: metres ahead along its way, and which side (0 in line, 1 the roomier). */
const SLOTS: ReadonlyArray<{ readonly along: number; readonly side: number }> = [
  { along: -8, side: 0 }, { along: 7.6, side: 0 }, { along: 0, side: 1 }, { along: 0, side: -1 },
  { along: -20, side: 0 }, { along: 30, side: 0 },
  { along: 7.6, side: 1 }, { along: 7.6, side: -1 }, { along: -8, side: 1 }, { along: -8, side: -1 },
];
/** Tighter places once the player has all but stopped. */
const BOX: ReadonlyArray<{ readonly along: number; readonly side: number }> = [
  { along: -6.8, side: 0 }, { along: 6.2, side: 0 }, { along: 1, side: 1 }, { along: 1, side: -1 },
  { along: -14, side: 0 }, { along: 14, side: 0 },
  { along: -21, side: 0 }, { along: 21, side: 0 }, { along: -28, side: 0 }, { along: 28, side: 0 },
];
/** The places ahead of the player: whoever holds one brakes it down. */
const AHEAD = new Set([1, 5, 6, 7]);
/**
 * The rolling box: the car in front holds just ahead of the player and, once a
 * side is held too, slows steadily, so the player is braked through its bumper.
 * m/s² at level 1 and per level above.
 */
const SQUEEZE = 4;
const SQUEEZE_PER_LEVEL = 0.8;
/** Where the car in front squeezes from: metres ahead of the player's middle, and at most this far off its line. */
const SQUEEZE_AHEAD = { min: 3, max: 12 };
const SQUEEZE_ACROSS = 2;
/** How near its place a side car must be to count as holding it, metres along and across. */
const HELD_ALONG = 3;
const HELD_ACROSS = 1.2;
/** How hard a car in front of or beside the player steers back to its line, per metre off it. */
const HOLD_GAIN = 3;
/** The places that make the box: behind, in front and either side. */
const BOX_CARS = 4;
/** How far ahead of the player police cars are partners to the box cars, metres, and how far behind its middle still counts as level. */
const PARTNER_AHEAD = 60;
const PARTNER_LEVEL = 3;
/** Units this near the player, metres along, drive as one formation. */
const FORMATION = 12;
/** Room a unit leaves behind the player's tail to cross from one side of it to the other, metres. */
const CROSS_BEHIND = 3;
/** Slowest a unit steering out from behind a hold-up goes, m/s. */
const CREEP = 4;
/** Below this the player is as good as stopped, m/s. */
const SLOW = 6;
const BESIDE = 2.75;
const NUDGE_TIME = 2.6;
/** Seconds before a PIT is due that its car pulls up beside the rear quarter. */
const STAGE_TIME = 3;
/** Room it keeps to the player's side while lining up, and how far past touching it then steers, metres. */
const STAGE_GAP = 0.9;
const PIT_DEPTH = 2.6;
/** How near its spot beside the rear quarter counts as lined up, metres along and across. */
const STAGED_ALONG = 3.5;
/** A car still this far ahead of its spot is not lined up: it comes up to the quarter from behind, metres. */
const STAGED_AHEAD = 0.5;
const STAGED_ACROSS = 1.5;
/** Seconds over which it turns in: a sharp move, not a lean. */
const TURN_IN = 0.4;
/** How far its nose reaches past the player's tail, metres. */
const PIT_OVERLAP = 1.3;
const NUDGE_REST = 3;
/** Each level above 2 rests this much less between nudges, seconds. */
const KEENER = 0.4;
const NUDGE_READY = 0.6;
/** Each level above 2 sets up this much quicker, seconds, down to NUDGE_READY_MIN. */
const READY_PER_LEVEL = 0.1;
const NUDGE_READY_MIN = 0.3;
/** How far a PIT car turns its nose in towards the player, radians, and how much more per level. */
const TURN_ANGLE = 0.12;
const ANGLE_PER_LEVEL = 0.025;
/** Its nose this far past the player's middle, or the quarter this far ahead of it, and the PIT is off, metres. */
const OVERRUN = -0.2;
const FALLEN_BACK = 3;
/** The places that try a PIT, and which side of the player each goes for (1 the roomier): the cars beside it drop back to its rear quarter and turn in. */
const NUDGERS: ReadonlyMap<number, 1 | -1> = new Map([[0, 1], [2, 1], [3, -1], [4, -1], [8, 1], [9, -1]]);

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

/** How far a unit, however it is turned, reaches along and across the road. */
export const reachOf = (unit: Pick<Unit, 'kind' | 'yaw'>): { along: number; across: number } =>
  reach(unit.yaw, UNIT_SIZE[unit.kind]);

/**
 * The way the places round the player are counted: its way of travel, and up the
 * road when it is all but still, so that every unit means the same by "ahead".
 */
export const wayOf = (quarry: Player): 1 | -1 => (quarry.vs < -1.5 ? -1 : 1);

/** Where a place round the player is: distance down the road, and across it before keeping on the road. */
export function placeFor(slot: number, quarry: Player, way: 1 | -1): { s: number; u: number } {
  const place = (Math.abs(quarry.vs) < SLOW ? BOX : SLOTS)[slot % SLOTS.length]!;
  return { s: quarry.s + way * place.along, u: quarry.u + place.side * roomySide(quarry) * BESIDE };
}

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

export function move(unit: Unit, yawRate: number, dt: number): Unit {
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
  const qWay = wayOf(quarry);
  const behind = (quarry.s - unit.s) * qWay > 0;
  // Coming the other way it carries on past, then turns; ahead and turned, it holds the place ahead.
  const way: 1 | -1 = behind ? qWay : facing;
  const boxed = Math.abs(quarry.vs) < SLOW;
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
  others: readonly Unit[] = [], blocks: readonly Box[] = [], can: Performance = UNIT_PERFORMANCE[unit.kind],
): Unit {
  if (unit.role === 'parked') return unit.stun > 0 || unit.v !== 0 || unit.side !== 0 ? tumble({ ...unit, stun: Math.max(unit.stun, dt) }, dt) : unit;
  if (unit.stun > 0) return tumble(unit, dt);
  const size = UNIT_SIZE[unit.kind];
  const qSpeed = Math.abs(quarry.vs);
  const { way, along, far, side, boxed } = plan(unit, quarry);
  // Well behind, out of the player's mirrors, nobody sees it thread the traffic: it drives as if the road were clear.
  const unseen = unit.role === 'chase' && behind(unit, quarry) && Math.abs(quarry.s - unit.s) > UNSEEN;
  const list = unseen ? [] : obstacles(unit, around, others, blocks);
  if (boxed && unit.role === 'chase' && Math.abs(quarry.s - unit.s) < ENCLOSE_RANGE && Math.abs(unit.v) < ENCLOSE_SPEED) {
    const place = BOX[unit.slot % BOX.length]!;
    const offset = { along: place.along, across: place.side * roomySide(quarry) * BESIDE };
    // Rolling with the player: the place moves on while it still creeps.
    const moved = encloseStep(unit, quarry, wayOf(quarry), offset, can, size.halfWidth, dt);
    return clearOf(keepInside(moved), list);
  }
  const facing = Math.cos(unit.yaw) >= 0 ? 1 : -1;
  const turning = facing !== way;

  // Nudge clock: a PIT car pulls up beside the player's rear quarter, holds there, then turns in.
  const roomy = roomySide(quarry);
  const nudger = NUDGERS.get(unit.slot % SLOTS.length);
  // It goes for the side it is already on, if a car fits there: crossing behind the player costs the chance.
  // A side another car holds is taken: lining up there would only push that car out of its place.
  const preferred = pitSideFor(unit, quarry, size.halfWidth, (nudger ?? 1) * roomy as 1 | -1);
  const pitSide = !heldBeside(others, unit.id, quarry, preferred) ? preferred
    : !heldBeside(others, unit.id, quarry, -preferred as 1 | -1) ? (-preferred as 1 | -1) : null;
  const canNudge = nudger !== undefined && unit.level >= 1 && unit.role === 'chase' && !far && !boxed && qSpeed > 12
    && pitSide !== null;
  let nudge = unit.nudge > 0 ? unit.nudge - dt : Math.min(0, unit.nudge + dt);
  if (unit.nudge > 0 && nudge <= 0) nudge = -(NUDGE_REST - Math.max(0, unit.level - 2) * KEENER);
  const staging = canNudge && nudge <= 0 && nudge > -STAGE_TIME;
  // Its nose a little past the player's tail, one gap out to the side.
  const quarterAlong = (quarry.s - unit.s) * way - (PLAYER_HALF_LENGTH + size.halfLength - PIT_OVERLAP);
  const quarterU = quarry.u + (pitSide ?? 1) * (PLAYER_HALF_WIDTH + size.halfWidth + STAGE_GAP);
  const staged = staging && quarterAlong < STAGED_ALONG && quarterAlong > -STAGED_AHEAD && Math.abs(unit.u - quarterU) < STAGED_ACROSS;
  const settled = staged ? unit.settled + dt : 0;
  const ready = Math.max(NUDGE_READY_MIN, NUDGE_READY - Math.max(0, unit.level - 2) * READY_PER_LEVEL);
  if (nudge === 0 && settled > ready) nudge = NUDGE_TIME;
  // Run up past the player's middle, or left behind by it, the PIT is off: a car does not hit sideways from level.
  const noseAhead = (unit.s - quarry.s) * way + size.halfLength;
  if (nudge > 0 && (noseAhead > OVERRUN || quarterAlong > FALLEN_BACK)) nudge = -(NUDGE_REST - Math.max(0, unit.level - 2) * KEENER);
  const nudging = nudge > 0 && canNudge;

  // Where across the road it wants to be.
  const low = landLimit(unit.s) + size.halfWidth + 0.35;
  const high = barrierSea(unit.s) - size.halfWidth - 0.35;
  let wanted = quarry.u + side * roomy * BESIDE;
  if (far) wanted = (behind(unit, quarry) ? quarry.u : way * 1.9);
  let alongTarget = along;
  // On the wrong side of the player for its place: drop back behind it, cross there, then come up.
  const across = unit.u - quarry.u;
  const crossing = !far && !boxed && !nudging && !staging && Math.abs(wanted - quarry.u) > 1
    && Math.abs(across) > 0.8 && Math.sign(across) !== Math.sign(wanted - quarry.u);
  if (crossing) {
    const tail = (quarry.s - unit.s) * way - (PLAYER_HALF_LENGTH + size.halfLength + CROSS_BEHIND);
    if (tail < 0) {
      wanted = unit.u;
      alongTarget = tail;
    }
  }
  if (nudging) {
    const into = Math.min(1, (NUDGE_TIME - nudge) / TURN_IN);
    wanted = quarry.u + (pitSide ?? 1) * (PLAYER_HALF_WIDTH + size.halfWidth + STAGE_GAP - into * PIT_DEPTH);
    alongTarget = quarterAlong;
  } else if (staging) {
    wanted = quarterU;
    alongTarget = quarterAlong;
  }
  // For the four cars of the box, police cars level with the player or further up the road are partners
  // keeping pace, not something to steer round: the cars beside the player overlap the strip the back car
  // lines up in, the car in front overlaps the strips beside the player, and a spare car ahead sits in the
  // player's own. clearOf still keeps them apart.
  const formed = !far && Math.abs(quarry.s - unit.s) < FORMATION;
  const besideSlot = formed && side !== 0;
  const partners = formed && unit.slot < BOX_CARS
    ? new Set(others.filter((o) => o.role === 'chase' && o.stun === 0 && (o.s - quarry.s) * way > -PARTNER_LEVEL
      && (o.s - quarry.s) * way < PARTNER_AHEAD).map((o) => o.id))
    : null;
  const seen = partners ? list.filter((o) => !partners.has(o.id)) : list;
  const everyone = nudging ? seen : [...seen, playerObstacle(quarry)];
  const me: Looker = { s: unit.s, u: unit.u, v: Math.abs(unit.v), halfLength: size.halfLength, halfWidth: size.halfWidth };
  // Holding the place right behind, the player ahead is what it lines up on, not a reason to pick another strip.
  const tailing = formed && side === 0 && !AHEAD.has(unit.slot) && !nudging && !staging;
  // Turning in for a PIT it commits: the road ahead of the player is not its concern.
  const choice = turning ? { u: clamp(unit.u, low, high), yield: Infinity }
    : nudging ? { u: clamp(wanted, low, high), yield: Infinity }
    : chooseLane(me, clamp(wanted, low, high), way, tailing ? seen : everyone, low, high, unit.s, !far && quarry.u * way < -0.5);
  const lane = choice.u;

  // How fast.
  const share = CHASE_SHARE + Math.max(0, unit.level - 1) * SHARE_PER_LEVEL;
  const gap = behind(unit, quarry) ? Math.abs(quarry.s - unit.s) : 0;
  const closing = Math.sqrt(2 * (CLOSE_DECEL + unit.level * CLOSE_PER_LEVEL) * gap);
  const chase = Math.min(can.topSpeed, Math.max(qSpeed * share, qSpeed + closing, gap > FAR ? RESPONSE_SPEED : qSpeed + 6));
  let speed = far ? (facing !== way || !behind(unit, quarry) ? 28 : chase) : clamp(qSpeed + closeIn(alongTarget), 0, chase);
  // Turning in, it keeps its foot down so its nose stays on the quarter.
  // Its speed along the road falls as it angles in, so it drives that much faster to stay on the quarter.
  if (nudging) speed = clamp((qSpeed + closeIn(alongTarget)) / Math.cos(TURN_ANGLE + unit.level * ANGLE_PER_LEVEL), 0, can.topSpeed);
  // In place ahead: brake the player down, harder at higher levels.
  const inLine = Math.abs(unit.u - wanted) < 1.2;
  // The rolling box: in front of the player and with a side held, it brakes steadily whatever the player
  // does, never running on ahead of a player that brakes harder; a push from behind only slows it less.
  const ahead = (unit.s - quarry.s) * way;
  const squeezing = !far && !nudging && unit.slot === 1 && ahead > SQUEEZE_AHEAD.min && ahead < SQUEEZE_AHEAD.max
    && Math.abs(unit.u - quarry.u) < SQUEEZE_ACROSS && sideHeld(others, quarry, roomy);
  if (squeezing) {
    speed = Math.max(0, Math.min(unit.v, qSpeed + 1) - (SQUEEZE + unit.level * SQUEEZE_PER_LEVEL) * dt);
  } else if (!far && !nudging && AHEAD.has(unit.slot) && alongTarget < 4 && inLine) {
    speed = Math.max(0, Math.min(speed, qSpeed - 1.5 - unit.level));
  }
  if (unit.role === 'leave') speed = 24;
  if (turning) speed = 6;
  const bend = cornerSpeed(unit.s, facing, can.brake - BEND_SPARE, can.grip);
  // Held up behind something, it still creeps on while it steers out to a clear strip: a car cannot turn standing still.
  const creep = Math.abs(lane - unit.u) > 0.8 && choice.yield === Infinity ? Math.min(speed, CREEP) : 0;
  speed = Math.max(creep, Math.min(speed, bend, followLimit(me, facing, everyone), choice.yield));
  // Like the player's car, it pulls hardest from low speed and less and less towards its top speed.
  const accel = speed > unit.v ? can.accel * Math.max(PULL_AT_TOP, 1 - (unit.v / can.topSpeed) ** 2) : can.brake;
  const v = unit.v + clamp(speed - unit.v, -accel * dt, accel * dt);

  // Steering: aim the heading at a sideways speed that brings it into its strip.
  const lateralLimit = Math.min(7, 0.28 * Math.abs(v) + 1);
  // In front of or beside the player it keeps to its line firmly: a quick swerve should not open a way out.
  const holding = besideSlot || (formed && unit.slot === 1);
  const vu = clamp((lane - unit.u) * (nudging ? 2.4 : holding ? HOLD_GAIN : 1.4), -lateralLimit, lateralLimit);
  const forward = Math.max(Math.abs(v), 4);
  // A PIT is a steer: the nose turned in at a set angle, straight at the quarter, as far as the tyres allow.
  const lean = nudging ? -(pitSide ?? 1) * (TURN_ANGLE + unit.level * ANGLE_PER_LEVEL) : Math.atan2(vu, forward);
  const aim = way > 0 ? lean : Math.PI - lean;
  const error = wrapAngle((turning ? (way > 0 ? 0 : Math.PI) : aim) - unit.yaw);
  const maxRate = Math.min(2.2, can.grip / Math.max(Math.abs(v), 1)) * (Math.abs(v) < 0.5 ? 0.2 : 1);
  const yawRate = clamp(error * 4, -maxRate, maxRate);
  const steer = clamp(Math.atan((yawRate * 2.9) / Math.max(Math.abs(v), 1)) * Math.sign(v || 1), -0.6, 0.6);
  const next = move({ ...unit, v, nudge, settled, steer, side: unit.side * Math.exp(-4 * dt), spin: 0 }, yawRate, dt);
  return clearOf(next, list);
}

/** Speed over the player's to make up `along` metres: brisk to the last metre, without overshooting. */
const closeIn = (along: number): number =>
  Math.sign(along) * Math.max(Math.abs(along) * CLOSE_GAIN, Math.sqrt(2 * SETTLE_DECEL * Math.max(0, Math.abs(along) - 0.3)));

/** Which side of the player a PIT car lines up on: its own side if there is room, else `fallback`. */
function pitSideFor(unit: Unit, quarry: Player, halfWidth: number, fallback: 1 | -1): 1 | -1 {
  const du = unit.u - quarry.u;
  if (Math.abs(du) < 0.5) return fallback;
  const side: 1 | -1 = du > 0 ? 1 : -1;
  const u = quarry.u + side * (PLAYER_HALF_WIDTH + halfWidth + STAGE_GAP);
  const fits = u - halfWidth - 0.2 >= landLimit(quarry.s) && u + halfWidth + 0.2 <= barrierSea(quarry.s);
  return fits ? side : (-side as 1 | -1);
}

/** Another chasing car is in the place beside the player on `side` (+1 towards the ocean). */
function heldBeside(others: readonly Unit[], id: number, quarry: Player, side: 1 | -1): boolean {
  return others.some((o) => o.id !== id && o.role === 'chase' && o.stun === 0
    && Math.abs(o.s - quarry.s) < HELD_ALONG && Math.abs(o.u - (quarry.u + side * BESIDE)) < HELD_ACROSS);
}

/** A car holds a place beside the player, or the player is against a barrier. */
function sideHeld(others: readonly Unit[], quarry: Player, roomy: 1 | -1): boolean {
  if (quarry.u - landLimit(quarry.s) < 2.8 || barrierSea(quarry.s) - quarry.u < 2.8) return true;
  return others.some((o) => {
    if (o.role !== 'chase' || o.stun > 0 || (o.slot !== 2 && o.slot !== 3)) return false;
    const side = SLOTS[o.slot]!.side * roomy;
    return Math.abs(o.s - quarry.s) < HELD_ALONG && Math.abs(o.u - (quarry.u + side * BESIDE)) < HELD_ACROSS;
  });
}

const behind = (unit: Unit, quarry: Player): boolean => (quarry.s - unit.s) * wayOf(quarry) > 0;

function playerObstacle(quarry: Player): Obstacle {
  const box = { x: lateralX(quarry.s, quarry.u), z: -quarry.s, heading: roadHeading(quarry.s), halfLength: PLAYER_HALF_LENGTH, halfWidth: PLAYER_HALF_WIDTH };
  return { id: 0, s: quarry.s, u: quarry.u, vs: quarry.vs, along: PLAYER_HALF_LENGTH, across: PLAYER_HALF_WIDTH, box };
}

/** Never inside a vehicle: backs out of any overlap and matches its speed. */
export function clearOf(unit: Unit, list: readonly Obstacle[]): Unit {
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
