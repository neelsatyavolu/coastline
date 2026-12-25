/** Engine speed, gear selection and the force reaching the driven wheels. */
import { clamp, damp, lerp, smoothstep } from '../core/math';
import type { CarSpec } from './catalog/types';
import { engineTorque } from './spec';

export type Transmission = 'auto' | 'manual';

export interface Drivetrain {
  /** -1 reverse, 1 upwards forward. */
  readonly gear: number;
  /** 0 until the first step, which brings the engine up to idle. */
  readonly rpm: number;
  /** Seconds of torque cut left in the current shift. */
  readonly shifting: number;
  /** Seconds until the automatic box may change gear again. */
  readonly cooldown: number;
  /** Seconds spent stopped with the brake held, before reverse engages. */
  readonly reverseHold: number;
  readonly limiter: number;
}

export interface DriverDemand {
  readonly throttle: number;
  readonly brake: number;
  /** The accelerator key or pedal before smoothing, if it differs from `throttle`. */
  readonly pedal?: number;
  readonly shiftUp: boolean;
  readonly shiftDown: boolean;
}

export const initialDrivetrain: Drivetrain = {
  gear: 1, rpm: 0, shifting: 0, cooldown: 0, reverseHold: 0, limiter: 0,
};

export const gearRatio = (spec: CarSpec, gear: number): number =>
  (gear < 0 ? spec.reverseGear : spec.gears[clamp(gear, 1, spec.gears.length) - 1]!) * spec.finalDrive;

/** Engine speed the road wheels would impose in `gear`. */
export const wheelRpm = (spec: CarSpec, wheelSpeed: number, gear: number): number =>
  (Math.abs(wheelSpeed) / spec.wheelRadius) * gearRatio(spec, gear) * (60 / (Math.PI * 2));

export type ShiftEvent = 'up' | 'down' | null;

export interface DrivetrainStep {
  readonly drivetrain: Drivetrain;
  /** Longitudinal force at the driven contact patches, signed. */
  readonly force: number;
  /** Pedals after reversing swaps their roles. */
  readonly throttle: number;
  readonly brake: number;
  readonly shift: ShiftEvent;
}

/** Throttle below which the driver has lifted right off, and above which they want everything. */
const LIFTED = 0.03;
/** Share of the redline at which a light pedal changes up. */
const GENTLE_UP = 0.42;
const KICKDOWN = 0.9;
/** An automatic change down must land at least this far under the redline, in rpm, */
const REDLINE_MARGIN = 700;
/** and this far under the next change up, so that the box cannot hunt. */
const SHIFT_GAP = 300;
/** Speed in m/s past the top speed over which the limiter takes all the power away. */
const LIMITER_FADE = 0.5;

function chooseGear(
  spec: CarSpec, d: Drivetrain, demand: DriverDemand, speed: number, wheelSpeed: number,
  mode: Transmission, spinning: boolean,
): { gear: number; shift: ShiftEvent } {
  const keep = { gear: d.gear, shift: null };
  const redlineIn = (gear: number): boolean => wheelRpm(spec, wheelSpeed, gear) > spec.redlineRpm - 250;
  if (mode === 'manual') {
    if (demand.shiftUp && d.gear >= 1 && d.gear < spec.gears.length) return { gear: d.gear + 1, shift: 'up' };
    if (demand.shiftDown && d.gear > 1 && !redlineIn(d.gear - 1)) return { gear: d.gear - 1, shift: 'down' };
    return keep;
  }
  if (d.gear < 1 || d.cooldown > 0) return keep;
  const rpm = wheelRpm(spec, wheelSpeed, d.gear);
  // Lifting off holds the gear for the corner exit, unless the engine is about to run out.
  const lifted = (demand.pedal ?? demand.throttle) < LIFTED;
  // A light pedal changes up early, so a cruise is not held in a low gear; from half
  // throttle up the points are as they always were.
  const floor = lerp(spec.redlineRpm * GENTLE_UP, 5200, smoothstep(0.25, 0.5, demand.throttle));
  const upAt = lifted ? spec.redlineRpm - 300 : lerp(floor, spec.redlineRpm - 180, demand.throttle);
  // Under braking there is no change up to run into.
  const braking = demand.brake > 0.1;
  const downAt = braking ? 5200 : lerp(2800, 4700, demand.throttle);
  // Wheelspin holds the gear, except on the limiter, where holding it would leave the car stuck there.
  // A car with more torque than grip would spin up to the limiter in every low gear and never change up.
  const held = spinning && d.limiter <= 0;
  if (d.gear < spec.gears.length && rpm > upAt && !held && demand.brake < 0.1 && speed > 3) {
    return { gear: d.gear + 1, shift: 'up' };
  }
  const redlineCap = spec.redlineRpm - REDLINE_MARGIN;
  // Engine speed a change down has to stay under while the box is free to change up.
  const downCap = Math.min(redlineCap, upAt - SHIFT_GAP);
  // Spinning wheels already have more torque than they can use.
  if (demand.throttle > KICKDOWN && demand.brake < 0.1 && !spinning) {
    let low = d.gear;
    while (low > 1 && wheelRpm(spec, wheelSpeed, low - 1) < downCap) low--;
    // Pulling through the gears never triggers this: the gear just left would be too high.
    if (low < d.gear) return { gear: low, shift: 'down' };
  }
  // Nor while the wheels spin: the box would drop straight back to the gear it just left the limiter in.
  if (d.gear > 1 && rpm < downAt && !spinning && !redlineIn(d.gear - 1)
    && wheelRpm(spec, wheelSpeed, d.gear - 1) < (braking ? redlineCap : downCap)) {
    return { gear: d.gear - 1, shift: 'down' };
  }
  return keep;
}

export function stepDrivetrain(
  spec: CarSpec, d: Drivetrain, demand: DriverDemand, forwardSpeed: number, wheelSpeed: number,
  mode: Transmission, spinning: boolean, dt: number,
): DrivetrainStep {
  // Holding the brake at a standstill selects reverse; throttle returns to first.
  const stopped = Math.abs(forwardSpeed) < 0.6;
  let gear = d.gear;
  let reverseHold = stopped && demand.brake > 0.5 && demand.throttle < 0.1 && gear >= 1 ? d.reverseHold + dt : 0;
  if (reverseHold > 0.3) {
    gear = -1;
    reverseHold = 0;
  } else if (gear < 0 && demand.throttle > 0.5 && demand.brake < 0.1 && forwardSpeed > -0.8) {
    gear = 1;
  }
  const reversing = gear < 0;
  const throttle = reversing ? demand.brake : demand.throttle;
  const brake = reversing ? demand.throttle : demand.brake;

  const choice = chooseGear(spec, { ...d, gear }, demand, forwardSpeed, wheelSpeed, mode, spinning);
  gear = choice.gear;
  const shifting = choice.shift ? spec.shiftSeconds : Math.max(0, d.shifting - dt);
  const cooldown = choice.shift ? 0.34 : Math.max(0, d.cooldown - dt);

  // Below a crawl the clutch slips and the engine follows the throttle.
  const slipping = clamp(1 - Math.abs(wheelSpeed) / 11, 0, 1);
  const free = spec.idleRpm + throttle * (spec.launchRpm - spec.idleRpm) * slipping;
  const target = Math.max(free, wheelRpm(spec, wheelSpeed, gear));
  const was = Math.max(d.rpm, spec.idleRpm);
  const rpm = Math.min(spec.redlineRpm + 120, damp(was, target, choice.shift ? 40 : 24, dt));
  const limiter = rpm >= spec.redlineRpm ? 0.07 : Math.max(0, d.limiter - dt);

  const cut = shifting > 0 || limiter > 0;
  const drag = throttle < 0.05 && Math.abs(forwardSpeed) > 1 ? -0.16 * (rpm / spec.redlineRpm) : 0;
  const governed = clamp(1 - (forwardSpeed - spec.topSpeed) / LIMITER_FADE, 0, 1);
  const torque = cut ? 0 : engineTorque(spec, rpm) * (throttle * governed + drag);
  const direction = reversing ? -1 : 1;
  const reverseCap = reversing && forwardSpeed < -9 ? 0 : 1;
  const force = (torque * gearRatio(spec, gear) * spec.efficiency * direction * reverseCap) / spec.wheelRadius;

  return {
    drivetrain: { gear, rpm, shifting, cooldown, reverseHold, limiter },
    force: reversing ? force * 0.45 : force,
    throttle,
    brake,
    shift: choice.shift,
  };
}
