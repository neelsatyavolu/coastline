/** Keeping a camera out of the traffic. */
import { smoothstep } from '../../core/math';
import { specOf } from '../specs';
import { halfLength, halfWidth, headingOf, worldX, type Vehicle } from './state';

/** Air left between a roof and the lens, enough to still see the car ahead of it. */
const CLEARANCE = 1.2;

/**
 * How high above the road a lens at this world point must be to clear the
 * vehicles. It eases in over the last few metres, so the camera cranes up.
 */
export function headroom(vehicles: readonly Vehicle[], x: number, z: number): number {
  let high = 0;
  for (let i = 0; i < vehicles.length; i++) {
    const car = vehicles[i]!;
    if (Math.abs(car.s + z) > halfLength(car) + 9) continue;
    const heading = headingOf(car);
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    const dx = x - worldX(car);
    const dz = z + car.s;
    const beyondEnd = Math.abs(dx * sin - dz * cos) - halfLength(car);
    const beyondSide = Math.abs(dx * cos + dz * sin) - halfWidth(car);
    const near = (1 - smoothstep(0.8, 8, beyondEnd)) * (1 - smoothstep(0.4, 1.3, beyondSide));
    high = Math.max(high, near * (specOf(car.kind).height + CLEARANCE));
  }
  return high;
}

/** A car slower than this can stand between the player's car and its camera, m/s. Faster ones are only passing. */
const STANDING = 4;
/** Room a camera keeps from the nose of a car behind it, and the step it is looked for at, m. */
const NOSE_ROOM = 0.6;
const LOOK_STEP = 0.35;

/** The share of the way back from the player's car that a camera has before a car queued behind it, 0 to 1. */
export function roomBehind(vehicles: readonly Vehicle[], x0: number, z0: number, x1: number, z1: number): number {
  const length = Math.hypot(x1 - x0, z1 - z0);
  let open = 1;
  for (const car of vehicles) {
    if (Math.abs(car.v) > STANDING || Math.hypot(worldX(car) - x0, -car.s - z0) > length + halfLength(car) + 1) continue;
    const heading = headingOf(car), sin = Math.sin(heading), cos = Math.cos(heading);
    for (let at = 0; at < length * open; at += LOOK_STEP) {
      const dx = x0 + (x1 - x0) * at / length - worldX(car), dz = z0 + (z1 - z0) * at / length + car.s;
      if (Math.abs(dx * sin - dz * cos) > halfLength(car) + NOSE_ROOM || Math.abs(dx * cos + dz * sin) > halfWidth(car) + 0.3) continue;
      open = Math.max(0, at - LOOK_STEP) / length;
      break;
    }
  }
  return open;
}
