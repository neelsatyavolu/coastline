/**
 * What the sound system needs from the police, read once a frame through
 * `PoliceView.sound()`. Positions are in world space as `FrameContext.car` is
 * (`z = -s`, not shifted by the render origin); velocities in m/s.
 */
import { wrapAngle } from '../core/math';
import type { Player } from '../traffic/sim/state';
import { lateralX, roadHeading, roadY, toRoadCoords } from '../world/road';
import type { Unit } from './driver';
import { ALTITUDE, type Heli } from './helicopter';

/** `wail` while chasing, `yelp` when close and closing in, `off` when parked or giving up. */
export type SirenMode = 'wail' | 'yelp' | 'off';

export interface Siren {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly vx: number;
  readonly vz: number;
  readonly mode: SirenMode;
}

export interface HelicopterSound {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly vx: number;
  readonly vz: number;
  /** Rotor turns per second (blade passes are four times this). */
  readonly rotor: number;
  /** Searchlight on the player. */
  readonly sees: boolean;
}

export interface PoliceSound {
  readonly sirens: readonly Siren[];
  readonly helicopter: HelicopterSound | null;
}

export function sirenFor(unit: Unit, quarry: Player): Siren {
  const heading = roadHeading(unit.s) + unit.yaw;
  const vx = Math.sin(heading) * unit.v;
  const vz = -Math.cos(heading) * unit.v;
  const gap = Math.abs(quarry.s - unit.s);
  const closing = (quarry.s - unit.s) * (unit.v * Math.cos(unit.yaw) - quarry.vs) > 0;
  const mode: SirenMode = unit.role !== 'chase' && unit.role !== 'ram' ? 'off' : gap < 70 && closing ? 'yelp' : 'wail';
  return { id: unit.id, x: lateralX(unit.s, unit.u), y: roadY(unit.s) + 1.4, z: -unit.s, vx, vz, mode };
}

/** A unit part way between two physics steps, for drawing. */
export function blendUnit(from: Unit, to: Unit, t: number): Unit {
  return {
    ...to,
    s: from.s + (to.s - from.s) * t,
    u: from.u + (to.u - from.u) * t,
    yaw: from.yaw + wrapAngle(to.yaw - from.yaw) * t,
    wheel: from.wheel + (to.wheel - from.wheel) * t,
  };
}

export function heliSound(heli: Heli): HelicopterSound {
  const { s } = toRoadCoords(heli.x, heli.z);
  return { x: heli.x, y: roadY(s) + ALTITUDE, z: heli.z, vx: heli.vx, vz: heli.vz, rotor: 31 / (Math.PI * 2), sees: heli.sees };
}
