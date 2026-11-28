/**
 * The Vanquish, Emira and Taycan: published figures, how close the simulation
 * gets to them, and how they behave on a keyboard.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { autopilot } from '../src/car/autopilot';
import { CARS } from '../src/car/catalog';
import type { CarId, CarSpec } from '../src/car/catalog/types';
import { GT3 } from '../src/car/catalog/gt3';
import { initialDrivetrain } from '../src/car/drivetrain';
import { NO_CONTROLS, spawn, speedOf, stepCar, type CarState, type Controls, type Settings } from '../src/car/physics';
import { readGlbJson } from '../src/car/modelContract';
import { engineTorque } from '../src/car/spec';
import { LANE_CENTRE, roadCurvature, roadGrade, toRoadCoords } from '../src/world/road';

const DT = 1 / 120;

interface Figures {
  readonly id: CarId;
  readonly kw: number;
  readonly nm: number;
  readonly mass: number;
  readonly drive: 'rear' | 'all';
  readonly gears: number;
  readonly redline: number;
  readonly topKmh: number;
  readonly to100: number;
  /** Length, width and height in metres, mirrors excluded. */
  readonly size: readonly [number, number, number];
  readonly wheelbase: number;
}

const ROWS: readonly Figures[] = [
  {
    id: 'vanquish', kw: 614, nm: 1000, mass: 1880, drive: 'rear', gears: 8, redline: 7000,
    topKmh: 345, to100: 3.4, size: [4.85, 1.98, 1.29], wheelbase: 2.89,
  },
  {
    id: 'emira', kw: 298, nm: 420, mass: 1450, drive: 'rear', gears: 6, redline: 6800,
    topKmh: 290, to100: 4.3, size: [4.41, 1.9, 1.23], wheelbase: 2.58,
  },
  {
    id: 'taycan', kw: 420, nm: 650, mass: 2220, drive: 'all', gears: 2, redline: 16000,
    topKmh: 250, to100: 4.0, size: [4.96, 1.97, 1.38], wheelbase: 2.9,
  },
];

/** A stretch of road with next to no slope or bend, for straight line figures. */
const FLAT = Array.from({ length: 2000 }, (_, i) => 20 + i * 10)
  .find((s) => Math.abs(roadGrade(s)) < 0.002 && Math.abs(roadCurvature(s)) < 0.0006)!;

function run(
  start: CarState, seconds: number, controls: (car: CarState, t: number) => Partial<Controls>,
  settings: Settings, watch?: (car: CarState, t: number) => void,
): CarState {
  let car = start;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    car = stepCar(car, { ...NO_CONTROLS, ...controls(car, i * DT) }, settings, DT).car;
    watch?.(car, i * DT);
  }
  return car;
}

/** Full throttle with the car held on one straight spot, so only the figures count. */
function flatOut(settings: Settings, seconds: number, watch?: (car: CarState, t: number) => void): CarState {
  const start = spawn(FLAT);
  let car = start;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const next = stepCar(car, { ...NO_CONTROLS, throttle: 1 }, settings, DT).car;
    car = { ...next, x: start.x, z: start.z, heading: start.heading, vr: 0, yawRate: 0 };
    watch?.(car, (i + 1) * DT);
  }
  return car;
}

const bodySlip = (car: CarState): number => (speedOf(car) < 2 ? 0 : Math.abs(Math.atan2(car.vr, car.vf)));
const moving = (spec: CarSpec, s: number, vf: number): CarState => {
  // The gear an automatic would be in: the first with room under the redline.
  const rpm = (g: number): number => (vf / spec.wheelRadius) * spec.gears[g]! * spec.finalDrive * (30 / Math.PI);
  const index = spec.gears.findIndex((_, g) => rpm(g) < spec.redlineRpm * 0.8);
  return { ...spawn(s, 0), vf, drivetrain: { ...initialDrivetrain, gear: index < 0 ? spec.gears.length : index + 1 } };
};

describe('rumble strips', () => {
  /** How far right of the middle a car first has a tyre on the right hand strip. */
  const touches = (spec: CarSpec): number => {
    for (let u = 0; u < 7; u += 0.01) {
      const car = { ...spawn(FLAT, u), vf: 10 };
      if (stepCar(car, NO_CONTROLS, { spec, assist: 'full', transmission: 'auto' }, DT).telemetry.rumble === 1) return u;
    }
    return Infinity;
  };

  it('are met by each car’s own tyres', () => {
    const wide = touches({ ...GT3.spec, track: GT3.spec.track + 0.4 });
    expect(touches(GT3.spec) - wide).toBeCloseTo(0.2, 1);
  });
});

describe('dash screens', () => {
  it('keep the texture coordinates the dash is drawn with', () => {
    for (const { spec, look } of CARS) {
      const json = readGlbJson(new Uint8Array(readFileSync(path.join(import.meta.dirname, '../public/assets', look.model))));
      const screen = json.nodes?.find((node) => node.name === 'screen');
      if (!screen) continue;
      // Compression may move the mesh into a child node.
      const holder = screen.mesh === undefined ? json.nodes![screen.children![0]!]! : screen;
      for (const primitive of json.meshes![holder.mesh!]!.primitives) {
        expect(primitive.attributes.TEXCOORD_0, spec.id).toBeDefined();
      }
    }
  });
});

describe.each(ROWS.map((row) => [row.id, row] as const))('the %s', (id, row) => {
  const entry = CARS.find((c) => c.spec.id === id)!;
  const spec = entry?.spec;
  const full = (): Settings => ({ spec, assist: 'full', transmission: 'auto' });

  it('is in the catalogue with its published figures', () => {
    expect(entry).toBeDefined();
    expect(spec.mass).toBe(row.mass);
    expect(spec.gears.length).toBe(row.gears);
    expect(spec.redlineRpm).toBe(row.redline);
    expect(spec.topSpeed * 3.6).toBeCloseTo(row.topKmh, 0);
    expect(spec.halfLength * 2).toBeCloseTo(row.size[0], 2);
    expect(spec.halfWidth * 2).toBeCloseTo(row.size[1], 2);
    expect(spec.wheelbase).toBeCloseTo(row.wheelbase, 2);
    if (row.drive === 'rear') expect(spec.frontDrive).toBe(0);
    else expect(spec.frontDrive).toBeGreaterThan(0.2);
    const rpms = Array.from({ length: Math.floor(row.redline / 50) + 1 }, (_, i) => i * 50);
    const torque = Math.max(...rpms.map((rpm) => engineTorque(spec, rpm)));
    const power = Math.max(...rpms.map((rpm) => (engineTorque(spec, rpm) * rpm * Math.PI) / 30 / 1000));
    expect(Math.abs(torque / row.nm - 1), `torque ${torque}`).toBeLessThan(0.02);
    expect(Math.abs(power / row.kw - 1), `power ${power}`).toBeLessThan(0.03);
  });

  it('reaches 100 km/h within a fifth of its figure', () => {
    let time = Infinity;
    flatOut(full(), 15, (car, t) => { if (time === Infinity && car.vf >= 100 / 3.6) time = t; });
    expect(time).toBeGreaterThan(row.to100 * 0.8);
    expect(time).toBeLessThan(row.to100 * 1.2);
  });

  it('is within 5% of its top speed after a minute flat out', () => {
    const kmh = flatOut(full(), 60).vf * 3.6;
    expect(Math.abs(kmh / row.topKmh - 1), `${kmh} km/h`).toBeLessThan(0.05);
  });

  it('only changes up on the way to top speed', () => {
    let gear = 1;
    let downs = 0;
    flatOut(full(), 60, (car) => {
      if (car.drivetrain.gear < gear) downs++;
      gear = car.drivetrain.gear;
    });
    expect(downs).toBe(0);
    expect(gear).toBeGreaterThan(1);
  });

  it('does not spin when steered half way at 100 km/h', () => {
    for (const s of [200, 2400, 5150, 8000]) {
      for (const steer of [0.5, -0.5]) {
        for (const throttle of [0, 0.5, 1]) {
          let worst = 0;
          run(moving(spec, s, 100 / 3.6), 1.2, () => ({ steer, throttle }), full(), (car) => {
            worst = Math.max(worst, bodySlip(car));
          });
          expect(worst, `${s} ${steer} ${throttle}`).toBeLessThan(0.2);
        }
      }
    }
  });

  it('turns in about as readily as the GT3', () => {
    const turned = (s: CarSpec): number => {
      const start = moving(s, FLAT, 100 / 3.6);
      const end = run(start, 0.6, () => ({ steer: 1, throttle: 0.4 }), { spec: s, assist: 'full', transmission: 'auto' });
      return end.heading - start.heading;
    };
    const ratio = turned(spec) / turned(GT3.spec);
    expect(ratio).toBeGreaterThan(0.7);
    expect(ratio).toBeLessThan(1.2);
  });

  it('never spins on Full from a pulled handbrake', () => {
    for (const s of [2400, 8000]) {
      for (const hold of [0.4, 2]) {
        for (const throttle of [0, 1]) {
          let worst = 0;
          run(moving(spec, s, 25), 4, (_, t) => (t < hold
            ? { steer: 1, handbrake: true, throttle }
            : { steer: t < hold + 0.4 ? -1 : 0, throttle: 1 }), full(), (car) => {
            worst = Math.max(worst, bodySlip(car));
          });
          expect(worst, `${s} hold ${hold} throttle ${throttle}`).toBeLessThan(0.75);
        }
      }
    }
  });

  it('stays finite and controllable while the keys are mashed', () => {
    for (const assist of ['full', 'sport', 'off'] as const) {
      run(spawn(500), 30, (_, t) => ({
        steer: Math.sin(t * 2.3) > 0 ? 1 : -1, throttle: Math.sin(t * 0.7) > -0.5 ? 1 : 0,
        brake: Math.sin(t * 1.1) > 0.85 ? 1 : 0, handbrake: Math.sin(t * 0.9) > 0.92,
      }), { spec, assist, transmission: 'auto' }, (car) => {
        expect(Number.isFinite(car.x + car.z + car.vf + car.vr + car.yawRate)).toBe(true);
        expect(speedOf(car)).toBeLessThan(spec.topSpeed + 3);
        expect(Math.abs(car.yawRate)).toBeLessThan(5);
      });
    }
  });

  it('stops from 100 km/h in under 48 m, and reverses', () => {
    const start = moving(spec, FLAT, 100 / 3.6);
    let car = start;
    for (let t = 0; speedOf(car) > 0.5 && t < 6; t += DT) car = stepCar(car, { ...NO_CONTROLS, brake: 1 }, full(), DT).car;
    expect(Math.hypot(car.x - start.x, car.z - start.z)).toBeLessThan(48);
    expect(run(spawn(100), 3, () => ({ brake: 1 }), full()).vf).toBeLessThan(-1.5);
  });

  it('follows the lane under the autopilot', () => {
    let furthest = 0;
    let worst = 0;
    run(spawn(0), 150, (car) => autopilot(spec, car), full(), (car) => {
      const { s, u } = toRoadCoords(car.x, car.z);
      furthest = Math.max(furthest, s);
      worst = Math.max(worst, Math.abs(u - LANE_CENTRE));
    });
    expect(furthest).toBeGreaterThan(3200);
    expect(worst).toBeLessThan(2.6);
  });
});
