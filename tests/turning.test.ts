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
            // On the power a faster car gains more speed, which widens its line a little.
            const share = !throttle ? 0.93 : 0.84;
            expect(turned(spec, assist, speed, throttle), `${assist}, ${speed} m/s, throttle ${throttle}`)
              .toBeGreaterThan(share * turned(GT3.spec, assist, speed, throttle));
          }
        }
      }
    });
  }
});

describe('torque vectoring', () => {
  it('turns the Nevera tighter on the power, with or without the aids', async () => {
    const { NEVERA } = await import('../src/car/catalog/nevera');
    const without = { ...NEVERA.spec, torqueVectoring: 0 };
    for (const assist of ['full', 'sport', 'off'] as const) {
      expect(turned(NEVERA.spec, assist, 20, 1)).toBeGreaterThan(1.1 * turned(without, assist, 20, 1));
    }
  });
});
