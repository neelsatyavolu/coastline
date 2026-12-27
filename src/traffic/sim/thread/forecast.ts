/** Where every vehicle near the car will be over the next few seconds. */
import { surfaceGrip } from '../../../world/conditions/grip';
import { bendSpeed, COMFORT_BRAKE } from '../driver';
import { laneU } from '../lanes';
import { halfLength, halfWidth, PATIENCE, perMetre, pulledOver, type Player, type Vehicle } from '../state';
import { curvatureNear } from './curvature';

/** The plan is made at moments this far apart, seconds, this many of them after now. */
export const TICK = 0.3;
export const TICKS = 17;

export interface Forecast {
  readonly dir: 1 | -1;
  /** Driven by someone who is not ordinary traffic: the police, a rival. */
  readonly steered: boolean;
  /** Speed along increasing distance at the end of the plan. */
  readonly vs: number;
  readonly halfLength: number;
  /** At each moment: the ends of a long vehicle stand out of its lane in a bend. */
  readonly halfWidth: Float64Array;
  /** Extra room to its own right that it may move into, metres. */
  readonly outward: number;
  /** Distance and offset at each moment, now first. */
  readonly s: Float64Array;
  readonly u: Float64Array;
}

/** Offset from its lane at which a driver waits to be passed, and how quickly drivers move across, m/s. */
const TURNOUT = 2.55;
const ACROSS = 1.1;
const ACROSS_TURNOUT = 1.7;
/** Oncoming drivers who meet a car in their lane get over by up to this much. */
const DODGE = 2.1;
/** Seconds for which a driver goes on braking or speeding up as now. */
const PERSISTS = 1.2;
/** A driver about this close to losing patience, seconds, may pull over at any moment. */
const WAVERING = 1.6;
/** How far to the outside of a driver the car must be for them to see it there, metres. */
const SEEN = 0.7;

export function forecast(car: Vehicle, me: Player, steered: boolean): Forecast {
  const s = new Float64Array(TICKS + 1);
  const u = new Float64Array(TICKS + 1);
  const along = perMetre(car.s) * car.dir;
  const over = pulledOver(car);
  const target = laneU(car.lane, car.dir) + car.dir * (car.bias + (over ? TURNOUT : 0));
  const reach = Math.min(over ? ACROSS_TURNOUT : ACROSS, Math.max(0, car.v) * 0.14);
  let v = car.v;
  let across = car.vu;
  s[0] = car.s;
  u[0] = car.u;
  for (let i = 1; i <= TICKS; i++) {
    const before = v;
    if (car.stun > 0) v = Math.sign(v) * Math.max(0, Math.abs(v) - 5.5 * TICK);
    else if (i * TICK <= PERSISTS) v = Math.min(Math.max(v, car.cruise), Math.max(0, v + car.accel * TICK));
    // Everyone slows for the bends.
    else if (!steered) v = Math.max(v - COMFORT_BRAKE * TICK, Math.min(v, bendSpeed(car, s[i - 1]!, curvatureNear)));
    s[i] = s[i - 1]! + (along * (before + v) * TICK) / 2;
    if (car.stun > 0) across *= Math.exp(-3.2 * TICK);
    else if (steered) across = i * TICK > PERSISTS ? 0 : across;
    else across += (Math.max(-reach, Math.min(reach, (target - u[i - 1]!) * 0.9)) - across) * 0.78;
    u[i] = u[i - 1]! + across * TICK;
  }
  // One who sees the car coming up on that side lets it by first.
  const wavering = car.dir > 0 && !over && car.held > PATIENCE - WAVERING * (me.push ?? 1) && me.u - car.u < SEEN;
  const long = halfLength(car);
  const body = halfWidth(car) + (car.stun > 0 ? (long - halfWidth(car)) * Math.abs(Math.sin(car.yaw)) : 0);
  return {
    dir: car.dir, steered, vs: v * car.dir, halfLength: long, s, u,
    halfWidth: s.map((at) => body + (long ** 2 * Math.abs(curvatureNear(at))) / 2),
    outward: car.dir < 0 ? DODGE : wavering ? TURNOUT : 0,
  };
}

/** Sideways acceleration counted on for the road's bends, and for those and moving across together, m/s². */
export const bendPull = (cornering: number): number => 9.3 * cornering * surfaceGrip.value;
export const mostPull = (cornering: number): number => 11 * cornering * surfaceGrip.value;
