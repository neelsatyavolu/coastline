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
export const ENCLOSE_RANGE = 40;
export const ENCLOSE_SPEED = 16;
/** Further along than this, a unit clears the player's ends and may cross in front or behind. */
const CLEAR_ALONG = 5.8;
/** This far towards its end, a unit is already on the right side of the player. */
const PAST = 3;
/** The strip a unit passes the player in, outside a car already beside it. */
const PASSING = 5.4;
const TOP = 12;
const BACKING = 5;
const EASE_IN = 4;
const SIDEWAYS = 2.6;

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
  const wanted = Math.sign(gap) * Math.min(Math.sqrt(2 * EASE_IN * Math.abs(gap)), gap * way * Math.cos(unit.yaw) < 0 ? BACKING : TOP);
  const facing = Math.cos(unit.yaw) >= 0 ? 1 : -1;
  const speed = wanted * way * facing;
  const change = (Math.abs(speed) > Math.abs(unit.v) ? can.accel : can.brake) * dt;
  const v = unit.v + clamp(speed - unit.v, -change, change);
  const across = clamp((next.across - at.across) * 1.4, -SIDEWAYS, SIDEWAYS);
  const home = facing > 0 ? 0 : Math.PI;
  const lean = Math.atan2(across, Math.max(Math.abs(v), 6)) * facing;
  const yaw = wrapAngle(unit.yaw + clamp(wrapAngle(home + lean - unit.yaw), -1.5 * dt, 1.5 * dt));
  return {
    ...unit, v, yaw, side: 0, spin: 0, nudge: Math.min(unit.nudge, 0), settled: 0,
    s: unit.s + v * Math.cos(yaw) * dt * perMetre(unit.s),
    u: unit.u + across * dt,
    steer: clamp(lean * 1.5, -0.6, 0.6),
    wheel: unit.wheel + v * dt,
  };
}
