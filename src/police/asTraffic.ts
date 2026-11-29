/**
 * A police car as the traffic drivers see it, so they brake for a roadblock,
 * leave room for a unit and move over for one coming up behind. Traffic only
 * reads it (`Traffic.others`); it never moves or touches it.
 */
import { VEHICLES, specOf } from '../traffic/specs';
import { nearestLane } from '../traffic/sim/lanes';
import { PATIENCE, type Vehicle } from '../traffic/sim/state';
import { wrapAngle } from '../core/math';
import { UNIT_SIZE, type Unit } from './driver';
import { GAP } from './roadblock';

/** The traffic kind closest in size to both police models (5.46 x 2.02 m against 5.38 x 1.92 and 5.04 x 2.0). */
export const POLICE_AS = VEHICLES.findIndex((v) => v.id === 'pickup');

/**
 * A roadblock car stands at an angle, and traffic would judge it by a box
 * turned the same way, reaching well across the gap. It is shown square on
 * instead, placed so its edge facing the gap is where the real car's corner is,
 * so traffic can use the gap the player is meant to use.
 */
function squareOn(unit: Unit, gapU: number): number | null {
  const size = UNIT_SIZE[unit.kind];
  const across = size.halfWidth * Math.abs(Math.cos(unit.yaw)) + size.halfLength * Math.abs(Math.sin(unit.yaw));
  const side = unit.u >= gapU ? 1 : -1;
  const inner = unit.u - side * across;
  // Only the cars either side of the gap: the rest close the road and keep their full reach.
  if (Math.abs(inner - gapU) > GAP / 2 + 0.3) return null;
  // Traffic keeps 0.25 m clear of anything beside it; the grace hands that back, so a camper
  // or truck whose lane runs through the gap goes through rather than stopping in it.
  return inner + side * (specOf(POLICE_AS).width / 2 + GAP_GRACE);
}

/** Metres the cars either side of the gap are shown further out than they stand. */
const GAP_GRACE = 0.35;

/** `gapU`: the middle of the roadblock's gap, when `unit` may be one of its cars. */
export function asTraffic(unit: Unit, gapU: number | null = null): Vehicle {
  const parked = unit.role === 'parked';
  const square = parked && gapU !== null ? squareOn(unit, gapU) : null;
  const dir = Math.cos(unit.yaw) >= 0 ? 1 : -1;
  const yaw = square !== null ? 0 : dir > 0 ? unit.yaw : wrapAngle(unit.yaw - Math.PI);
  return {
    id: unit.id, kind: POLICE_AS, paint: 0, plate: 0, dir, s: unit.s, u: square ?? unit.u,
    v: Math.max(0, unit.v * Math.abs(Math.cos(unit.yaw))), vu: 0, yaw, yawRate: 0,
    cruise: Math.max(0.01, unit.v), bias: 0, accel: 0, stun: unit.stun,
    // A parked roadblock car never counts as a car joining someone's lane.
    held: parked ? PATIENCE : 0, wheel: 0, lane: nearestLane(unit.u, dir), since: 0,
  };
}
