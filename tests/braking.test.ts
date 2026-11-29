import { describe, expect, it } from 'vitest';
import { CARS } from '../src/car/catalog';
import { NO_CONTROLS, spawn, speedOf, stepCar, type Assist, type CarState, type Controls } from '../src/car/physics';
import type { CarSpec } from '../src/car/catalog/types';

const DT = 1 / 120;
const home = spawn(100);

/**
 * Runs the car on the spot, so that no bend or barrier takes part, until it is nearly
 * stopped; reports the worst angle between nose and travel and the mean cornering.
 */
function turnIn(spec: CarSpec, assist: Assist, speed: number, input: Partial<Controls>): { slip: number; cornering: number } {
  let car: CarState = { ...home, vf: speed, drivetrain: { ...home.drivetrain, gear: 4 } };
  let slip = 0;
  let cornering = 0;
  let steps = 0;
  for (let t = 0; t < 2 && speedOf(car) > 6; t += DT) {
    const next = stepCar(car, { ...NO_CONTROLS, ...input }, { spec, assist, transmission: 'auto' }, DT).car;
    car = { ...next, x: home.x, z: home.z };
    slip = Math.max(slip, Math.abs(Math.atan2(car.vr, car.vf)));
    if (t > 0.4) {
      cornering += Math.abs(car.accelRight);
      steps++;
    }
  }
  return { slip, cornering: cornering / steps };
}

describe('braking into a bend with help on', () => {
  for (const { spec } of CARS) {
    for (const [assist, limit] of [['full', 0.2], ['sport', 0.3]] as const) {
      it(`${spec.name} on ${assist} does not slide, and still turns`, () => {
        for (const speed of [25, 35, 50, 70]) {
          for (const brake of [0.5, 1]) {
            for (const steer of [-1, 1]) {
              const run = turnIn(spec, assist, speed, { steer, brake });
              const where = `${speed} m/s, brake ${brake}, steer ${steer}`;
              expect(run.slip, where).toBeLessThan(limit);
              expect(run.cornering, where).toBeGreaterThan(7);
            }
          }
        }
      });
    }
  }

  it('still drifts on the handbrake with the brake held', () => {
    const spec = CARS[0]!.spec;
    expect(turnIn(spec, 'full', 28, { steer: 1, brake: 1, handbrake: true }).slip).toBeGreaterThan(0.3);
  });
});
