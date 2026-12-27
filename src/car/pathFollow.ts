/**
 * Steers a car exactly along a line drawn on the road: the wheel is set from the
 * line's own curvature a moment ahead, and any drift off it is taken back out at
 * a set rate. For driving styles that go through gaps with a hand's width to spare.
 */
import { clamp, lerp, smoothstep, wrapAngle } from '../core/math';
import { lateralX, toRoadCoords } from '../world/road';
import type { CarSpec } from './catalog/types';
import { speedOf, steeringLimit, type CarState, type Controls } from './physics';
import { lockFor } from './turnTable';

/** A line down the road: its offset across it at each distance. */
export type Line = (s: number) => number;

/** Seconds between turning the wheel and the car turning with it. */
const PREVIEW = 0.15;
/** How quickly the car is brought back to the line, 1/s, in town and at speed, and how firmly that is damped. */
const RETURN = 6.5;
const RETURN_FAST = 5;
const DAMPING = 1.5;
/** Metres either side a line's direction and curvature are read over. */
const REACH = 3;
/** The most drift that is corrected at once, metres. */
const MOST_OFF = 1.6;

/** World x, direction and curvature of `line` at distance `s`. */
function trace(line: Line, s: number): { x: number; heading: number; curvature: number } {
  const x0 = lateralX(s - REACH, line(s - REACH));
  const x = lateralX(s, line(s));
  const x1 = lateralX(s + REACH, line(s + REACH));
  const slope = (x1 - x0) / (2 * REACH);
  const bend = (x1 - 2 * x + x0) / (REACH * REACH);
  return { x, heading: Math.atan(slope), curvature: bend / Math.hypot(1, slope) ** 3 };
}

/** The wheel position, -1..1, that keeps the car on `line`. */
export function followLine(spec: CarSpec, car: CarState, line: Line): number {
  const speed = Math.max(4, speedOf(car));
  const { s } = toRoadCoords(car.x, car.z);
  const here = trace(line, s);
  const ahead = trace(line, s + speed * PREVIEW * Math.cos(here.heading));
  // Which way it is really going: at speed the nose points a little to one side of that.
  const course = car.heading + Math.atan2(car.vr, Math.max(4, car.vf));
  const off = clamp((here.x - car.x) * Math.cos(here.heading), -MOST_OFF, MOST_OFF);
  const drifting = speed * Math.sin(wrapAngle(here.heading - course));
  const rate = lerp(RETURN, RETURN_FAST, smoothstep(30, 60, speed));
  const back = (rate * rate * off + 2 * DAMPING * rate * drifting) / (speed * speed);
  return clamp(lockFor(spec, speed, ahead.curvature + back) / steeringLimit(spec, speed), -1, 1);
}

/** The controls that follow `line` with this throttle and brake; the wheel is moved as finely as by a stick. */
export const onLine = (spec: CarSpec, car: CarState, line: Line, throttle: number, brake: number): Controls => ({
  steer: followLine(spec, car, line), throttle, brake,
  handbrake: false, shiftUp: false, shiftDown: false, analogue: true,
});
