/**
 * Planar two-axle vehicle model with load transfer, a Pacejka-style tyre curve,
 * friction circles at the axles and optional driver aids. Drive goes to the rear
 * wheels, with a share to the front on cars that have it. Heading 0 faces -Z and
 * increases turning right; `vr` is speed to the right.
 */
import { approach, clamp, damp, lerp, smoothstep, wrapAngle } from '../core/math';
import { LANE_CENTRE, roadGrade, roadHeading, lateralX } from '../world/road';
import { SHOULDER, onBridge } from '../world/terrain';
import { extraWidth, narrow } from '../world/lanes';
import { COAST_CORRIDOR, collideWithBarriers, leaningOn, type Corridor } from './barriers';
import type { CarSpec } from './catalog/types';
import { initialDrivetrain, stepDrivetrain, type Drivetrain, type ShiftEvent, type Transmission } from './drivetrain';
import { surfaceGrip } from '../world/conditions/grip';

const GRAVITY = 9.81;
/** Where the rumble strips lie outside the edge lines of the narrow road, and how near a tyre must be. */
const STRIP = 4.2;
const STRIP_REACH = 0.3;
const AIR = 1.2;

export type Assist = 'full' | 'sport' | 'off';

export interface Controls {
  /** -1 full left to 1 full right; digital from the keyboard. */
  readonly steer: number;
  readonly throttle: number;
  readonly brake: number;
  readonly handbrake: boolean;
  readonly shiftUp: boolean;
  readonly shiftDown: boolean;
  /** The wheel and pedals are positions from a stick and triggers: follow them closely. */
  readonly analogue?: boolean;
}

export const NO_CONTROLS: Controls = {
  steer: 0, throttle: 0, brake: 0, handbrake: false, shiftUp: false, shiftDown: false,
};

/** What the car drives on: the walls either side, and the surface's grip, slope and rumble strips. */
export interface Ground {
  readonly corridor: Corridor;
  /** 0 on the road, rising to 1 well off it. `x` and `z` are the car's world position. */
  offroad(s: number, u: number, x?: number, z?: number): number;
  /** Rise per metre along the road. */
  grade(s: number): number;
  /** Offset either side of the rumble strips. */
  strip(s: number): number;
}

/** The coast road. */
export const COAST_GROUND: Ground = {
  corridor: COAST_CORRIDOR,
  offroad: (s, u) => (onBridge(s) ? 0 : smoothstep(SHOULDER - 0.4, SHOULDER + 1.1, Math.abs(narrow(s, u)))),
  grade: roadGrade,
  strip: (s) => STRIP + extraWidth(s),
};

export interface Settings {
  /** The car being driven. */
  readonly spec: CarSpec;
  readonly assist: Assist;
  readonly transmission: Transmission;
  /** Where it is driven; the coast road unless given. */
  readonly ground?: Ground;
  /** Share of the air's drag taken away by a car just ahead (slipstream), 0..1. */
  readonly tow?: number;
}

export interface CarState {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly vf: number;
  readonly vr: number;
  readonly yawRate: number;
  /** Smoothed steering position, -1..1. */
  readonly steerPosition: number;
  /** Front wheel angle in radians. */
  readonly steerAngle: number;
  readonly throttle: number;
  readonly brake: number;
  /** Rear tyre surface speed in excess of road speed. */
  readonly wheelSpin: number;
  /** 1 while the handbrake is on, easing back to 0 as the rear tyres bite again. */
  readonly rearRelease: number;
  readonly drivetrain: Drivetrain;
  /** Body-frame accelerations, used for weight transfer and body motion. */
  readonly accelForward: number;
  readonly accelRight: number;
  /** Seconds left on tyres torn by a police spike strip; they grip FLAT_GRIP as well meanwhile. */
  readonly flat?: number;
}

/** Share of the grip left on tyres torn by spikes. */
export const FLAT_GRIP = 0.55;

export interface Telemetry {
  /** 0..1 how hard the tyres are sliding. */
  readonly slip: number;
  readonly offroad: number;
  readonly impact: number;
  readonly scrape: number;
  /** A wheel on a rumble strip: -1 the left side, 1 the right, 0 neither. */
  readonly rumble: number;
  readonly shift: ShiftEvent;
  /** Throttle actually reaching the engine. */
  readonly load: number;
}

export function spawn(s: number, u = LANE_CENTRE): CarState {
  return {
    x: lateralX(s, u), z: -s, heading: roadHeading(s), vf: 0, vr: 0, yawRate: 0,
    steerPosition: 0, steerAngle: 0, throttle: 0, brake: 0, wheelSpin: 0, rearRelease: 0,
    drivetrain: initialDrivetrain, accelForward: 0, accelRight: 0,
  };
}

export const speedOf = (car: CarState): number => Math.hypot(car.vf, car.vr);

const tyreCurve = (spec: CarSpec, slipAngle: number): number =>
  Math.sin(spec.tyreShape * Math.atan(spec.tyreStiffness * slipAngle));

/** Seconds the rear tyres take to bite again after the handbrake is let go. */
const REGRIP_SECONDS = 0.3;
/** How far, in radians, the aids let the car point away from where it is going. */
const SLIP_LIMIT = { full: 0.55, sport: 0.65 } as const;
/** The tighter limit with the brake on, so that slowing for a bend never becomes a slide. */
const BRAKING_SLIP_LIMIT = { full: 0.14, sport: 0.2 } as const;
/** How firmly yaw is corrected as the slip angle nears that limit, 1/s. */
const SLIP_CATCH = 5;

/**
 * Keeps a sliding car from swapping ends: the nose may fall behind the direction
 * of travel only as fast as the room left under the slip limit allows.
 */
function limitSlip(car: CarState, yawRate: number, limit: number, dt: number): number {
  const speed = speedOf(car);
  // Angle from the nose to the velocity; reversing is left alone.
  const slip = Math.atan2(car.vr, car.vf);
  if (speed < 3 || car.drivetrain.gear < 1 || Math.abs(slip) > 2.2) return yawRate;
  // How fast the direction of travel is itself turning.
  const path = (car.accelRight * car.vf - car.accelForward * car.vr) / (speed * speed);
  const side = Math.sign(slip);
  const needed = path + SLIP_CATCH * (slip - side * limit);
  return side * (needed - yawRate) > 0 ? damp(yawRate, needed, 30, dt) : yawRate;
}

/** Brake pedal travel by which the aids are fully guarding against a slide. */
const GUARD_PEDAL = 0.3;

/** Shares of the cornering grip in use where four driven wheels start, and finish, easing off. */
const CORNER_FROM = 0.3;
const CORNER_FULL = 0.8;

/** How firmly torque vectoring chases the yaw rate the wheel asks for, 1/s. */
const VECTORING_RATE = 8;

/** Share of the steering that still works towards a barrier the car is against. */
const LEAN_STEER = 0.08;

/** Which side of the car has a tyre on a rumble strip `strip` metres out: -1 left, 1 right, 0 neither. */
function rumbleSide(spec: CarSpec, u: number, relative: number, strip: number): -1 | 0 | 1 {
  const across = (spec.track / 2) * Math.cos(relative);
  const lean = Math.sin(relative);
  for (const side of [1, -1] as const) {
    for (const axle of [spec.toFront, -spec.toRear]) {
      if (Math.abs(Math.abs(u + axle * lean + side * across) - strip) < STRIP_REACH) return side;
    }
  }
  return 0;
}

/** The tyres and wings every helped car corners at least as well as: the GT3's. */
const CORNER_REFERENCE = { grip: 1.5, downforceArea: 2.5, mass: 1380 } as const;

type Gripping = Pick<CarSpec, 'grip' | 'downforceArea' | 'mass'>;

/** Sideways acceleration the tyres can give on a dry road, m/s². */
const cornerCapacity = (car: Gripping, speed: number): number =>
  car.grip * (GRAVITY + (0.5 * AIR * car.downforceArea * speed * speed) / car.mass);

/**
 * How much the aids add to a car's cornering grip, so that every car turns as
 * well as the GT3. Pulling away and braking are left as the car's own.
 */
export const cornerHelp = (spec: CarSpec, speed: number): number =>
  Math.max(1, cornerCapacity(CORNER_REFERENCE, speed) / cornerCapacity(spec, speed));

/** Largest steering angle offered at a given speed, so a key press stays usable. */
export function steeringLimit(spec: CarSpec, speed: number, helped = true): number {
  const cornering = cornerCapacity(spec, speed) * (helped ? cornerHelp(spec, speed) : 1);
  return Math.min(0.56, Math.atan((spec.wheelbase * cornering * 0.86) / (speed * speed + 1)) + 0.052);
}

/** Lock-widths a second the wheel follows a stick: quick enough not to be felt. */
const STICK_RATE = 10;
/** How quickly the pedals follow a trigger, 1/s. */
const TRIGGER_RATE = 30;

function steer(car: CarState, input: number, analogue: boolean, settings: Settings, dt: number): [number, number] {
  const reversing = input !== 0 && Math.sign(input) !== Math.sign(car.steerPosition) && car.steerPosition !== 0;
  // A key is all or nothing, so the wheel is eased towards it; a stick already says where it should be.
  const rate = analogue ? STICK_RATE : input === 0 ? 5.5 : reversing ? 8 : 3.1;
  const position = approach(car.steerPosition, clamp(input, -1, 1), rate * dt);
  const speed = speedOf(car);
  let angle = position * steeringLimit(settings.spec, speed, settings.assist !== 'off');
  // Counter-steer help: follow the direction the car is actually travelling.
  const slide = Math.atan2(car.vr, Math.abs(car.vf) + 0.5);
  const help = settings.assist === 'full' ? 0.75 : settings.assist === 'sport' ? 0.6 : 0;
  if (car.vf > 5 && Math.abs(slide) > 0.05) angle += (slide - Math.sign(slide) * 0.05) * help;
  return [position, clamp(angle, -0.62, 0.62)];
}

export function stepCar(
  car: CarState, controls: Controls, settings: Settings, dt: number,
): { car: CarState; telemetry: Telemetry } {
  const { spec } = settings;
  const ground = settings.ground ?? COAST_GROUND;
  const { corridor } = ground;
  const { s, u } = corridor.coords(car.x, car.z);
  const offroad = ground.offroad(s, u, car.x, car.z);
  const grip = spec.grip * surfaceGrip.value * (1 - 0.42 * offroad) * (car.flat ? FLAT_GRIP : 1);
  const analogue = controls.analogue === true;
  const throttle = damp(car.throttle, controls.throttle, analogue ? TRIGGER_RATE : controls.throttle > car.throttle ? 11 : 18, dt);
  const brakeInput = damp(car.brake, controls.brake, analogue ? TRIGGER_RATE : controls.brake > car.brake ? 13 : 20, dt);
  // Tyres cranked into a rail would only grind the car to a halt against it.
  const into = leaningOn(spec, car.x, car.z, car.heading, corridor);
  const wheel = into * controls.steer > 0 ? into * Math.min(Math.abs(controls.steer), LEAN_STEER) : controls.steer;
  const [steerPosition, steerAngle] = steer(car, wheel, analogue, settings, dt);

  const speed = speedOf(car);
  const downforce = 0.5 * AIR * spec.downforceArea * speed * speed;
  const transfer = (spec.mass * car.accelForward * spec.cgHeight) / spec.wheelbase;
  const weight = spec.mass * GRAVITY;
  const loadFront = Math.max(900, (weight * spec.toRear) / spec.wheelbase - transfer + downforce * 0.44);
  const loadRear = Math.max(900, (weight * spec.toFront) / spec.wheelbase + transfer + downforce * 0.56);

  const power = stepDrivetrain(
    spec, car.drivetrain,
    {
      throttle, brake: brakeInput, pedal: controls.throttle,
      shiftUp: controls.shiftUp, shiftDown: controls.shiftDown,
    },
    car.vf, car.vf + car.wheelSpin, settings.transmission, car.wheelSpin > 1.5, dt,
  );

  const forwardSign = Math.abs(car.vf) < 0.05 ? 0 : Math.sign(car.vf);
  // Tyre side forces only mean something once the car is rolling (see below).
  const gripping = smoothstep(1.2, 7, Math.abs(car.vf) + Math.abs(car.vr) * 0.6);
  const brakeForce = power.brake * Math.min(spec.brakeForce, grip * (loadFront + loadRear)) * forwardSign;
  const handbrake = controls.handbrake;

  // Friction circles: drive and braking use up cornering grip.
  const rearLimit = grip * loadRear * 1.04;
  const frontLimit = grip * loadFront;
  const rearRelease = handbrake ? 1 : Math.max(0, car.rearRelease - dt / REGRIP_SECONDS);
  // With help on, half the engine stays connected so the throttle can hold a slide.
  const assisted = settings.assist !== 'off';
  const help = assisted ? cornerHelp(spec, speed) : 1;
  const engine = handbrake ? (assisted ? power.force * 0.5 : 0) : power.force;
  let drive = engine * (1 - spec.frontDrive);
  // The front tyres have no spin of their own: drive beyond their grip is lost.
  let pull = clamp(engine * spec.frontDrive, -frontLimit, frontLimit);
  if (assisted) {
    const lateralUse = clamp((gripping * Math.abs(car.accelRight)) / ((grip * GRAVITY + downforce / spec.mass) * help), 0, 0.94);
    // Grip left over from cornering, and how much of it the aid lets the throttle use.
    const left = Math.sqrt(1 - lateralUse * lateralUse);
    const room = settings.assist === 'full' ? 0.9 : 1.12;
    drive = clamp(drive, -rearLimit, rearLimit * left * room);
    pull = clamp(pull, -frontLimit, frontLimit * left * room);
    // Four driven wheels would gather speed through a bend and run wide of it, so in a
    // corner the drive moves to the rear, and is held to what the rear pair can take.
    if (pull > 0) {
      const moved = smoothstep(CORNER_FROM, CORNER_FULL, lateralUse) * (1 - rearRelease);
      drive = lerp(drive, Math.min(drive + pull, rearLimit * left * room), moved);
      pull *= 1 - moved;
    }
  }
  const excess = Math.max(0, Math.abs(drive) - rearLimit);
  const wheelSpin = clamp(car.wheelSpin + ((excess / 160) - car.wheelSpin * (excess > 0 ? 1.2 : 7)) * dt, 0, 22);
  if (excess > 0) drive = Math.sign(drive) * rearLimit * 0.88;

  const rearBrake = brakeForce * (1 - spec.brakeBias)
    + (handbrake ? forwardSign * rearLimit * 0.34 : 0);
  const used = clamp(Math.abs(drive - rearBrake) / rearLimit, 0, 1);
  const circle = Math.max(settings.assist === 'full' ? 0.72 : 0.46, Math.sqrt(1 - used * used * 0.85));
  const frontUsed = (pull - brakeForce * spec.brakeBias) / frontLimit;
  const frontCircle = Math.sqrt(1 - Math.min(0.55, frontUsed ** 2 * 0.5));
  // Braking moves weight off the rear tyres and would swing the tail round. As far as the
  // aids are guarding, cornering grip stays where it was, and the rear never has less of it.
  const guard = assisted ? (1 - rearRelease) * smoothstep(0, GUARD_PEDAL, power.brake) : 0;
  const shifted = guard * Math.min(0, transfer) * grip;
  const rearHold = circle + guard * Math.max(0, frontCircle - circle);
  const rearGrip = (rearLimit - shifted * 1.04) * rearHold
    * (1 - 0.54 * rearRelease) * (1 - clamp(wheelSpin / 40, 0, 0.35));

  const rolling = Math.abs(car.vf);
  // Rolling backwards mirrors what the wheel angle does, but not the damping.
  const slipFront = (car.vf < -0.5 ? -steerAngle : steerAngle)
    - Math.atan2(car.vr + spec.toFront * car.yawRate, rolling + 0.8);
  const slipRear = -Math.atan2(car.vr - spec.toRear * car.yawRate, rolling + 0.8);
  const lateralFront = tyreCurve(spec, slipFront) * (grip * loadFront + shifted) * frontCircle * help;
  const lateralRear = tyreCurve(spec, slipRear) * rearGrip * help;

  const resist = 0.5 * AIR * spec.dragArea * (1 - (settings.tow ?? 0)) * speed * car.vf
    + forwardSign * spec.mass * GRAVITY * (spec.rollingResistance + offroad * 0.09)
    + offroad * car.vf * 85;
  const slope = spec.mass * GRAVITY * ground.grade(s) * Math.cos(car.heading - corridor.heading(s));
  // Front drive pulls the way the wheels point.
  const pullAcross = pull * Math.sin(steerAngle);
  const forceForward = drive + pull * Math.cos(steerAngle) - brakeForce - rearBrake * (handbrake ? 1 : 0)
    - gripping * lateralFront * Math.sin(steerAngle) - resist - slope * smoothstep(0.1, 1.5, rolling + throttle);
  const forceRight = lateralFront * Math.cos(steerAngle) + lateralRear + pullAcross;
  let torque = spec.toFront * lateralFront * Math.cos(steerAngle) + spec.toFront * pullAcross
    - spec.toRear * lateralRear;

  // Torque vectoring: motors at each wheel push the outside harder, turning the car towards
  // the yaw rate the wheel asks for. It is part of the car, not an aid, so it stays on.
  const vectoring = spec.torqueVectoring ?? 0;
  if (vectoring > 0 && car.vf > 4) {
    const wanted = (car.vf * Math.tan(steerAngle)) / spec.wheelbase;
    const reach = vectoring * Math.max(0, drive + pull) * (spec.track / 2);
    torque += clamp((wanted - car.yawRate) * spec.yawInertia * VECTORING_RATE, -reach, reach);
  }

  // Stability control steers the yaw rate towards what the wheel is asking for.
  const stability = (1 - rearRelease)
    * (settings.assist === 'full' ? 5.5 : settings.assist === 'sport' ? 1.6 : 0);
  if (stability > 0 && Math.abs(car.vf) > 4) {
    const wanted = (car.vf * Math.tan(steerPosition * steeringLimit(spec, speed))) / (spec.wheelbase * (1 + 0.0006 * speed * speed));
    // Tyres that are braking have less left for turning, so ask no more of them than that.
    const spare = 1 - guard * (1 - frontCircle);
    const possible = (grip * (GRAVITY + downforce / spec.mass) * spare * help) / speed;
    torque += (clamp(wanted, -possible, possible) - car.yawRate) * stability * spec.yawInertia;
  }

  const accelForward = forceForward / spec.mass;
  const accelRight = forceRight / spec.mass;
  let vf = car.vf + (accelForward + car.yawRate * car.vr) * dt;
  let vr = car.vr + (accelRight - car.yawRate * car.vf) * dt;
  let yawRate = car.yawRate + (torque / spec.yawInertia) * dt;
  if (settings.assist !== 'off') {
    const limit = lerp(SLIP_LIMIT[settings.assist], BRAKING_SLIP_LIMIT[settings.assist], guard);
    yawRate = limitSlip(car, yawRate, limit, dt);
  }
  // Brakes and rolling resistance stop the car; they never push it backwards.
  if (power.brake > 0.05 && forwardSign !== 0 && Math.sign(vf) !== forwardSign) vf = 0;
  if (speed < 0.35 && power.throttle < 0.03) vf = damp(vf, 0, 8, dt);

  // Slip angles are meaningless near zero speed, so roll without slipping there.
  const dynamic = smoothstep(1.2, 7, Math.abs(vf) + Math.abs(vr) * 0.6);
  const kinematicYaw = (vf * Math.tan(steerAngle)) / spec.wheelbase;
  yawRate = kinematicYaw + (yawRate - kinematicYaw) * dynamic;
  vr = kinematicYaw * spec.toRear + (vr - kinematicYaw * spec.toRear) * dynamic;

  const heading = wrapAngle(car.heading + yawRate * dt);
  const moved = {
    x: car.x + (Math.sin(heading) * vf + Math.cos(heading) * vr) * dt,
    z: car.z + (-Math.cos(heading) * vf + Math.sin(heading) * vr) * dt,
    heading, vf, vr, yawRate,
  };
  const contact = collideWithBarriers(spec, moved, corridor);

  const slide = Math.max(
    smoothstep(0.11, 0.34, Math.abs(slipRear)) * smoothstep(4, 12, speed),
    smoothstep(0.16, 0.4, Math.abs(slipFront)) * smoothstep(6, 16, speed),
    smoothstep(0.8, 7, wheelSpin),
    handbrake && speed > 4 ? 0.75 : 0,
  );

  const rumble = speed > 1 ? rumbleSide(spec, u, car.heading - corridor.heading(s), ground.strip(s)) : 0;

  return {
    car: {
      ...contact.pose,
      steerPosition, steerAngle, throttle, brake: brakeInput, wheelSpin, rearRelease,
      drivetrain: power.drivetrain,
      accelForward: damp(car.accelForward, accelForward, 22, dt),
      accelRight: damp(car.accelRight, accelRight, 22, dt),
      ...(car.flat ? { flat: Math.max(0, car.flat - dt) } : {}),
    },
    telemetry: {
      slip: slide * (1 - offroad * 0.7), offroad, impact: contact.impact, scrape: contact.scrape,
      shift: power.shift, load: power.throttle, rumble,
    },
  };
}
