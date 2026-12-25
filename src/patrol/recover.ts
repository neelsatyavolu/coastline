/** How a fleeing driver catches a slide, so a PIT has to be clean to spin them round. */
import type { CarSpec } from '../car/catalog/types';
import { NO_CONTROLS, speedOf, steeringLimit, type CarState, type Controls } from '../car/physics';
import { clamp } from '../core/math';

/** Slides past this angle are caught; past `LOST` the driver has spun and gives up. */
export const CATCH = 0.2;
export const LOST = 1.25;

/** Angle of travel off the car's heading, positive when sliding to the right. */
export const slipAngle = (car: CarState): number => Math.atan2(car.vr, Math.max(1, car.vf));

/**
 * Counter-steer towards the direction of travel and hold a little throttle to keep
 * the rear settled, or null when the car is gripping, too slow, reversing or gone.
 */
export function catchSlide(spec: CarSpec, car: CarState): Controls | null {
  const speed = speedOf(car);
  const slip = slipAngle(car);
  if (speed < 7 || car.vf <= 0 || Math.abs(slip) < CATCH || Math.abs(slip) > LOST) return null;
  // Point the front wheels down the road the car is actually travelling, and damp the yaw.
  const angle = slip - 0.12 * car.yawRate;
  const steer = clamp(angle / steeringLimit(spec, speed, false), -1, 1);
  return { ...NO_CONTROLS, steer, throttle: Math.abs(slip) < 0.6 ? 0.35 : 0.15 };
}
