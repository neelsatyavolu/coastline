import { describe, expect, it } from 'vitest';
import { CARS } from '../src/car/catalog';
import { GT3 } from '../src/car/catalog/gt3';
import type { CarSpec } from '../src/car/catalog/types';
import { NO_CONTROLS, spawn, stepCar, type Assist, type CarState } from '../src/car/physics';

const DT = 1 / 120;
const home = spawn(100);

/** How far, in radians, full steering bends the car's path in a second and a half, run on the spot. */
function turned(spec: CarSpec, assist: Assist, speed: number, throttle: number): number {
  let car: CarState = { ...home, vf: speed, drivetrain: { ...home.drivetrain, gear: speed < 40 ? 3 : 5 } };
  let angle = 0;
  for (let t = 0; t < 1.5; t += DT) {
    const next = stepCar(car, { ...NO_CONTROLS, steer: 1, throttle }, { spec, assist, transmission: 'auto' }, DT).car;
    angle += (next.accelRight / Math.hypot(next.vf, next.vr)) * DT;
    car = { ...next, x: home.x, z: home.z };
  }
  return angle;
}

describe('every car turns as well as the GT3', () => {
  for (const { spec } of CARS) {
    it(spec.name, () => {
      for (const assist of ['full', 'sport'] as const) {
        for (const speed of [20, 31, 50, 65]) {
          for (const throttle of [0, 0.5, 1]) {
            // On the power a faster car gains more speed, which widens its line a little,
            // and the 2,000 hp electric car a good deal more than that.
            const share = !throttle ? 0.93 : spec.id === 'nevera' ? 0.72 : 0.84;
            expect(turned(spec, assist, speed, throttle), `${assist}, ${speed} m/s, throttle ${throttle}`)
              .toBeGreaterThan(share * turned(GT3.spec, assist, speed, throttle));
          }
        }
      }
    });
  }
});
