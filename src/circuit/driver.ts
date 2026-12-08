/**
 * An AI driver: reads the car it is in and the cars around it and works the
 * same wheel and pedals the player has. It steers for a point on the racing
 * line a little ahead (further at speed), and holds the speed the profile
 * gives for the line just ahead, braking when it is over. Near a slower car in
 * front it picks a side to pass on, or follows if there is no room. Pure.
 */
import { speedOf, steeringLimit, type CarState, type Controls } from '../car/physics';
import type { CarSpec } from '../car/catalog/types';
import { clamp, wrapAngle } from '../core/math';
import type { RacingLine } from './line';
import { sampleAt, trackCoords, wrapS, type Track } from './track';

export interface Skill {
  /** Seconds before reacting to the lights going out. */
  readonly reaction: number;
  /** Most the line wanders off the ideal, m, and how quickly, 1/s. */
  readonly wander: number;
  readonly wanderRate: number;
}

export interface Plan {
  readonly track: Track;
  readonly line: RacingLine;
  /** Speed to hold at each track sample. */
  readonly speeds: Float64Array;
}

/** Another car, in track terms. */
export interface Nearby {
  readonly s: number;
  readonly u: number;
  /** Speed along the track. */
  readonly v: number;
}

export interface DriverFrame {
  /** Seconds since the lights went out; negative before. */
  readonly sinceGo: number;
  /** Seconds the race has run, for the wander. */
  readonly time: number;
  /** A number of its own, so each driver wanders differently. */
  readonly seed: number;
  readonly others: readonly Nearby[];
  /** Finished: cruise round slowly. */
  readonly cooling: boolean;
}

const CAR_WIDTH = 2.1;
/** Room it leaves when passing beside another car, m. */
const BESIDE = 2.9;
/** How far ahead another car matters, m, and seconds of closing. */
const LOOK_CARS = 45;
const CLOSING_LOOK = 2.5;
/** A car behind this close is treated as alongside, m. */
const ALONGSIDE = 5;
const COOL_SPEED = 25;

/** Ahead distance of `b` from `a` round the lap, in (-length/2, length/2]. */
export function gap(track: Track, a: number, b: number): number {
  const d = wrapS(track, b - a);
  return d > track.length / 2 ? d - track.length : d;
}

/** Where across the track to be at `s`: the line, unless a car in front is in the way. */
function laneFor(plan: Plan, s: number, u: number, v: number, frame: DriverFrame, wander: number): { aim: number; limit: number } {
  const { track, line } = plan;
  const edge = track.halfWidth - 1.4;
  const ideal = clamp(sampleAt(track, line.offset, s) + wander, -edge, edge);
  let aim = ideal;
  let limit = Infinity;
  const ahead = frame.others
    .map((o) => ({ ...o, d: gap(track, s, o.s) }))
    .filter((o) => o.d > -ALONGSIDE && o.d < Math.max(LOOK_CARS, (v - o.v) * CLOSING_LOOK))
    .sort((a, b) => a.d - b.d);
  for (const o of ahead) {
    if (Math.abs(o.u - aim) > BESIDE) continue;
    if (o.d < 0.5 && o.d > -ALONGSIDE) {
      // Alongside: keep to its own side of the other car.
      aim = clamp(o.u + Math.sign(u - o.u || 1) * BESIDE, -edge, edge);
      continue;
    }
    // In front and in the way: pass on whichever side has room, nearer the line first.
    const sides = [o.u - BESIDE, o.u + BESIDE]
      .filter((side) => Math.abs(side) <= edge)
      .sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal));
    if (sides.length > 0 && o.d > CAR_WIDTH * 2) aim = sides[0]!;
    else limit = Math.min(limit, Math.max(0, o.v + Math.max(0, o.d - 9) * 0.8));
  }
  return { aim, limit };
}

export function drive(car: CarState, spec: CarSpec, plan: Plan, skill: Skill, frame: DriverFrame): Controls {
  const hold: Controls = { steer: 0, throttle: 0, brake: 0, handbrake: true, shiftUp: false, shiftDown: false, analogue: true };
  if (frame.sinceGo < skill.reaction) return hold;
  const { track, speeds } = plan;
  const speed = speedOf(car);
  const { s, u } = trackCoords(track, car.x, car.z);
  const wander = skill.wander * Math.sin(frame.time * skill.wanderRate + frame.seed * 2.3)
    * Math.sin(frame.time * skill.wanderRate * 0.37 + frame.seed);
  const { aim, limit } = laneFor(plan, s, u, car.vf, frame, wander);

  // Steer for a point ahead on the chosen line.
  const reach = clamp(5 + speed * 0.32, 7, 38);
  const at = s + reach;
  const h = sampleAt(track, track.heading, at);
  const offsetThere = aim + (sampleAt(track, plan.line.offset, at) - sampleAt(track, plan.line.offset, s));
  const tx = sampleAt(track, track.x, at) + Math.cos(h) * offsetThere;
  const tz = sampleAt(track, track.z, at) + Math.sin(h) * offsetThere;
  const dx = tx - car.x;
  const dz = tz - car.z;
  const alpha = wrapAngle(Math.atan2(dx, -dz) - car.heading);
  const bend = (2 * Math.sin(alpha)) / Math.max(4, Math.hypot(dx, dz));
  const wheel = Math.atan(spec.wheelbase * bend * 1.08);
  const steer = clamp(wheel / steeringLimit(spec, speed), -1, 1);

  // Pedals: the speed wanted just ahead, so the brakes go on in time.
  const target = frame.cooling ? COOL_SPEED : Math.min(sampleAt(track, speeds, s + speed * 0.3 + 2), limit);
  const error = target - car.vf;
  const throttle = error > 0 ? clamp(0.35 + error * 0.35, 0, 1) : 0;
  const brake = error < -0.8 ? clamp(-error * 0.22, 0.15, 1) : 0;
  return { steer, throttle, brake, handbrake: false, shiftUp: false, shiftDown: false, analogue: true };
}
