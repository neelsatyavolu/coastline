/**
 * The three fastest cars against their published figures (Task 8). Each runs on
 * an endless flat straight: the car is put back at the same spot on the road
 * after every step, so the road's bends and hills do not count.
 */
import { describe, expect, it } from 'vitest';
import { CARS } from '../src/car/catalog';
import type { CarId, CarSpec } from '../src/car/catalog/types';
import { initialDrivetrain, wheelRpm } from '../src/car/drivetrain';
import { NO_CONTROLS, spawn, speedOf, stepCar, type CarState, type Controls, type Settings } from '../src/car/physics';
import { barrierLand, barrierSea } from '../src/world/lanes';
import { roadGrade, roadHeading, toRoadCoords } from '../src/world/road';

const DT = 1 / 120;
const KMH = 3.6;

/** Published 0-100 km/h in seconds and top speed in km/h. */
const TARGETS: ReadonlyArray<{ id: CarId; zeroTo100: number; top: number }> = [
  { id: 'nevera', zeroTo100: 1.9, top: 412 },
  { id: 'one1', zeroTo100: 2.8, top: 420 },
  { id: 'jesko', zeroTo100: 2.6, top: 450 },
];

const specOf = (id: CarId): CarSpec => {
  const entry = CARS.find((car) => car.spec.id === id);
  if (!entry) throw new Error(`${id} is not in the catalog`);
  return entry.spec;
};

/** The flattest place near the start, so the hill term stays out of the figures. */
const FLAT_S = [0, 150, 300, 450, 600, 750, 900, 1200, 1500]
  .reduce((best, s) => (Math.abs(roadGrade(s)) < Math.abs(roadGrade(best)) ? s : best));

/** Steps the car on the spot: it keeps its heading and speeds but never moves along the road. */
function onStraight(
  spec: CarSpec, start: CarState, seconds: number,
  controls: (car: CarState, t: number) => Partial<Controls>, watch?: (car: CarState, t: number) => boolean | void,
): CarState {
  const settings: Settings = { spec, assist: 'full', transmission: 'auto' };
  const anchor = spawn(FLAT_S);
  let car = start;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const t = (i + 1) * DT;
    car = { ...stepCar(car, { ...NO_CONTROLS, ...controls(car, t) }, settings, DT).car, x: anchor.x, z: anchor.z };
    if (watch?.(car, t)) break;
  }
  return car;
}

const timeTo100 = (spec: CarSpec): number => {
  let reached = Infinity;
  onStraight(spec, spawn(FLAT_S), 8, () => ({ throttle: 1 }), (car, t) => {
    if (speedOf(car) * KMH >= 100) reached = t;
    return reached < Infinity;
  });
  return reached;
};

describe.each(TARGETS)('the $id', ({ id, zeroTo100, top }) => {
  it(`reaches 100 km/h within 20% of ${zeroTo100} s with full help`, () => {
    const time = timeTo100(specOf(id));
    expect(Math.abs(time / zeroTo100 - 1), `${time.toFixed(2)} s`).toBeLessThan(0.2);
  });

  it(`is within 5% of ${top} km/h after 60 s flat out`, () => {
    const end = onStraight(specOf(id), spawn(FLAT_S), 60, () => ({ throttle: 1 }));
    const kmh = speedOf(end) * KMH;
    expect(Math.abs(kmh / top - 1), `${kmh.toFixed(1)} km/h`).toBeLessThan(0.05);
  });

  it('does not spin with half steering at 100 km/h, on or off the throttle', () => {
    const spec = specOf(id);
    let at100 = spawn(FLAT_S);
    at100 = onStraight(spec, at100, 8, () => ({ throttle: 1 }), (car) => speedOf(car) * KMH >= 100);
    for (const throttle of [0, 0.4, 1]) {
      let worst = 0;
      const end = onStraight(spec, at100, 4, () => ({ steer: 0.5, throttle }), (car) => {
        worst = Math.max(worst, Math.abs(Math.atan2(car.vr, car.vf)));
      });
      expect(worst, `throttle ${throttle}: slip ${worst.toFixed(3)} rad`).toBeLessThan(0.25);
      expect(end.vf, `throttle ${throttle}`).toBeGreaterThan(10);
    }
  });

  it('is held by both barriers at 130 m/s and 30 degrees', () => {
    const spec = specOf(id);
    const gear = spec.gears.length;
    expect(wheelRpm(spec, 130, gear)).toBeLessThan(spec.redlineRpm * 1.15);
    const settings: Settings = { spec, assist: 'full', transmission: 'auto' };
    for (const s of [200, 2400, 5150, 8000]) {
      for (const side of [1, -1]) {
        let car: CarState = {
          ...spawn(s), heading: roadHeading(s) + (side * Math.PI) / 6, vf: 130,
          drivetrain: { ...initialDrivetrain, gear },
        };
        /** How far past that side's barrier, wherever the road has it, the car's centre is. */
        const past = (at: CarState): number => {
          const { s: along, u } = toRoadCoords(at.x, at.z);
          return side * (u - (side > 0 ? barrierSea(along) : barrierLand(along)));
        };
        let furthest = -Infinity;
        for (let i = 0; i < 240; i++) {
          car = stepCar(car, { ...NO_CONTROLS, throttle: 1 }, settings, DT).car;
          furthest = Math.max(furthest, past(car));
        }
        expect(furthest, `s=${s} side ${side}`).toBeLessThan(0);
        // It really reached the rail.
        expect(furthest, `s=${s} side ${side}`).toBeGreaterThan(-2.6);
        expect(past(car), `s=${s} side ${side}`).toBeLessThan(0);
      }
    }
  });
});
