/** Drives the lane by itself, for sightseeing (and for repeatable test runs). */
import { clamp, smoothstep, wrapAngle } from '../core/math';
import { bendLimit } from '../world/bendSpeed';
import { surfaceGrip } from '../world/conditions/grip';
import { LANE_CENTRE, lateralX, roadCurvature, roadHeading, toRoadCoords } from '../world/road';
import type { CarSpec } from './catalog/types';
import { speedOf, steeringLimit, type CarState, type Controls } from './physics';

/**
 * Sideways acceleration the autopilot allows round the road's own bends and
 * round the sharp ones, and the braking it plans on, all on a dry road (m/s²).
 * Wet roads scale them down with the grip.
 */
const ROAD_LATERAL = 6.5;
const BEND_LATERAL = 4.2;
const BRAKING = 3;
const CORRECTION = 0.8;

/** How far ahead the car aims: shorter at bend speeds, so it does not cut across the middle. */
export function lookAhead(speed: number): number {
  return 9 + speed * 0.62 - 6 * (1 - smoothstep(14, 30, speed));
}

/** `lane` is the offset across the road to hold (the right-hand lane unless a feature asks otherwise). */
export function autopilot(spec: CarSpec, car: CarState, cruise = 31, lane = LANE_CENTRE): Controls {
  const speed = speedOf(car);
  const { s, u } = toRoadCoords(car.x, car.z);
  const grip = surfaceGrip.value;
  // Pure pursuit towards a point further ahead the faster we go.
  const look = lookAhead(speed);
  // Aiming a little past the lane centre pulls the car back to it sooner.
  const aim = lane + clamp((lane - u) * CORRECTION, -1, 1);
  const targetX = lateralX(s + look, aim);
  const bearing = Math.atan2(targetX - car.x, -(-(s + look) - car.z));
  const error = wrapAngle(bearing - car.heading);
  const angle = Math.atan2(2 * spec.wheelbase * Math.sin(error), look);
  const steer = clamp(angle / steeringLimit(spec, speed), -1, 1);

  // Slow for the tightest bend coming up.
  let limit = cruise;
  for (let ahead = 10; ahead <= 150; ahead += 14) {
    const bend = Math.abs(roadCurvature(s + ahead));
    const safe = Math.sqrt((ROAD_LATERAL * grip) / Math.max(bend, 0.0004) + ahead * 2 * BRAKING * grip);
    limit = Math.min(limit, safe);
  }
  // A sharp bend can need braking from further away than that.
  limit = Math.min(limit, bendLimit(s, 1, BEND_LATERAL * grip, BRAKING * grip));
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
