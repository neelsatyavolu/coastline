/**
 * The level 5 helicopter: flies in from behind, holds station above and a
 * little behind the player with its searchlight on them, and loses them in
 * tunnels or when outrun (it tops out at HELI_SPEED, below the fastest cars).
 * After losing them it searches for SEARCH_TIME seconds near where they went
 * before it can lock on again.
 *
 * While it sees the player it reports them at HELI_SIGHT metres: within sight
 * range, so the escape clock stops, but beyond the pinned range, so the
 * helicopter alone can never bust anyone.
 */
import { PINNED_RANGE } from './pursuit';

export const HELI_SPEED = 72;
const HELI_ACCEL = 11;
export const HELI_SIGHT = PINNED_RANGE + 1;
/** Height above the road it holds, metres. */
export const ALTITUDE = 34;
/** Furthest along the ground it can keep its light on the player. */
export const LOCK_RANGE = 200;
/** Seconds of searching before it can see the player again. */
export const SEARCH_TIME = 5;
const START_BEHIND = 650;

export interface Heli {
  /** World position: `z = -s`, `y` above the road under it. */
  readonly x: number;
  readonly z: number;
  readonly vx: number;
  readonly vz: number;
  readonly heading: number;
  readonly sees: boolean;
  /** Seconds left of searching before it can lock on again. */
  readonly search: number;
  /** Seconds it has been flying, for the rotor and the lights. */
  readonly age: number;
  readonly leaving: boolean;
}

export interface Target {
  readonly x: number;
  readonly z: number;
  /** Velocity, m/s. */
  readonly vx: number;
  readonly vz: number;
  /** The target is under cover (a tunnel). */
  readonly hidden: boolean;
}

/** A helicopter arriving from behind a target heading `heading`. */
export function launchHeli(target: Target, heading: number): Heli {
  return {
    x: target.x - Math.sin(heading) * START_BEHIND, z: target.z + Math.cos(heading) * START_BEHIND,
    vx: Math.sin(heading) * 40, vz: -Math.cos(heading) * 40, heading, sees: false, search: 0, age: 0, leaving: false,
  };
}

/** Horizontal distance from the helicopter to the target. */
export const heliRange = (heli: Heli, target: Pick<Target, 'x' | 'z'>): number => Math.hypot(heli.x - target.x, heli.z - target.z);

export function stepHeli(heli: Heli, target: Target, dt: number): Heli {
  if (!(dt > 0)) return heli;
  const speed = Math.hypot(target.vx, target.vz);
  // Station: a little ahead and to the sea side, where the driver can see it, leading by its speed.
  const lead = Math.min(1.2, 0.6 + speed * 0.008);
  const along = speed > 1 ? [target.vx / speed, target.vz / speed] : [Math.sin(heli.heading), -Math.cos(heli.heading)];
  const goal = heli.leaving
    ? { x: heli.x + Math.sin(heli.heading) * 500, z: heli.z - Math.cos(heli.heading) * 500 }
    : { x: target.x + target.vx * lead + along[0]! * 45 - along[1]! * 22, z: target.z + target.vz * lead + along[1]! * 45 + along[0]! * 22 };
  const dx = goal.x - heli.x;
  const dz = goal.z - heli.z;
  const distance = Math.hypot(dx, dz);
  // Wanted velocity: the target's plus a closing term, within the top speed.
  let wx = (heli.leaving ? 0 : target.vx) + (dx / Math.max(distance, 1)) * Math.min(HELI_SPEED, distance * 0.6);
  let wz = (heli.leaving ? 0 : target.vz) + (dz / Math.max(distance, 1)) * Math.min(HELI_SPEED, distance * 0.6);
  const want = Math.hypot(wx, wz);
  if (want > HELI_SPEED) {
    wx *= HELI_SPEED / want;
    wz *= HELI_SPEED / want;
  }
  const ax = wx - heli.vx;
  const az = wz - heli.vz;
  const change = Math.hypot(ax, az);
  const k = change > HELI_ACCEL * dt ? (HELI_ACCEL * dt) / change : 1;
  const vx = heli.vx + ax * k;
  const vz = heli.vz + az * k;
  const flying = Math.hypot(vx, vz);
  const heading = flying > 4 ? Math.atan2(vx, -vz) : heli.heading;
  const x = heli.x + vx * dt;
  const z = heli.z + vz * dt;
  const inRange = Math.hypot(x - target.x, z - target.z) < LOCK_RANGE;
  const can = !heli.leaving && !target.hidden && inRange;
  const search = heli.sees && !can ? SEARCH_TIME : can ? Math.max(0, heli.search - dt) : heli.search;
  const sees = can && search <= 0;
  return { ...heli, x, z, vx, vz, heading, sees, search, age: heli.age + dt };
}
