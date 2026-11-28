/** The McLarens: their published figures, and how they drive on a keyboard. */
import { describe, expect, it } from 'vitest';
import { carById } from '../src/car/catalog';
import type { CarId, CarSpec } from '../src/car/catalog/types';
import { initialDrivetrain, wheelRpm } from '../src/car/drivetrain';
import { NO_CONTROLS, spawn, speedOf, stepCar, type CarState, type Controls, type Settings } from '../src/car/physics';
import { engineTorque } from '../src/car/spec';
import { roadGrade, roadHeading } from '../src/world/road';
import { onBridge } from '../src/world/terrain';

interface Target {
  readonly id: CarId;
  readonly kw: number;
  readonly nm: number;
  readonly kg: number;
  readonly gears: number;
  readonly redline: number;
  /** km/h */
  readonly top: number;
  /** Seconds from rest to 100 km/h. */
  readonly sprint: number;
  /** Length, width without mirrors and height, metres. */
  readonly size: readonly [number, number, number];
  readonly wheelbase: number;
}

const TARGETS: readonly Target[] = [
  { id: 'p1', kw: 674, nm: 900, kg: 1550, gears: 7, redline: 8300, top: 350, sprint: 2.8, size: [4.59, 1.95, 1.19], wheelbase: 2.67 },
  { id: '765lt', kw: 563, nm: 800, kg: 1415, gears: 7, redline: 8100, top: 330, sprint: 2.8, size: [4.6, 1.93, 1.16], wheelbase: 2.67 },
  { id: 'w1', kw: 938, nm: 1340, kg: 1500, gears: 8, redline: 9200, top: 350, sprint: 2.7, size: [4.64, 2.07, 1.18], wheelbase: 2.68 },
];

const DT = 1 / 120;
const HUNDRED = 100 / 3.6;

/** A level stretch of road, so no figure is helped or hindered by a slope. */
const LEVEL = (() => {
  let best = 0;
  for (let s = 0; s < 4000; s += 5) {
    if (!onBridge(s) && Math.abs(roadGrade(s)) < Math.abs(roadGrade(best))) best = s;
  }
  return best;
})();

/**
 * Drives on an endless straight: the car is put back on the same spot after every
 * step, keeping its speed and heading, so bends and barriers never come into it.
 */
function treadmill(
  spec: CarSpec, start: Partial<CarState>, seconds: number, controls: (t: number) => Partial<Controls>,
  watch?: (car: CarState, t: number) => void,
): CarState {
  const settings: Settings = { spec, assist: 'full', transmission: 'auto' };
  const spot = spawn(LEVEL, 0);
  let car: CarState = { ...spot, ...start };
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const t = i * DT;
    const next = stepCar(car, { ...NO_CONTROLS, ...controls(t) }, settings, DT).car;
    car = { ...next, x: spot.x, z: spot.z };
    watch?.(car, t + DT);
  }
  return car;
}

/** Already rolling at `speed`, in the gear a driver would be holding. */
function rolling(spec: CarSpec, speed: number): Partial<CarState> {
  let gear = 1;
  while (gear < spec.gears.length && wheelRpm(spec, speed, gear) > spec.redlineRpm * 0.75) gear++;
  return {
    vf: speed, heading: roadHeading(LEVEL),
    drivetrain: { ...initialDrivetrain, gear, rpm: wheelRpm(spec, speed, gear) },
  };
}

const slipAngle = (car: CarState): number => Math.abs(Math.atan2(car.vr, Math.abs(car.vf)));

describe.each(TARGETS.map((target) => [target.id, target] as const))('the %s', (id, target) => {
  const { spec } = carById(id);

  it('has the figures of the real car', () => {
    expect(spec.id).toBe(id);
    expect(spec.mass).toBe(target.kg);
    expect(spec.gears).toHaveLength(target.gears);
    expect(spec.redlineRpm).toBe(target.redline);
    expect(spec.frontDrive).toBe(0);
    expect(spec.halfLength * 2).toBeCloseTo(target.size[0], 2);
    expect(spec.halfWidth * 2).toBeCloseTo(target.size[1], 2);
    expect(spec.wheelbase).toBeCloseTo(target.wheelbase, 2);
    let torque = 0;
    let watts = 0;
    for (let rpm = spec.idleRpm; rpm <= spec.redlineRpm; rpm += 50) {
      torque = Math.max(torque, engineTorque(spec, rpm));
      watts = Math.max(watts, engineTorque(spec, rpm) * rpm * (Math.PI / 30));
    }
    expect(torque).toBeCloseTo(target.nm, 0);
    expect(Math.abs(watts / 1000 / target.kw - 1)).toBeLessThan(0.02);
  });

  it('has gears that climb in order and reach past the top speed', () => {
    for (let i = 1; i < spec.gears.length; i++) expect(spec.gears[i]).toBeLessThan(spec.gears[i - 1]!);
    expect(wheelRpm(spec, spec.topSpeed, spec.gears.length)).toBeLessThan(spec.redlineRpm - 180);
  });

  it('reaches 100 km/h in about the real time', () => {
    let time = Infinity;
    treadmill(spec, {}, 8, () => ({ throttle: 1 }), (car, t) => {
      if (speedOf(car) >= HUNDRED) time = Math.min(time, t);
    });
    expect(time).toBeGreaterThan(target.sprint * 0.8);
    expect(time).toBeLessThan(target.sprint * 1.2);
  });

  it('reaches its top speed within a minute flat out', () => {
    const end = treadmill(spec, {}, 60, () => ({ throttle: 1 }));
    expect(Math.abs((speedOf(end) * 3.6) / target.top - 1)).toBeLessThan(0.05);
  });

  it('does not spin on half steering at 100 km/h', () => {
    for (const throttle of [0, 0.5, 1]) {
      for (const side of [-1, 1]) {
        let worst = 0;
        const end = treadmill(spec, rolling(spec, HUNDRED), 5, () => ({ steer: 0.5 * side, throttle }), (car) => {
          worst = Math.max(worst, slipAngle(car));
        });
        expect(worst, `throttle ${throttle}`).toBeLessThan(0.2);
        expect(end.vf).toBeGreaterThan(8);
        // Still turning the way the key asks.
        expect(Math.sign(end.yawRate)).toBe(side);
      }
    }
  });

  it('can be flung about on the arrow keys and gathers itself up', () => {
    for (const speed of [14, HUNDRED, 55]) {
      let worst = 0;
      // Full lock one way then the other, throttle held down, then hands off.
      const end = treadmill(
        spec, rolling(spec, speed), 8,
        (t) => ({ steer: t < 1 ? 1 : t < 2 ? -1 : t < 3 ? 1 : 0, throttle: 1 }),
        (car) => { worst = Math.max(worst, slipAngle(car)); },
      );
      expect(worst, `from ${speed} m/s`).toBeLessThan(0.35);
      expect(slipAngle(end), `from ${speed} m/s`).toBeLessThan(0.03);
      expect(Math.abs(end.yawRate)).toBeLessThan(0.05);
    }
  });

  it('answers the keys quickly', () => {
    let rise = Infinity;
    const settled = treadmill(spec, rolling(spec, HUNDRED), 2, () => ({ steer: 0.5, throttle: 0.4 })).yawRate;
    treadmill(spec, rolling(spec, HUNDRED), 2, () => ({ steer: 0.5, throttle: 0.4 }), (car, t) => {
      if (car.yawRate >= settled * 0.8) rise = Math.min(rise, t);
    });
    expect(settled).toBeGreaterThan(0.12);
    expect(rise).toBeLessThan(0.5);
  });

  it('stops hard from 100 km/h', () => {
    let metres = 0;
    treadmill(spec, rolling(spec, HUNDRED), 4, () => ({ brake: 1 }), (car) => {
      if (car.vf > 0) metres += car.vf * DT;
    });
    expect(metres).toBeLessThan(36);
  });
});
