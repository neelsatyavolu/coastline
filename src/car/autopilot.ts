/** Drives the lane by itself, for sightseeing (and for repeatable test runs). */
import { clamp, wrapAngle } from '../core/math';
import { bendNear, safeSpeed } from '../world/bends';
import { LANE_CENTRE, lateralX, roadCurvature, roadHeading, toRoadCoords } from '../world/road';
import type { CarSpec } from './catalog/types';
import { speedOf, steeringLimit, type CarState, type Controls } from './physics';

/** How near a sharp bend must be before the wider look ahead, and the braking it plans on (m, m/s²). */
const BEND_LOOKOUT = 700;
const BEND_BRAKING = 3;

export function autopilot(spec: CarSpec, car: CarState, cruise = 31): Controls {
  const speed = speedOf(car);
  const { s } = toRoadCoords(car.x, car.z);
  // Pure pursuit towards a point further ahead the faster we go.
  const look = 9 + speed * 0.62;
  const targetX = lateralX(s + look, LANE_CENTRE);
  const bearing = Math.atan2(targetX - car.x, -(-(s + look) - car.z));
  const error = wrapAngle(bearing - car.heading);
  const angle = Math.atan2(2 * spec.wheelbase * Math.sin(error), look);
  const steer = clamp(angle / steeringLimit(spec, speed), -1, 1);

  // Slow for the tightest bend coming up.
  let limit = cruise;
  for (let ahead = 10; ahead <= 150; ahead += 14) {
    const bend = Math.abs(roadCurvature(s + ahead));
    const safe = Math.sqrt(9.5 / Math.max(bend, 0.0004) + ahead * 6);
    limit = Math.min(limit, safe);
  }
  // A sharp bend can need braking from further away than that.
  if (bendNear(s, BEND_LOOKOUT)) limit = Math.min(limit, safeSpeed(s, 1, BEND_BRAKING));
  const lost = Math.abs(wrapAngle(car.heading - roadHeading(s))) > 1.4;
  const gap = (lost ? 8 : limit) - speed;
  return {
    steer,
    throttle: clamp(gap * 0.28, 0, 0.82),
    brake: clamp(-gap * 0.14 - 0.1, 0, 0.8),
    handbrake: false,
    shiftUp: false,
    shiftDown: false,
  };
}
