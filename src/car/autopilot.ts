/** Drives the lane by itself, for sightseeing (and for repeatable test runs). */
import { clamp, smoothstep, wrapAngle } from '../core/math';
import { bendLimit } from '../world/bendSpeed';
import { surfaceGrip } from '../world/conditions/grip';
import { LANE_CENTRE, lateralX, roadCurvature, roadHeading, toRoadCoords } from '../world/road';
import type { CarSpec } from './catalog/types';
import { STANDARD, type DriveStyle } from './driveStyle';
import { speedOf, steeringLimit, type CarState, type Controls } from './physics';

/**
 * Sideways acceleration the autopilot allows round the road's own bends and
 * round the sharp ones, and the braking it plans on, all on a dry road (m/s²).
 * Wet roads scale them down with the grip.
 */
const ROAD_LATERAL = 6.5;
const BEND_LATERAL = 4.2;
const CORRECTION = 0.8;
/** The speed the steering was tuned at, m/s. */
const USUAL_PACE = 31;
const HEADING_GAIN = 0.9;
const ACROSS_GAIN = 0.9;

/** How far ahead the car aims: shorter at bend speeds, so it does not cut across the middle. */
export function lookAhead(speed: number): number {
  return 9 + speed * 0.62 - 6 * (1 - smoothstep(14, 30, speed));
}

/** Seconds ahead the lane follower reads the road, to make up for the wheel's delay. */
const PREVIEW = 0.22;

/** The wheel position that keeps a fast car on the lane at offset `lane`. */
function laneFollowing(spec: CarSpec, car: CarState, s: number, u: number, lane: number, speed: number): number {
  const at = s + speed * PREVIEW;
  const bend = wrapAngle(roadHeading(at + 3) - roadHeading(at - 3)) / (6 * Math.hypot(1, Math.tan(roadHeading(at))));
  // The faster the car, the less it turns for the same lock.
  const lock = Math.atan(spec.wheelbase * bend * (1 + 0.0006 * speed * speed));
  const heading = wrapAngle(roadHeading(s) - car.heading);
  const across = Math.atan((ACROSS_GAIN * clamp(lane - u, -2.5, 2.5)) / (speed + 5));
  return (lock + heading * HEADING_GAIN + across) / steeringLimit(spec, speed);
}

/**
 * `lane` is the offset across the road to hold (the right-hand lane unless a
 * feature asks otherwise); `style` sets how hard it corners, brakes and pushes.
 */
export function autopilot(
  spec: CarSpec, car: CarState, cruise = 31, lane = LANE_CENTRE, style: DriveStyle = STANDARD,
): Controls {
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
  const pursuit = angle / steeringLimit(spec, speed);
  // Aiming at a point ahead cuts across bends, the more the faster it goes. A
  // style quicker than the usual pace follows the lane itself instead up there:
  // the lock the bend under it needs, plus what brings its heading and its place
  // across the road back.
  const fast = style.cruise > USUAL_PACE ? smoothstep(USUAL_PACE, USUAL_PACE + 6, speed) : 0;
  const steer = clamp(fast > 0 ? pursuit + (laneFollowing(spec, car, s, u, lane, speed) - pursuit) * fast : pursuit, -1, 1);

  // Slow for the tightest bend coming up.
  let limit = cruise;
  const braking = style.braking;
  for (let ahead = 10; ahead <= 150; ahead += 14) {
    const bend = Math.abs(roadCurvature(s + ahead));
    const safe = Math.sqrt((ROAD_LATERAL * style.cornering * grip) / Math.max(bend, 0.0004) + ahead * 2 * braking * grip);
    limit = Math.min(limit, safe);
  }
  // A sharp bend can need braking from further away than that.
  limit = Math.min(limit, bendLimit(s, 1, BEND_LATERAL * style.cornering * grip, braking * grip));
  const lost = Math.abs(wrapAngle(car.heading - roadHeading(s))) > 1.4;
  const gap = (lost ? 8 : limit) - speed;
  return {
    steer,
    throttle: clamp(gap * 0.28, 0, style.pedal),
    // Harder braking is planned on, so it is asked for sooner too.
    brake: clamp(-gap * 0.14 * Math.max(1, braking / 3) - 0.1, 0, Math.max(0.8, (0.8 * style.pedal) / STANDARD.pedal)),
    handbrake: false,
    shiftUp: false,
    shiftDown: false,
  };
}
