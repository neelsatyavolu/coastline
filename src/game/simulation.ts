/** Runs the car at a fixed rate and blends between steps for smooth frames. */
import { autopilot } from '../car/autopilot';
import { onLine } from '../car/pathFollow';
import type { CarSpec } from '../car/catalog/types';
import { STANDARD, type DriveStyle } from '../car/driveStyle';
import { sideOf, type Bump } from '../car/damage/state';
import { spawn, speedOf, stepCar, type CarState, type Controls, type Settings, type Telemetry } from '../car/physics';
import { lerp, wrapAngle } from '../core/math';
import { LANE_CENTRE, lateralX, roadHeading, toRoadCoords } from '../world/road';
import { TOWN_GROUND } from '../patrol/town/ground';
import { createBendWatch } from './bendWatch';
import { createDriftWatch } from './drift';
import { createContactLog, createEventBus, type EventBus } from './events';
import type { Feature } from './feature';
import type { AutopilotPass } from './autopilotPass';

export const STEP = 1 / 120;
const MAX_STEPS = 10;
/**
 * How long the self-driving car may stand still before it is put back on the
 * road: soon when it is out of its lane (nose to nose with oncoming traffic,
 * where neither can move), much later when it may only be queuing.
 */
const STUCK_OUT_OF_LANE = 6;
const STUCK_IN_LANE = 25;
const OUT_OF_LANE = 1.2;

export interface Events {
  readonly shifts: ReadonlyArray<'up' | 'down'>;
  /** Hardest barrier hit this frame, m/s. Features voice their own collisions. */
  readonly impact: number;
  /** Side of the car that struck the barrier (-1 left, 0 front/rear, 1 right). */
  readonly barrierSide?: -1 | 0 | 1;
  /** The self-driving car was stuck and has been put back on the road. */
  readonly recovered?: boolean;
  /** What struck the car this frame, side by side. */
  readonly bumps?: readonly Bump[];
}

export interface Simulation {
  /** State blended to the current instant, for drawing. */
  readonly view: CarState;
  readonly telemetry: Telemetry;
  readonly distance: number;
  /** `style` is how the car drives while it drives itself. */
  advance(dt: number, controls: Controls, settings: Settings, auto: boolean, style?: DriveStyle): Events;
  /** Return to the lane at rest, or start with a supplied rolling state. */
  /** `keep` when a car is only being put back on the road: the world stays as it has been left. */
  reset(s?: number | CarState, keep?: boolean): void;
  /** The player has taken the wheel: what the car had begun is not theirs. */
  takeOver(): void;
}

export function interpolate(a: CarState, b: CarState, t: number): CarState {
  return {
    ...b,
    x: lerp(a.x, b.x, t),
    z: lerp(a.z, b.z, t),
    heading: a.heading + wrapAngle(b.heading - a.heading) * t,
    steerAngle: lerp(a.steerAngle, b.steerAngle, t),
    vf: lerp(a.vf, b.vf, t),
  };
}

const AT_REST: Telemetry = { slip: 0, offroad: 0, impact: 0, scrape: 0, shift: null, load: 0, rumble: 0 };

/** The side of the car facing the barrier it has just hit. */
function barrierBump(car: CarState, speed: number, grid: boolean): Bump {
  if (grid) {
    const normal = TOWN_GROUND.corridor.coords(car.x, car.z).s;
    return { side: sideOf(car.heading, -Math.cos(normal), -Math.sin(normal)), speed };
  }
  const { s, u } = toRoadCoords(car.x, car.z);
  // The road's own right, towards the ocean, or its left.
  const out = Math.sign(u) || 1;
  const road = roadHeading(s);
  return { side: sideOf(car.heading, out * Math.cos(road), out * Math.sin(road)), speed };
}

/** What the car itself gets up to is reported to `bus`: barrier crashes, drifts and bends ahead. */
/** The first offset a feature asks the self-driving car to hold, else null for its own lane. */
function laneFor(features: readonly Feature[], car: CarState): { now: number; ahead: number } | null {
  for (const feature of features) {
    const lane = feature.autopilotLane?.(car);
    if (lane) return lane;
  }
  return null;
}

/** Where the first feature with a view on passing traffic wants the self-driving car, else null. */
function passFor(features: readonly Feature[], car: CarState, style: DriveStyle, spec: CarSpec): AutopilotPass | null {
  for (const feature of features) {
    const pass = feature.autopilotPass?.(car, style, STEP, spec);
    if (pass) return pass;
  }
  return null;
}

/** The car moved straight across the road to offset `u`, for judging what is ahead there. */
function across(car: CarState, u: number): CarState {
  const at = toRoadCoords(car.x, car.z);
  return { ...car, x: car.x + lateralX(at.s, u) - lateralX(at.s, at.u) };
}

export function createSimulation(
  startS = 0, features: readonly Feature[] = [], bus: EventBus = createEventBus(),
): Simulation {
  const barriers = createContactLog();
  const drift = createDriftWatch(bus);
  const bends = createBendWatch(bus);
  /** Seconds of physics run, for telling one barrier contact from the next. */
  let clock = 0;
  let current = spawn(startS);
  let previous = current;
  let view = current;
  let telemetry = AT_REST;
  let carry = 0;
  let distance = 0;
  let queuedUp = false;
  let queuedDown = false;
  let stalled = 0;
  /** Idle speed of the car last driven; unknown until the first frame. */
  let idleRpm = 0;
  /** A car just put on the road has not turned its engine over: shows it idling. */
  const idling = (car: CarState): CarState =>
    car.drivetrain.rpm >= idleRpm ? car : { ...car, drivetrain: { ...car.drivetrain, rpm: idleRpm } };

  return {
    get view() { return view; },
    get telemetry() { return telemetry; },
    get distance() { return distance; },
    advance(dt, controls, settings, auto, style = STANDARD) {
      carry = Math.min(carry + dt, STEP * MAX_STEPS);
      // A tap between physics steps must not be lost.
      queuedUp ||= controls.shiftUp;
      queuedDown ||= controls.shiftDown;
      idleRpm = settings.spec.idleRpm;
      const ready = idling(current);
      if (ready !== current) current = previous = ready;
      const shifts: Array<'up' | 'down'> = [];
      let impact = 0;
      let barrierSide: -1 | 0 | 1 = 0;
      const bumps: Bump[] = [];
      while (carry >= STEP) {
        carry -= STEP;
        previous = current;
        const lane = auto ? laneFor(features, current) : null;
        const pass = auto && !lane ? passFor(features, current, style, settings.spec) : null;
        const probe = lane ? across(current, lane.ahead) : current;
        const input = pass?.drive
          ? onLine(settings.spec, current, pass.drive.line, pass.drive.throttle, pass.drive.brake)
          : auto ? autopilot(
            settings.spec, current,
            Math.min(style.cruise, pass?.limit ?? Infinity, ...features.map((f) => f.autopilotLimit?.(probe, style, pass?.u) ?? Infinity)),
            lane?.now ?? pass?.u, style,
          )
          : features.reduce((now, f) => f.steer?.(current, now, settings.spec, STEP) ?? now,
            { ...controls, shiftUp: queuedUp, shiftDown: queuedDown });
        queuedUp = queuedDown = false;
        const result = stepCar(current, input, auto ? { ...settings, assist: 'full', transmission: 'auto' } : settings, STEP);
        current = result.car;
        telemetry = result.telemetry;
        clock += STEP;
        let crashed = telemetry.impact > 0;
        if (crashed) {
          const bump = barrierBump(current, telemetry.impact, settings.ground === TOWN_GROUND);
          bumps.push(bump);
          if (telemetry.impact >= impact) {
            barrierSide = bump.side === 'left' ? -1 : bump.side === 'right' ? 1 : 0;
          }
        }
        if ((crashed || telemetry.scrape > 0) && barriers.touch('barrier', telemetry.impact, clock)) {
          bus.emit({ type: 'crash', target: 'barrier', speed: telemetry.impact });
        }
        for (const feature of features) {
          const hit = feature.collide?.(current, STEP, settings.spec);
          if (!hit) continue;
          // It was pushed away from what it struck.
          if (hit.impact > 0) {
            const side = sideOf(current.heading, current.x - hit.car.x, current.z - hit.car.z);
            bumps.push({ side, speed: hit.impact });
          }
          current = hit.car;
          crashed ||= hit.impact > 0;
        }
        drift.step(current, crashed, STEP);
        if (settings.ground !== TOWN_GROUND) bends.step(current);
        if (telemetry.shift) shifts.push(telemetry.shift);
        impact = Math.max(impact, telemetry.impact);
        distance += Math.hypot(current.x - previous.x, current.z - previous.z);
        stalled = auto && speedOf(current) < 1 ? stalled + STEP : 0;
      }
      let recovered = false;
      if (stalled > STUCK_OUT_OF_LANE) {
        const { u } = toRoadCoords(current.x, current.z);
        if (stalled > STUCK_IN_LANE || Math.abs(u - LANE_CENTRE) > OUT_OF_LANE) {
          this.reset();
          recovered = true;
        }
      }
      if (!Number.isFinite(current.x + current.z + current.vf)) {
        console.error('The physics produced an invalid position; putting the car back on the road.');
        this.reset(toRoadCoords(previous.x, previous.z).s || 0);
      }
      view = interpolate(previous, current, carry / STEP);
      return { shifts, impact, barrierSide, recovered, bumps };
    },
    reset(start: number | CarState = -current.z, keep = false) {
      current = previous = view = idling(typeof start === 'number' ? spawn(start) : start);
      telemetry = AT_REST;
      carry = 0;
      stalled = 0;
      barriers.clear();
      drift.reset();
      bends.reset(-current.z);
      for (const feature of features) feature.reset?.(current, keep);
    },
    takeOver() {
      drift.reset();
      for (const feature of features) feature.takeOver?.();
    },
  };
}
