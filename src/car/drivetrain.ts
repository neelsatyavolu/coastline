/** Engine speed, gear selection and the force reaching the rear wheels. */
import { clamp, damp, lerp } from '../core/math';
import { SPEC, engineTorque } from './spec';

export type Transmission = 'auto' | 'manual';

export interface Drivetrain {
  /** -1 reverse, 1..6 forward. */
  readonly gear: number;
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
  gear: 1, rpm: SPEC.idleRpm, shifting: 0, cooldown: 0, reverseHold: 0, limiter: 0,
};

export const gearRatio = (gear: number): number =>
  (gear < 0 ? SPEC.reverseGear : SPEC.gears[clamp(gear, 1, SPEC.gears.length) - 1]!) * SPEC.finalDrive;

/** Engine speed the road wheels would impose in `gear`. */
export const wheelRpm = (wheelSpeed: number, gear: number): number =>
  (Math.abs(wheelSpeed) / SPEC.wheelRadius) * gearRatio(gear) * (60 / (Math.PI * 2));

export type ShiftEvent = 'up' | 'down' | null;

export interface DrivetrainStep {
  readonly drivetrain: Drivetrain;
  /** Longitudinal force at the rear contact patches, signed. */
  readonly force: number;
  /** Pedals after reversing swaps their roles. */
  readonly throttle: number;
  readonly brake: number;
  readonly shift: ShiftEvent;
}

/** Throttle below which the driver has lifted, and above which they want everything. */
const LIFTED = 0.15;
const KICKDOWN = 0.9;
/** A kickdown lands in the lowest gear that stays under this engine speed. */
const KICKDOWN_RPM = 6800;

function chooseGear(
  d: Drivetrain, demand: DriverDemand, speed: number, wheelSpeed: number,
  mode: Transmission, spinning: boolean,
): { gear: number; shift: ShiftEvent } {
  const keep = { gear: d.gear, shift: null };
  const redlineIn = (gear: number): boolean => wheelRpm(wheelSpeed, gear) > SPEC.redlineRpm - 250;
  if (mode === 'manual') {
    if (demand.shiftUp && d.gear >= 1 && d.gear < SPEC.gears.length) return { gear: d.gear + 1, shift: 'up' };
    if (demand.shiftDown && d.gear > 1 && !redlineIn(d.gear - 1)) return { gear: d.gear - 1, shift: 'down' };
    return keep;
  }
  if (d.gear < 1 || d.cooldown > 0) return keep;
  const rpm = wheelRpm(wheelSpeed, d.gear);
  // Lifting off holds the gear for the corner exit, unless the engine is about to run out.
  const lifted = (demand.pedal ?? demand.throttle) < LIFTED;
  const upAt = lifted ? SPEC.redlineRpm - 300 : lerp(5200, SPEC.redlineRpm - 180, demand.throttle);
  if (d.gear < SPEC.gears.length && rpm > upAt && !spinning && demand.brake < 0.1 && speed > 3) {
    return { gear: d.gear + 1, shift: 'up' };
  }
  if (demand.throttle > KICKDOWN && demand.brake < 0.1) {
    let low = d.gear;
    while (low > 1 && wheelRpm(wheelSpeed, low - 1) < KICKDOWN_RPM) low--;
    // Pulling through the gears never triggers this: the gear just left would be too high.
    if (low < d.gear) return { gear: low, shift: 'down' };
  }
  const downAt = demand.brake > 0.1 ? 5200 : lerp(2800, 4700, demand.throttle);
  if (d.gear > 1 && rpm < downAt && !redlineIn(d.gear - 1)
    && wheelRpm(wheelSpeed, d.gear - 1) < SPEC.redlineRpm - 700) {
    return { gear: d.gear - 1, shift: 'down' };
  }
  return keep;
}

export function stepDrivetrain(
  d: Drivetrain, demand: DriverDemand, forwardSpeed: number, wheelSpeed: number,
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

  const choice = chooseGear({ ...d, gear }, demand, forwardSpeed, wheelSpeed, mode, spinning);
  gear = choice.gear;
  const shifting = choice.shift ? SPEC.shiftSeconds : Math.max(0, d.shifting - dt);
  const cooldown = choice.shift ? 0.34 : Math.max(0, d.cooldown - dt);

  // Below a crawl the clutch slips and the engine follows the throttle.
  const slipping = clamp(1 - Math.abs(wheelSpeed) / 11, 0, 1);
  const free = SPEC.idleRpm + throttle * (SPEC.launchRpm - SPEC.idleRpm) * slipping;
  const target = Math.max(free, wheelRpm(wheelSpeed, gear));
  const rpm = Math.min(SPEC.redlineRpm + 120, damp(d.rpm, target, choice.shift ? 40 : 24, dt));
  const limiter = rpm >= SPEC.redlineRpm ? 0.07 : Math.max(0, d.limiter - dt);

  const cut = shifting > 0 || limiter > 0;
  const drag = throttle < 0.05 && Math.abs(forwardSpeed) > 1 ? -0.16 * (rpm / SPEC.redlineRpm) : 0;
  const torque = cut ? 0 : engineTorque(rpm) * (throttle + drag);
  const direction = reversing ? -1 : 1;
  const reverseCap = reversing && forwardSpeed < -9 ? 0 : 1;
  const force = (torque * gearRatio(gear) * SPEC.efficiency * direction * reverseCap) / SPEC.wheelRadius;

  return {
    drivetrain: { gear, rpm, shifting, cooldown, reverseHold, limiter },
    force: reversing ? force * 0.45 : force,
    throttle,
    brake,
    shift: choice.shift,
  };
}
