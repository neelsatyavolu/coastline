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
