/** Speed watch: transfer a passing traffic car to the full vehicle simulation in place. */
import { LT765 } from '../car/catalog/765lt';
import { EMIRA } from '../car/catalog/emira';
import { JESKO } from '../car/catalog/jesko';
import { NEVERA } from '../car/catalog/nevera';
import { PATROL } from '../car/catalog/patrol';
import type { CarSpec } from '../car/catalog/types';
import { spawn, type CarState } from '../car/physics';
import { hash } from '../core/noise';
import { VEHICLES, specOf } from '../traffic/specs';
import { nearestLane } from '../traffic/sim/lanes';
import { worldX, type Vehicle } from '../traffic/sim/state';
import { halfWidth } from '../world/lanes';
import { roadHeading, toRoadCoords } from '../world/road';
import { patrolRoad } from '../world/roadProfile';
import { PURSUIT_SPEED } from './pace';
import { PATROL_START, rolling } from './pursuit';

/** How far either side of the cruiser's line the radar looks. */
const RADAR_WIDTH = 12;

/** On the start road's shoulder: in town two wheels up on the sidewalk, on the highway
 * straddling the edge line short of the barrier. */
export const park = () => patrolRoad ? { ...spawn(PATROL_START), x: 8, heading: 0 } : spawn(PATROL_START, halfWidth(PATROL_START) - 0.2);

/** A traffic car's world position and the way its body faces. */
const placed = (v: Vehicle) => ({ x: worldX(v), z: -v.s, heading: roadHeading(v.s) + v.yaw + (v.dir < 0 ? Math.PI : 0) });

// The unbranded traffic models have no factory data. Match their mass and body,
// with estimated engine output, gearing and tyres for each class.
const classes: Record<string, { name: string; torque: number; top: number; base: CarSpec }> = {
  sedan: { name: 'Sedan', torque: 335, top: 65, base: EMIRA.spec },
  hatchback: { name: 'Hatchback', torque: 290, top: 64, base: EMIRA.spec },
  suv: { name: 'SUV', torque: 460, top: 61, base: EMIRA.spec },
  pickup: { name: 'Pickup', torque: 610, top: 60, base: PATROL.spec },
  van: { name: 'Van', torque: 520, top: 54, base: PATROL.spec },
  coupe: { name: 'Sports coupe', torque: 590, top: 80, base: EMIRA.spec },
  concept: { name: 'Roadster', torque: 490, top: 75, base: EMIRA.spec },
};
const exotics: Record<string, CarSpec> = { jesko: JESKO.spec, '765lt': LT765.spec, nevera: NEVERA.spec };

export function radarCars(cars: readonly Vehicle[], cop: CarState, locked?: number): Vehicle[] {
  const sin = Math.sin(cop.heading);
  const cos = Math.cos(cop.heading);
  const targets: Vehicle[] = [];
  for (const v of cars) {
    const dx = worldX(v) - cop.x;
    const dz = -v.s - cop.z;
    const ahead = dx * sin - dz * cos;
    const range = v.id === locked ? 300 : 150;
    if (ahead < 0 || ahead > range || Math.abs(dx * cos + dz * sin) > RADAR_WIDTH || v.stun > 0 || v.v < 6) continue;
    if (v.dir * Math.cos(roadHeading(v.s) + v.yaw - cop.heading) < 0.94) continue;
    const id = specOf(v.kind).id;
    if (!classes[id] && !exotics[id]) continue;
    targets.push(v);
  }
  return targets.sort((a, b) => (worldX(a) - worldX(b)) * sin + (a.s - b.s) * cos || a.id - b.id);
}

/** Follow the same traffic ID through overtakes. An explicit choice never
 * transfers to another driver, even if the selected car leaves the scan. */
export function createRadar() {
  let targets: Vehicle[] = [];
  let selected: Vehicle | undefined;
  let manual = false;
  let wait = 0;
  return {
    get selected() { return selected; },
    get manual() { return manual; },
    scan(cars: readonly Vehicle[], cop: CarState, dt: number) {
      targets = radarCars(cars, cop, manual ? selected?.id : undefined);
      if (selected) {
        const id = selected.id;
        selected = targets.find((v) => v.id === id);
        // Leave a visible gap so a late Enter cannot select the next car.
        if (!selected) wait = 1;
      } else if (!manual) {
        wait -= dt;
        if (wait <= 0) selected = targets[0];
      }
    },
    pick(id: number | undefined) {
      manual = true;
      selected = targets.find((v) => v.id === id);
    },
    cycle(direction: -1 | 1) {
      if (!targets.length) return;
      const index = selected ? targets.indexOf(selected) : direction > 0 ? -1 : 0;
      selected = targets[(index + direction + targets.length) % targets.length];
      manual = true;
    },
  };
}

export const vehicleName = (car: Vehicle): string => {
  const id = specOf(car.kind).id;
  return (classes[id] ?? exotics[id])!.name;
};

export function suspectSpec(kind: number): CarSpec {
  const { id, width, length, mass, height, engine } = specOf(kind);
  if (exotics[id]) return exotics[id];
  const { base, name, top, torque } = classes[id]!;
  const factor = torque / Math.max(...base.torque.map(([, n]) => n));
  const sports = engine === 'sports';
  const wheelbase = length * 0.59;
  return {
    ...base, name, mass, halfWidth: width / 2, halfLength: length / 2, bodyAhead: 0,
    wheelbase, toFront: wheelbase * (sports ? 0.53 : 0.46), toRear: wheelbase * (sports ? 0.47 : 0.54),
    yawInertia: mass * (length * length + width * width) / 15, track: width - 0.28,
    cgHeight: height * 0.36, wheelRadius: height > 1.8 ? 0.37 : 0.33,
    frontDrive: sports || id === 'pickup' || id === 'van' ? 0 : 0.5, grip: sports ? 1.24 : 1.02,
    downforceArea: sports ? 0.55 : 0, dragArea: width * height * (height > 1.8 ? 0.3 : 0.24),
    brakeForce: mass * 11.5, topSpeed: top, torque: base.torque.map(([rpm, n]) => [rpm, n * factor]),
  };
}

/** Preserve lateral movement too, even if the driver is halfway through a lane change. */
export function fromTraffic(v: Vehicle, spec: CarSpec): CarState {
  return {
    ...rolling(spec, v.s, v.v), x: placed(v).x, heading: placed(v).heading,
    vr: v.vu, yawRate: v.yawRate, accelForward: v.accel,
  };
}

export function lightUp(v: Vehicle, seed: number) {
  const spec = suspectSpec(v.kind);
  const cruise = Math.min(PURSUIT_SPEED, spec.topSpeed) * (0.94 + hash(seed, v.id) * 0.06);
  return { spec, start: fromTraffic(v, spec), cruise };
}

const coupe = VEHICLES.findIndex((v) => v.id === 'coupe');

export function asTraffic(car: CarState, kind = coupe): Vehicle {
  if (!patrolRoad) {
    // The highway's traffic works in road coordinates: along and across the road, yaw relative to it.
    const { s, u } = toRoadCoords(car.x, car.z);
    const yaw = car.heading - roadHeading(s);
    return {
      id: -1, kind, s, u, yaw, yawRate: car.yawRate, lane: nearestLane(u, 1), dir: 1,
      v: car.vf * Math.cos(yaw) - car.vr * Math.sin(yaw), vu: car.vf * Math.sin(yaw) + car.vr * Math.cos(yaw),
      accel: car.accelForward, paint: 0, plate: 0, cruise: car.vf, bias: 0, stun: 0, held: 0, wheel: 0, since: 0,
    };
  }
  return {
    s: -car.z, u: car.x, dir: 1, yaw: car.heading, v: car.vf, vu: car.vr, yawRate: car.yawRate, accel: car.accelForward,
    id: -1, kind, plate: 0, paint: 0, wheel: 0, stun: 0, held: 0, cruise: car.vf, lane: 0, bias: 0, since: 0,
  };
}

export function fleeingVehicle(source: Vehicle, car: CarState, wheel: number): Vehicle {
  return { ...asTraffic(car, source.kind), id: source.id, plate: source.plate, paint: source.paint, wheel };
}
