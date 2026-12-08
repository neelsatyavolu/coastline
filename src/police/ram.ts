/**
 * Rammers: police cars sent up the road to meet the player head-on. A rammer
 * joins far ahead, in the player's own lanes, turned to face them, and drives
 * straight at them, weaving through traffic until the last stretch. It can only
 * move across the road so fast, so a late swerve gets past it. While chasing
 * cars are already on the player it holds off and passes on the far side: a
 * head-on stop would only throw them past the player. Once the player
 * is behind it (missed, or after the hit) it drives on out of sight and is
 * taken off the road (see `spent`).
 */
import { landLimit } from '../car/barriers';
import { clamp, wrapAngle } from '../core/math';
import type { Player, Vehicle } from '../traffic/sim/state';
import { cornerSpeed } from '../world/bendSpeed';
import { barrierSea, laneCentre, openLanes } from '../world/lanes';
import { UNIT_SIZE, clearOf, move, type Unit } from './driver';
import { chooseLane, vehicleObstacles } from './gaps';
import type { Performance } from './tiers';

/** Speed a rammer runs at, m/s, at level 1 and per level above; never more than the player's car can do. */
const RAM_SPEED = 30;
const RAM_PER_LEVEL = 4;
/** Sideways m/s it can line up with, and this much more per level. */
const RAM_ACROSS = 3;
const ACROSS_PER_LEVEL = 0.5;
/** Inside this gap, metres, it stops threading traffic and goes straight for the player. */
const COMMIT = 70;
/** Chasing cars this near the player, metres along the road, have them: a rammer holds off. */
const CROWDED = 25;
/** Speed a rammer holding off passes at, m/s. */
const PASS_SPEED = 18;
/** Once its middle is this far past the player's, metres, it has missed. */
const PASSED = 4;
/** Where a rammer joins: metres ahead of the player. Further than this it could be seen joining. */
const JOIN_NEAR = 350;
const JOIN_SPREAD = 450;
/** Joining this far ahead or more, it is too small to see appear even in plain view. */
const UNSEEN_FAR = 650;
/** The player must be going at least this fast to be worth a head-on run, m/s. */
export const RAM_MIN_SPEED = 15;
const PULL_AT_TOP = 0.08;

export interface RamSpot {
  readonly s: number;
  readonly u: number;
  readonly yaw: number;
}

/** A place far up the road in the player's lanes, facing back at them, or null. */
export function ramSpot(
  quarry: Player, random: () => number, hidden: (s: number, u: number) => boolean, around: readonly Vehicle[],
  taken: ReadonlyArray<{ readonly s: number; readonly u: number }>,
): RamSpot | null {
  const way: 1 | -1 = quarry.vs < 0 ? -1 : 1;
  for (let attempt = 0; attempt < 12; attempt++) {
    const distance = JOIN_NEAR + random() * JOIN_SPREAD;
    const s = quarry.s + way * distance;
    const lane = Math.floor(random() * openLanes(s)) as 0 | 1 | 2;
    const u = way * laneCentre(lane);
    if (u < landLimit(s) + 1.3 || u > barrierSea(s) - 1.3) continue;
    if (distance < UNSEEN_FAR && !hidden(s, u)) continue;
    if (around.some((car) => Math.abs(car.s - s) < 14 && Math.abs(car.u - u) < 2.8)) continue;
    if (taken.some((t) => Math.abs(t.s - s) < 16 && Math.abs(t.u - u) < 3)) continue;
    return { s, u, yaw: way > 0 ? Math.PI : 0 };
  }
  return null;
}

/**
 * The run is over: the player is behind the rammer, or a knock has turned it
 * to face the player's way.
 */
export function spent(unit: Unit, quarry: Player): boolean {
  const facing: 1 | -1 = Math.cos(unit.yaw) >= 0 ? 1 : -1;
  const way: 1 | -1 = quarry.vs < 0 ? -1 : 1;
  return facing === way || (quarry.s - unit.s) * facing < -PASSED;
}

/** One fixed step of a rammer driving at `quarry`; once spent it drives straight on. `others`: every unit. */
export function ramStep(
  unit: Unit, quarry: Player, around: readonly Vehicle[], dt: number, can: Performance, others: readonly Unit[] = [],
): Unit {
  const size = UNIT_SIZE[unit.kind];
  const facing: 1 | -1 = Math.cos(unit.yaw) >= 0 ? 1 : -1;
  const toward = (quarry.s - unit.s) * facing;
  const done = spent(unit, quarry);
  const low = landLimit(unit.s) + size.halfWidth + 0.35;
  const high = barrierSea(unit.s) - size.halfWidth - 0.35;
  const traffic = vehicleObstacles(around, unit.s);
  const me = { s: unit.s, u: unit.u, v: Math.abs(unit.v), halfLength: size.halfLength, halfWidth: size.halfWidth };
  const crowded = others.some((o) => o.role === 'chase' && o.stun === 0 && Math.abs(o.s - quarry.s) < CROWDED);
  const holdOff = !done && crowded;
  // Holding off, it takes the side of the road furthest from the player.
  const aside = quarry.u - low > high - quarry.u ? low : high;
  const aim = clamp(done ? unit.u : holdOff ? aside : quarry.u, low, high);
  const lane = done || holdOff || toward > COMMIT ? chooseLane(me, aim, facing, traffic, low, high, unit.s).u : aim;

  const fast = Math.min(can.topSpeed, RAM_SPEED + Math.max(0, unit.level - 1) * RAM_PER_LEVEL);
  const top = holdOff && toward < COMMIT * 2 ? Math.min(fast, PASS_SPEED) : fast;
  const speed = Math.min(top, cornerSpeed(unit.s, facing, can.brake - 2, can.grip));
  const accel = speed > unit.v ? can.accel * Math.max(PULL_AT_TOP, 1 - (unit.v / can.topSpeed) ** 2) : can.brake;
  const v = unit.v + clamp(speed - unit.v, -accel * dt, accel * dt);

  const limit = RAM_ACROSS + Math.max(0, unit.level - 1) * ACROSS_PER_LEVEL;
  const vu = clamp((lane - unit.u) * 1.8, -limit, limit);
  const lean = Math.atan2(vu, Math.max(Math.abs(v), 4));
  const error = wrapAngle((facing > 0 ? lean : Math.PI - lean) - unit.yaw);
  const maxRate = Math.min(2.2, can.grip / Math.max(Math.abs(v), 1));
  const yawRate = clamp(error * 4, -maxRate, maxRate);
  const steer = clamp(Math.atan((yawRate * 2.9) / Math.max(Math.abs(v), 1)), -0.6, 0.6);
  const next = move({ ...unit, v, steer, side: unit.side * Math.exp(-4 * dt), spin: 0 }, yawRate, dt);
  return clearOf(next, traffic);
}
