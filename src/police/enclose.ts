/**
 * Closing round a player who has all but stopped. Road driving cannot place a
 * car to the half metre, so here a unit goes by way points: out to a clear
 * strip beside the player, along it, then in to its place.
 */
import { landLimit } from '../car/barriers';
import { clamp, wrapAngle } from '../core/math';
import { perMetre, type Player } from '../traffic/sim/state';
import { barrierSea } from '../world/lanes';
import type { Performance } from './tiers';
import type { Unit } from './driver';

/** A place round the stopped player: metres ahead of it and towards the ocean. */
export interface Offset { readonly along: number; readonly across: number }

/** How close a unit must be, and how slow, to start placing itself, metres and m/s. */
export const ENCLOSE_RANGE = 60;
export const ENCLOSE_SPEED = 16;
/** Further along than this, a unit clears the player's ends and may cross in front or behind. */
const CLEAR_ALONG = 5.8;
/** This far towards its end, a unit is already on the right side of the player. */
const PAST = 3;
/** The strip a unit passes the player in, outside a car already beside it. */
const PASSING = 5.4;
const TOP = 16;
const BACKING = 9;
const EASE_IN = 6;
const SIDEWAYS = 3.4;
/** Slowest it rolls while it still has to move across: a car cannot shift sideways standing still, m/s. */
const ROLL = 3;
/** Metres along it needs per metre across to steer in; with fewer it rolls on past, steering, and comes back. */
const ROOM_NEEDED = 1.6;
/** How fast it can turn per metre/second of speed: about full lock on a car's wheelbase, rad/s. */
const TURN_PER_SPEED = 0.3;

/** Where to head next for `place`, from `at`, both relative to the player. */
export function wayPoint(at: Offset, place: Offset, room: (across: number) => boolean): Offset {
  if (place.across === 0) {
    // An end place: on that end already, close in; else go round by a passing strip.
    if (at.along * place.along > 0 && Math.abs(at.along) >= PAST) return place;
    let side = Math.abs(at.across) > 0.5 ? Math.sign(at.across) : 1;
    if (!room(side * PASSING)) side = -side;
    const strip = side * PASSING;
    return Math.abs(at.across - strip) < 0.8 ? { along: place.along, across: strip } : { along: at.along, across: strip };
  }
  if (at.across * place.across > 0 && Math.abs(at.across) >= Math.abs(place.across) - 0.5) return place;
  // Move across while clear of the player's ends; alongside on the wrong side, first get clear.
  if (Math.abs(at.along) > CLEAR_ALONG) return { along: at.along, across: place.across };
  return { along: (at.along < 0 ? -1 : 1) * (CLEAR_ALONG + 1), across: at.across };
}

/** One step of a unit towards its place; the caller keeps it on the road and out of other cars. */
export function encloseStep(
  unit: Unit, quarry: Player, way: 1 | -1, place: Offset, can: Performance, halfWidth: number, dt: number,
): Unit {
  const at = { along: (unit.s - quarry.s) * way, across: unit.u - quarry.u };
  const room = (across: number): boolean => {
    const u = quarry.u + across;
    return u - halfWidth >= landLimit(unit.s) && u + halfWidth <= barrierSea(unit.s);
  };
  const next = wayPoint(at, place, room);
  const gap = next.along - at.along;
  const sideGap = next.across - at.across;
  let wanted = Math.sign(gap) * Math.min(Math.sqrt(2 * EASE_IN * Math.abs(gap)), gap * way * Math.cos(unit.yaw) < 0 ? BACKING : TOP);
  const facing = Math.cos(unit.yaw) >= 0 ? 1 : -1;
  // Still to move across, it keeps rolling so the steering can carry it over. Too close along to make the
  // angle, it carries on the way it is rolling, steering across, and then backs or drives into its place.
  const toward = Math.sign(gap) || 1;
  const rolling = Math.sign(Math.round(unit.v * Math.cos(unit.yaw) * way * 10)) || toward;
  const short = Math.abs(sideGap) > 0.4 && Math.abs(gap) < Math.abs(sideGap) * ROOM_NEEDED;
  if (short) wanted = rolling * ROLL;
  else if (Math.abs(sideGap) > 0.3 && Math.abs(wanted) < ROLL) wanted = toward * ROLL;
  const speed = wanted * way * facing;
  const change = (Math.abs(speed) > Math.abs(unit.v) ? can.accel : can.brake) * dt;
  const v = unit.v + clamp(speed - unit.v, -change, change);
  const across = clamp(sideGap * 1.4, -SIDEWAYS, SIDEWAYS);
  const home = facing > 0 ? 0 : Math.PI;
  // Steer for that sideways speed; reversing, the wheel goes the other way.
  const lean = Math.atan2(across, Math.max(Math.abs(v), 2)) * facing * (v < 0 ? -1 : 1);
  const turn = Math.min(1.5, Math.abs(v) * TURN_PER_SPEED) * dt;
  const yaw = wrapAngle(unit.yaw + clamp(wrapAngle(home + clamp(lean, -0.6, 0.6) - unit.yaw), -turn, turn));
  return {
    ...unit, v, yaw, side: 0, spin: 0, nudge: Math.min(unit.nudge, 0), settled: 0,
    s: unit.s + v * Math.cos(yaw) * dt * perMetre(unit.s),
    u: unit.u + v * Math.sin(yaw) * dt,
    steer: clamp(lean * 1.5, -0.6, 0.6),
    wheel: unit.wheel + v * dt,
  };
}
