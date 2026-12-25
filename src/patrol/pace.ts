import { PATROL } from '../car/catalog/patrol';
import type { CarSpec } from '../car/catalog/types';
import { gearRatio } from '../car/drivetrain';
import type { CarState } from '../car/physics';
import { engineTorque } from '../car/spec';

// On a 1.8 km street the cruiser reaches about 138 mph after a turn.
export const PURSUIT_SPEED = 135 * 0.44704;

function resistance(spec: CarSpec, speed: number) {
  return 0.6 * spec.dragArea * speed * speed + 9.81 * spec.mass * spec.rollingResistance;
}

function powerToWeight(spec: CarSpec) {
  return Math.max(...spec.torque.map(([rpm, nm]) => rpm * nm)) * Math.PI / 30 / spec.mass;
}

/** How a cruiser compares with the Charger the suspects were tuned against. */
export interface Pace { readonly speed: number; readonly power: number }
export const CHARGER_PACE: Pace = { speed: 1, power: 1 };

/** A quicker cruiser faces a suspect that runs as much quicker, as far as its own car allows. */
export function paceOf(cop: CarSpec): Pace {
  return {
    speed: cop.topSpeed / PATROL.spec.topSpeed,
    power: powerToWeight(cop) / powerToWeight(PATROL.spec),
  };
}

/** Acceleration a fleeing car can count on at `speed` on a level road, m/s²: its own
 * peak power or the pursuit envelope below, whichever is less. */
export function pursuitAccel(spec: CarSpec, speed: number, pace: Pace = CHARGER_PACE): number {
  const v = Math.max(5, speed);
  const own = powerToWeight(spec) * spec.efficiency / v - resistance(spec, v) / spec.mass;
  const envelope = Math.min(4.6 * pace.power, 96 * pace.power / v - resistance(PATROL.spec, v) / PATROL.spec.mass);
  return Math.max(0, Math.min(own, envelope));
}

/** Match the cruiser's approximate acceleration envelope on level roads.
 * Limit pedal demand, leaving wheelspin, gear changes and drag to stepCar. */
export function pursuitPedal(spec: CarSpec, car: CarState, pace: Pace = CHARGER_PACE): number {
  const speed = Math.max(0, car.vf);
  // 96 W/kg at the wheels approximates the Charger across its gear changes.
  const acceleration = Math.min(4.6 * pace.power,
    96 * pace.power / Math.max(1, speed) - resistance(PATROL.spec, speed) / PATROL.spec.mass);
  const { gear, rpm } = car.drivetrain;
  const force = engineTorque(spec, rpm) * gearRatio(spec, gear) * spec.efficiency / spec.wheelRadius;
  return Math.min(1, (spec.mass * Math.max(0, acceleration) + resistance(spec, speed)) / force);
}
