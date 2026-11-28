import { describe, expect, it } from 'vitest';
import { spawn, stepCar, speedOf, type CarState } from '../src/car/physics';
import { autopilot } from '../src/car/autopilot';
import { parsePreferences } from '../src/core/settings';
import { createSimulation, STEP } from '../src/game/simulation';
import { collide, overlap, playerBox, vehicleBox } from '../src/traffic/sim/collision';
import { drive, idm, leaderOf, separate } from '../src/traffic/sim/driver';
import { ALWAYS_HIDDEN, CLEAR_AHEAD, CLEAR_BEHIND, createRandom, createVehicle, populate, replenish, targetCount } from '../src/traffic/sim/spawn';
import { halfLength, headingOf, type Player, type Vehicle } from '../src/traffic/sim/state';
import { createTraffic, playerOn } from '../src/traffic/sim/traffic';
import { VEHICLES } from '../src/traffic/specs';
import { halfWidth as roadHalfWidth } from '../src/world/lanes';
import { toRoadCoords } from '../src/world/road';
import { GT3 } from '../src/car/catalog/gt3';

const random = createRandom(3);
const car = (id: number, s: number, patch: Partial<Vehicle> = {}): Vehicle => {
  const base = createVehicle(id, patch.dir ?? 1, s, random, [], patch.kind ?? 0);
  return { ...base, bias: 0, u: 1.9 * (patch.dir ?? 1), ...patch };
};
const run = (cars: Vehicle[], seconds: number, player: Player | null = null): Vehicle[] => {
  let list = cars;
  for (let t = 0; t < seconds / STEP; t++) {
    const before = list;
    list = separate(before.map((c) => drive(c, before, player, STEP)));
  }
  return list;
};
const overlapping = (cars: readonly Vehicle[]): boolean => cars.some((a) => cars.some((b) =>
  a.id < b.id && Math.abs(a.u - b.u) < 1.5 && Math.abs(a.s - b.s) < halfLength(a) + halfLength(b)));

describe('car following', () => {
  it('accelerates on an open road and brakes hard when something is close', () => {
    expect(idm(10, 25, Infinity, 0, 2)).toBeGreaterThan(1.5);
    expect(idm(25, 25, Infinity, 0, 2)).toBeCloseTo(0, 5);
    expect(idm(25, 25, 8, 0, 2)).toBeLessThan(-6);
  });

  it('settles behind a slower vehicle without ever touching it', () => {
    let cars = [car(1, 100, { v: 26, cruise: 28 }), car(2, 160, { v: 15, cruise: 15 })];
    for (let i = 0; i < 40; i++) {
      cars = run(cars, 1);
      expect(overlapping(cars)).toBe(false);
    }
    expect(cars[0]!.v).toBeLessThan(17);
    expect(cars[1]!.s - cars[0]!.s).toBeGreaterThan(8);
  });

  it('stops for a player standing in the lane', () => {
    const player = { s: 200, u: 1.9, vs: 0, halfLength: 2.32, halfWidth: 1.02 };
    const [after] = run([car(1, 80, { v: 24, cruise: 24 })], 15, player);
    expect(after!.v).toBeLessThan(0.6);
    expect(player.s - after!.s).toBeGreaterThan(4.5);
  });

  it('brakes and moves over for someone coming the wrong way', () => {
    const player = { s: 150, u: -1.9, vs: 30, halfLength: 2.32, halfWidth: 1.02 };
    const [after] = run([car(1, 240, { dir: -1, v: 24, cruise: 24 })], 1.5, player);
    expect(after!.v).toBeLessThan(18);
    expect(after!.u).toBeLessThan(-2.5);
  });

  it('sees only vehicles in its own strip of road', () => {
    const me = car(1, 100);
    expect(leaderOf(me, [me, car(2, 130, { dir: -1 })], null)).toBeNull();
    expect(leaderOf(me, [me, car(2, 130)], null)?.gap).toBeGreaterThan(20);
  });

  it('faces the way it travels', () => {
    expect(Math.abs(headingOf(car(1, 0)))).toBeLessThan(0.01);
    expect(Math.abs(headingOf(car(1, 0, { dir: -1 })))).toBeGreaterThan(3.1);
  });
});

describe('spawning', () => {
  const player = { s: 3000, u: 1.9, vs: 25, halfLength: 2.32, halfWidth: 1.02 };

  it('fills both lanes without crowding the player or each other', () => {
    for (const level of ['light', 'busy'] as const) {
      const cars = populate(level, player, createRandom(11), 1);
      expect(cars.filter((c) => c.dir > 0).length).toBeGreaterThanOrEqual(2);
      expect(cars.filter((c) => c.dir < 0).length).toBeGreaterThanOrEqual(2);
      for (const c of cars) {
        const offset = c.s - player.s;
        expect(offset > CLEAR_AHEAD || offset < -CLEAR_BEHIND).toBe(true);
        expect(Math.sign(c.u)).toBe(c.dir);
      }
      expect(overlapping(cars)).toBe(false);
    }
    expect(populate('off', player, createRandom(11), 1)).toHaveLength(0);
    expect(targetCount('busy', -1)).toBeGreaterThan(targetCount('light', -1));
  });

  it('never makes a vehicle appear in view', () => {
    const rng = createRandom(5);
    for (let i = 0; i < 300; i++) {
      const fresh = replenish([], 'light', i % 2 ? 1 : -1, player, rng, i, () => false);
      if (fresh) expect(Math.abs(fresh.s - player.s)).toBeGreaterThanOrEqual(ALWAYS_HIDDEN);
    }
  });
});

describe('collisions', () => {
  const moving = (s: number, vf: number): CarState => ({ ...spawn(s), vf });

  it('ignores vehicles that are apart', () => {
    expect(collide(GT3.spec, spawn(0), car(1, 20, { v: 0 }))).toBeNull();
    expect(overlap(playerBox(GT3.spec, spawn(0)), vehicleBox(car(1, 4)))).not.toBeNull();
  });

  it('shares momentum in a rear-end hit and pushes the two apart', () => {
    const hit = collide(GT3.spec, moving(0, 30), car(1, 4.6, { v: 10 }))!;
    expect(hit.closing).toBeCloseTo(20, 0);
    expect(hit.player.vf).toBeLessThan(24);
    expect(hit.vehicle.v).toBeGreaterThan(18);
    expect(hit.vehicle.stun).toBeGreaterThan(2);
    const before = 1380 * 30 + VEHICLES[0]!.mass * 10;
    const after = 1380 * hit.player.vf + VEHICLES[0]!.mass * hit.vehicle.v;
    expect(after / before).toBeCloseTo(1, 1);
    expect(overlap(playerBox(GT3.spec, hit.player), vehicleBox(hit.vehicle))?.depth ?? 0).toBeLessThan(0.05);
  });

  it('throws a motorcycle further than a van', () => {
    const bike = collide(GT3.spec, moving(0, 30), car(1, 3.2, { kind: 6, v: 10 }))!;
    const van = collide(GT3.spec, moving(0, 30), car(1, 4.8, { kind: 4, v: 10 }))!;
    expect(bike.vehicle.v).toBeGreaterThan(van.vehicle.v);
  });

  it('never lets a head-on hit pass through or stick', () => {
    const traffic = createTraffic(() => true);
    traffic.place([car(1, 40, { dir: -1, u: 1.9, v: 30, cruise: 30 })]);
    let player = moving(0, 60);
    let hits = 0;
    for (let i = 0; i < 360; i++) {
      player = stepCar(player, { steer: 0, throttle: 0, brake: 0, handbrake: false, shiftUp: false, shiftDown: false },
        { spec: GT3.spec, assist: 'full', transmission: 'auto' }, STEP).car;
      const hit = traffic.step(player, STEP, GT3.spec);
      if (hit) {
        player = hit.car;
        hits++;
      }
      const other = traffic.vehicles[0]!;
      expect(Number.isFinite(player.x + player.vf + other.s + other.u)).toBe(true);
      // The player must stay on its own side of the other car along the road.
      if (Math.abs(other.u - toRoadCoords(player.x, player.z).u) < 1) expect(other.s).toBeGreaterThan(-player.z);
    }
    expect(hits).toBeGreaterThan(0);
    expect(hits).toBeLessThan(120);
  });
});

describe('self-driving in traffic', () => {
  it('has no limit on an empty road and stops for a parked car', () => {
    const traffic = createTraffic(() => true);
    expect(traffic.limit(spawn(0))).toBeNull();
    traffic.place([car(1, 60, { v: 0 })]);
    expect(traffic.limit({ ...spawn(0), vf: 25 })!).toBeLessThan(22);
    traffic.place([car(1, 9, { v: 0 })]);
    expect(traffic.limit(spawn(0))!).toBeLessThan(1);
  });

  it('drives five minutes in busy traffic without a collision or an overlap', () => {
    const traffic = createTraffic(() => true, 99, 'busy');
    let hits = 0;
    const feature = {
      autopilotLimit: (c: CarState) => traffic.limit(c),
      collide: (c: CarState, dt: number) => {
        const hit = traffic.step(c, dt, GT3.spec);
        if (hit) hits++;
        return hit;
      },
    };
    const simulation = createSimulation(60, [feature]);
    const controls = autopilot(GT3.spec, spawn(60));
    let seen = 0;
    let samples = 0;
    for (let frame = 0; frame < 300 * 60; frame++) {
      simulation.advance(1 / 60, controls, { spec: GT3.spec, assist: 'full', transmission: 'auto' }, true);
      if (frame % 60) continue;
      const here = playerOn(simulation.view);
      expect(overlapping(traffic.vehicles)).toBe(false);
      for (const c of traffic.vehicles) expect(Math.abs(c.u)).toBeLessThan(roadHalfWidth(c.s));
      seen += traffic.vehicles.filter((c) => c.s - here.s > 0 && c.s - here.s < 350).length;
      samples++;
    }
    expect(hits).toBe(0);
    expect(speedOf(simulation.view)).toBeGreaterThan(5);
    // Regularly something to see, never a jam.
    expect(seen / samples).toBeGreaterThan(2);
    expect(seen / samples).toBeLessThan(12);
  }, 60_000);

  it('is waved past by a slow vehicle instead of following it for ever', () => {
    const traffic = createTraffic(() => true);
    traffic.place([car(1, 120, { kind: 5, v: 18, cruise: 18 })]);
    const feature = {
      autopilotLimit: (c: CarState) => traffic.limit(c),
      collide: (c: CarState, dt: number) => {
        const hit = traffic.step(c, dt, GT3.spec);
        expect(hit).toBeNull();
        return hit;
      },
    };
    const simulation = createSimulation(60, [feature]);
    const controls = autopilot(GT3.spec, spawn(60));
    for (let frame = 0; frame < 60 * 60; frame++) {
      simulation.advance(1 / 60, controls, { spec: GT3.spec, assist: 'full', transmission: 'auto' }, true);
    }
    const slow = traffic.vehicles[0]!;
    expect(playerOn(simulation.view).s).toBeGreaterThan(slow.s + 50);
    // And it has moved back into its lane.
    expect(slow.u).toBeCloseTo(1.9, 0);
  });

  it('clears the road around a car that is put back on it', () => {
    const traffic = createTraffic(() => true);
    traffic.step(spawn(500), STEP, GT3.spec);
    traffic.clearAround(spawn(500));
    expect(traffic.vehicles.every((c) => Math.abs(c.s - 500) > 40)).toBe(true);
  });

  it('empties the road when switched off', () => {
    const traffic = createTraffic(() => true);
    traffic.step(spawn(500), STEP, GT3.spec);
    expect(traffic.vehicles.length).toBeGreaterThan(3);
    traffic.level = 'off';
    expect(traffic.vehicles).toHaveLength(0);
    traffic.level = 'busy';
    traffic.step(spawn(500), STEP, GT3.spec);
    expect(traffic.vehicles.length).toBeGreaterThan(8);
  });
});

describe('traffic setting', () => {
  it('defaults to light and rejects nonsense', () => {
    expect(parsePreferences({}).traffic).toBe('light');
    expect(parsePreferences({ traffic: 'jam' }).traffic).toBe('light');
    expect(parsePreferences({ traffic: 'busy' }).traffic).toBe('busy');
  });
});
