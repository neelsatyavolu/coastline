import { describe, expect, it } from 'vitest';
import { carById, CARS } from '../src/car/catalog';
import { PATROL } from '../src/car/catalog/patrol';
import { SUPRA } from '../src/car/catalog/supra';
import { NO_CONTROLS, spawn, speedOf, stepCar } from '../src/car/physics';
import { createSimulation, STEP } from '../src/game/simulation';
import { createPursuit, PATROL_START, rolling } from '../src/patrol/pursuit';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { createTraffic } from '../src/traffic/sim/traffic';
import { openLanes } from '../src/world/lanes';

const { spec } = PATROL;
const settings = { spec, assist: 'full', transmission: 'auto' } as const;
const empty = () => createTraffic(() => true, 7, 'off');

describe('highway patrol', () => {
  it('starts in gear on a wide stretch without replacing any garage car', () => {
    expect(CARS).not.toContain(PATROL);
    expect(carById('patrol')).toBe(PATROL);
    expect(openLanes(PATROL_START)).toBe(3);
    const sim = createSimulation();
    sim.reset(rolling(spec, PATROL_START, 25));
    expect(sim.view.drivetrain.gear).toBeGreaterThan(1);
    expect(sim.view.drivetrain.rpm).toBeLessThan(spec.redlineRpm);
    sim.advance(2 * STEP, NO_CONTROLS, settings, false);
    expect(sim.view.z).toBeLessThan(-PATROL_START);
  });

  it('drives around a cruiser blocking its lane when another lane is clear', () => {
    const chase = createPursuit(empty(), rolling(SUPRA.spec, PATROL_START, 26));
    const blocking = spawn(PATROL_START + 75);
    for (let i = 0; i < 480; i++) {
      if (chase.step(blocking, spec, STEP)) throw new Error('Hit the parked cruiser');
    }
    expect(chase.suspect.z).toBeLessThan(blocking.z);
    expect(chase.outcome).toBeNull();
  });

  it('exchanges momentum and turns both cars according to contact speed, with no automatic spin', () => {
    function strike(vr: number) {
      const chase = createPursuit(empty(), rolling(SUPRA.spec, 30, 30));
      const cop = { ...rolling(spec, 26.3, 30), x: 0, vr };
      const hit = chase.step(cop, spec, STEP)!;
      expect(hit.car.vr).toBeLessThan(vr);
      expect(chase.suspect.vr).toBeGreaterThan(0);
      expect(chase.outcome).toBeNull();
      return Math.abs(chase.suspect.yawRate);
    }
    expect(strike(1)).toBeLessThan(0.5);
    expect(strike(6)).toBeGreaterThan(1);
  });

  it('can spin out through tyre physics after heavy contact and come to rest', () => {
    const chase = createPursuit(empty(), rolling(SUPRA.spec, 30, 30));
    chase.step({ ...rolling(spec, 26.3, 30), x: 0, vr: 10 }, spec, STEP);
    for (let i = 0; i < 480; i++) chase.step(spawn(0), spec, STEP);
    expect(Math.abs(chase.suspect.heading)).toBeGreaterThan(1);
    expect(speedOf(chase.suspect)).toBeLessThan(2);
    expect(chase.outcome).toBeNull();
  });

  it('only ends a stop after holding close for two uninterrupted seconds', () => {
    const chase = createPursuit(empty(), spawn(30));
    let car = rolling(spec, 25.3, 14);
    for (let i = 0; i < 180; i++) {
      car = chase.step(car, spec, STEP)?.car ?? car;
      car = stepCar(car, { ...NO_CONTROLS, brake: 0.45 }, settings, STEP).car;
    }
    expect(chase.held).toBeGreaterThan(0);
    expect(chase.outcome).toBeNull();
    chase.step(spawn(0), spec, STEP);
    expect(chase.held).toBe(0);
    for (let i = 0; i < 239; i++) chase.step(car, spec, STEP);
    expect(chase.outcome).toBeNull();
    chase.step(car, spec, STEP);
    expect(chase.outcome).toBe('caught');
    expect(chase.damage.rear).toBeGreaterThan(0);
  });

  it('allows recovery before losing the suspect, then ends after five seconds out of range', () => {
    const chase = createPursuit(empty(), spawn(600));
    const far = spawn(20);
    for (let i = 0; i < 480; i++) chase.step(far, spec, STEP);
    chase.step(spawn(550), spec, STEP);
    expect(chase.lost).toBe(0);
    for (let i = 0; i < 599; i++) chase.step(far, spec, STEP);
    expect(chase.outcome).toBeNull();
    chase.step(far, spec, STEP);
    expect(chase.outcome).toBe('escaped');
  });

  it('pushes civilian vehicles with either car without scripted PITs', () => {
    for (const own of [spec, SUPRA.spec]) {
      const traffic = empty();
      const other = { ...createVehicle(1, 1, 30, createRandom(1), [], 0), v: 25, u: 1.9 };
      traffic.place([other], true);
      const car = { ...rolling(own, 26.3, 25), x: 0.1, vr: 1 };
      const hit = own === spec ? traffic.step(car, STEP, spec) : traffic.contact(car, own);
      expect(hit?.pitted).toBeUndefined();
      expect(hit?.contacts).toHaveLength(1);
      expect(traffic.vehicles[0]!.vu).toBeGreaterThan(0);
      expect(Math.abs(traffic.vehicles[0]!.yawRate)).toBeLessThan(1);
    }
  });
});
