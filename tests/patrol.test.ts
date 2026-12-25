import { describe, expect, it, vi } from 'vitest';
import { carById, CARS } from '../src/car/catalog';
import { PATROL } from '../src/car/catalog/patrol';
import { SUPRA } from '../src/car/catalog/supra';
import { NO_CONTROLS, spawn, speedOf, stepCar } from '../src/car/physics';
import { createSimulation, STEP } from '../src/game/simulation';
import { createPursuit, PATROL_START, rolling, suspectFor } from '../src/patrol/pursuit';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { clearanceAt, TOWN_GROUND } from '../src/patrol/town/ground';
import { createTownTraffic } from '../src/patrol/town/traffic';

// These exercise the town; without a page the patrol world would be the highway.
vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

const { spec } = PATROL;
const settings = { spec, ground: TOWN_GROUND, assist: 'full', transmission: 'auto' } as const;
const empty = () => createTownTraffic(7, 'off');
/** The face of the sound wall beside the northbound highway lanes, 130 m up the road. */
const RAIL = (() => {
  let x = 6;
  while (clearanceAt(x, -130) > 0.02) x += clearanceAt(x, -130);
  return x;
})();

describe('highway patrol', () => {
  it('starts in gear on a wide stretch without replacing any garage car', () => {
    expect(CARS).not.toContain(PATROL);
    expect(carById('patrol')).toBe(PATROL);
    expect(RAIL).toBeGreaterThan(3 * 3.5);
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
    // The suspect resists: a firm 6 m/s nudge turns it, without the full spin of an unbraced car.
    expect(strike(6)).toBeGreaterThan(0.6);
    expect(strike(6)).toBeLessThan(1);
  });

  it('recovers from a real spin when the cruiser parks nearby without pinning it', () => {
    const chase = createPursuit(empty(), rolling(SUPRA.spec, 30, 30));
    // A committed PIT: the cruiser keeps driving its nose into the rear quarter.
    for (let i = 0; i < 10; i++) chase.step({ ...rolling(spec, 26.3, 30), x: chase.suspect.x - 1.9, z: chase.suspect.z + 2.6, vr: 10 }, spec, STEP);
    const parked = spawn(62, 5);
    for (let i = 0; i < 120; i++) chase.step(parked, spec, STEP);
    expect(Math.abs(chase.suspect.heading)).toBeGreaterThan(2);
    let close = false;
    let late = 0;
    for (let i = 0; i < 120 * 18; i++) {
      chase.step(parked, spec, STEP);
      const car = chase.suspect;
      if (speedOf(car) < 1.5 && Math.hypot(car.x - parked.x, car.z - parked.z) < 7) close = true;
      if (i > 120 * 12) late = Math.max(late, car.vf);
    }
    expect(close).toBe(true);
    expect(chase.disabled).toBe(false);
    expect(chase.outcome).toBeNull();
    // Under way again, slowing only for the junctions on its route.
    expect(late).toBeGreaterThan(20);
    expect(-chase.suspect.z).toBeGreaterThan(100);
  });

  it('backs out and drives around a cruiser blocking only the front bumper', () => {
    const chase = createPursuit(empty(), spawn(30));
    const parked = spawn(35);
    for (let i = 0; i < 120; i++) chase.step(parked, spec, STEP);
    expect(chase.suspect.drivetrain.gear).toBe(-1);
    expect(chase.suspect.vf).toBeLessThan(-1);
    for (let i = 0; i < 120 * 6; i++) chase.step(parked, spec, STEP);
    expect(chase.suspect.z).toBeLessThan(parked.z);
    expect(chase.suspect.drivetrain.gear).toBeGreaterThan(0);
    expect(chase.outcome).toBeNull();
  });

  it('requires four uninterrupted seconds pinned between the cruiser and a rail', () => {
    const base = { ...spawn(0), z: -130, x: RAIL - 2.7 };
    const chase = createPursuit(empty(), { ...base, heading: Math.PI / 2,
      drivetrain: { ...base.drivetrain, gear: -1 } });
    const cop = { ...spawn(0), z: -130, x: base.x - 3.8 };
    for (let i = 0; i < 180; i++) chase.step(cop, spec, STEP);
    expect(chase.contained).toBe(true);
    expect(speedOf(chase.suspect)).toBeLessThan(0.05);
    expect(chase.held).toBeCloseTo(1.5);
    chase.step({ ...cop, x: cop.x - 3 }, spec, STEP);
    expect(chase.held).toBe(0);
    for (let i = 0; i < 479; i++) chase.step(cop, spec, STEP);
    expect(chase.outcome).toBeNull();
    chase.step(cop, spec, STEP);
    expect(chase.outcome).toBe('caught');
    expect(chase.wreckage).toBe(0);
  });

  it('cannot wear out the suspect by leaning against a door', () => {
    const chase = createPursuit(empty(), rolling(SUPRA.spec, 30, 16));
    let cop = { ...rolling(spec, 30, 16), x: -0.1, vr: 1 };
    let contacts = 0;
    for (let i = 0; i < 120; i++) {
      cop = stepCar(cop, { ...NO_CONTROLS, steer: 0.4, throttle: 1 }, settings, STEP).car;
      const hit = chase.step(cop, spec, STEP);
      if (hit) {
        contacts++;
        cop = hit.car;
      }
    }
    expect(contacts).toBeGreaterThan(5);
    expect(chase.wreckage).toBe(0);
  });

  it('counts the strongest blow in one collision, then allows separate wrecks to disable the car', () => {
    const chase = createPursuit(empty(), spawn(30));
    const strike = (closing: number) => {
      const { x, z, heading, vf } = chase.suspect;
      const cop = { ...spawn(0), x: x - 4.1 * Math.sin(heading), z: z + 4.1 * Math.cos(heading), heading, vf: vf + closing };
      return chase.step(cop, spec, STEP);
    };
    strike(26);
    const first = chase.wreckage;
    expect(first).toBeGreaterThan(0);
    strike(23);
    expect(chase.wreckage).toBe(first);
    expect(chase.disabled).toBe(false);
    for (let i = 0; i < 120; i++) chase.step(spawn(0), spec, STEP);
    strike(26);
    expect(chase.disabled).toBe(true);
    expect(chase.damage.rear).toBeGreaterThan(0);
    for (let i = 0; i < 120 * 10; i++) chase.step(spawn(0), spec, STEP);
    expect(speedOf(chase.suspect)).toBeLessThan(1);
    expect(chase.outcome).toBeNull();
    const near = { ...spawn(0), x: chase.suspect.x, z: chase.suspect.z + 6 };
    for (let i = 0; i < 480; i++) chase.step(near, spec, STEP);
    expect(chase.outcome).toBe('caught');
  });

  it('allows recovery before losing the suspect, then ends after fifteen seconds out of range', () => {
    const chase = createPursuit(empty(), rolling(SUPRA.spec, 130, 32));
    const far = { ...spawn(0), x: 1200 };
    for (let i = 0; i < 480; i++) chase.step(far, spec, STEP);
    chase.step({ ...chase.suspect, x: chase.suspect.x + 10 }, spec, STEP);
    expect(chase.lost).toBe(0);
    for (let i = 0; i < 1799; i++) chase.step(far, spec, STEP);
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

describe('opening suspect', () => {
  it('outruns the cruiser chasing it on top speed', () => {
    for (const cruiser of ['patrol', 'hellcat']) {
      expect(suspectFor(cruiser).entry.spec.topSpeed).toBeGreaterThan(carById(cruiser).spec.topSpeed);
    }
    expect(suspectFor('patrol').entry).toBe(SUPRA);
  });
});
