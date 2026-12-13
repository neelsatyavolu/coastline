import { describe, expect, it } from 'vitest';
import { SUPRA } from '../src/car/catalog/supra';
import { spawn, speedOf } from '../src/car/physics';
import { createDriver } from '../src/patrol/driver';
import { createTraffic, playerOn } from '../src/traffic/sim/traffic';
import { roadHeading } from '../src/world/road';

const dt = 1 / 120;
const rolling = (s: number) => ({ ...spawn(s), vf: 27 });

describe('fleeing driver', () => {
  it('passes slower cars and keeps a catchable pace in busy traffic', () => {
    const traffic = createTraffic(() => true, 7, 'busy');
    const driver = createDriver();
    let car = rolling(4000);
    const ahead = new Set<number>();
    let passed = false;
    let peak = 0;
    for (let i = 0; i < 60 * 120; i++) {
      const { s } = playerOn(car);
      car = driver.step(car, spawn(s - 30), traffic.vehicles, dt).car;
      const hit = traffic.step(car, dt, SUPRA.spec);
      if (hit) throw new Error(`Hit vehicle ${hit.id} at ${s}`);
      peak = Math.max(peak, speedOf(car));
      for (const v of traffic.vehicles) {
        if (v.dir < 0) continue;
        if (v.s > s + 10) ahead.add(v.id);
        if (v.s < s - 10 && ahead.has(v.id)) passed = true;
      }
    }
    expect(passed).toBe(true);
    expect(peak).toBeGreaterThan(40);
    expect(peak).toBeLessThan(55);
  }, 20_000);

  it('turns away from a cruiser alongside and pushes harder with it close', () => {
    const driver = createDriver();
    const car = { ...rolling(200), vf: 43 };
    const close = driver.step(car, spawn(197, -0.5), [], dt).car;
    const far = driver.step(car, spawn(50), [], dt).car;
    expect(close.steerAngle).toBeGreaterThan(far.steerAngle);
    expect(close.throttle).toBeGreaterThan(far.throttle);
  });

  it('brakes after a hard hit, then sets off again if left alone', () => {
    const driver = createDriver();
    let car = rolling(200);
    const cop = spawn(100);
    driver.hit(17);
    for (let i = 0; i < 120 * 10; i++) {
      car = driver.step(car, cop, [], dt).car;
      if (i === 120 * 4) {
        expect(-car.z).toBeGreaterThan(215);
        expect(speedOf(car)).toBeLessThan(0.1);
      }
    }
    expect(speedOf(car)).toBeGreaterThan(20);
  });

  it('can turn around after spinning without a reset', () => {
    const driver = createDriver();
    let car = { ...rolling(200), heading: roadHeading(200) + Math.PI };
    const cop = spawn(100);
    for (let i = 0; i < 120 * 18; i++) car = driver.step(car, cop, [], dt).car;
    expect(playerOn(car).vs).toBeGreaterThan(20);
    expect(-car.z).toBeGreaterThan(210);
  });
});
