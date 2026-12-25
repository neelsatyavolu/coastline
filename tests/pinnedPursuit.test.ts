import { expect, it, vi } from 'vitest';
import { PATROL } from '../src/car/catalog/patrol';
import { spawn, type CarState } from '../src/car/physics';
import { HOLD, createPursuit } from '../src/patrol/pursuit';
import { PINNED } from '../src/patrol/pinned';
import { createTraffic } from '../src/traffic/sim/traffic';

/** When the driver crashes, s. */
const crashes = vi.hoisted((): number[] => []);
/** A driver who rocks a metre to and fro and stops only when told to. */
vi.mock('../src/patrol/highwayDriver', () => ({
  createHighwayDriver: () => {
    let t = 0;
    return {
      contained: false, branch: null, hit() {}, pace() {},
      step(car: CarState, _cop: CarState, _traffic: unknown, dt: number, stopped = false) {
        t += dt;
        const vf = stopped ? 0 : 1.8 * Math.sin(t * 3);
        return { car: { ...car, z: car.z - vf * dt, vf, vr: 0 }, telemetry: { impact: crashes.some((at) => Math.abs(t - at) < 0.02) ? 40 : 0, scrape: 0 } };
      },
    };
  },
}));

it('arrests a suspect who never quite stops but gets nowhere with the cruiser on them', () => {
  const suspect = spawn(400);
  const chase = createPursuit(createTraffic(() => false, 7, 'off'), suspect);
  const cop = { ...suspect, z: suspect.z + 6, vf: 0 };
  let seconds = 0;
  while (!chase.outcome && seconds < 60) {
    chase.step(cop, PATROL.spec, 1 / 60, false);
    seconds += 1 / 60;
  }
  expect(chase.outcome).toBe('caught');
  expect(seconds).toBeLessThan(PINNED + HOLD + 3);
  expect(chase.surrendered).toBe(true);
});

it('does not count a suspect whose car is wrecked as giving up', () => {
  crashes.push(0.5, 2, 3.5);
  const suspect = spawn(400);
  const chase = createPursuit(createTraffic(() => false, 7, 'off'), suspect);
  // Waiting just out of reach of the arrest.
  const cop = { ...suspect, z: suspect.z + 8, vf: 0 };
  for (let t = 0; t < PINNED + 8; t += 1 / 60) chase.step(cop, PATROL.spec, 1 / 60, false);
  expect(chase.wreckage).toBe(1);
  expect(chase.surrendered).toBe(false);
});
