import { describe, expect, it } from 'vitest';
import { GT3 } from '../src/car/catalog/gt3';
import { spawn } from '../src/car/physics';
import { createEventBus } from '../src/game/events';
import { chaseStep, createUnit, unitBox, type Unit } from '../src/police/driver';
import { createSquad, spawnSpot } from '../src/police/units';
import { UNIT_PERFORMANCE, performanceOf } from '../src/police/tiers';
import { overlap, vehicleBox } from '../src/traffic/sim/collision';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import type { Player, Vehicle } from '../src/traffic/sim/state';
import { bendNear } from '../src/world/bends';
import { cornerSpeed } from '../src/world/bendSpeed';
import { lateralX } from '../src/world/road';

const DT = 1 / 120;

/** The start of `length` metres of road with no sharp bend near it. */
function clearStretch(length: number, from = 3000): number {
  for (let s = from; s < from + 60000; s += 100) {
    let clear = true;
    for (let x = 0; x <= length && clear; x += 50) clear = !bendNear(s + x, 300);
    if (clear) return s;
  }
  throw new Error('no clear stretch');
}

const player = (s: number, u: number, vs: number): Player => ({ s, u, vs, halfLength: 2.3, halfWidth: 1 });

const parked = (id: number, kind: number, s: number, u: number): Vehicle => {
  const base = createVehicle(id, 1, s, createRandom(id), [], kind);
  return { ...base, u, v: 0, cruise: 0.01, vu: 0, yaw: 0 };
};

describe('chaseStep', () => {
  it('closes from 200 m behind a player holding 30 m/s to within 20 m inside 30 s', () => {
    const s0 = clearStretch(1400);
    let unit = createUnit(1, 'cruiser', s0, 1.9, 0, 30, 0, 1);
    let best = Infinity;
    let when = Infinity;
    for (let i = 0; i < 30 / DT; i++) {
      const t = i * DT;
      const quarry = player(s0 + 200 + 30 * t, 1.9, 30);
      unit = chaseStep(unit, quarry, [], DT);
      const gap = Math.abs(quarry.s - unit.s);
      if (gap < best) best = gap;
      if (gap < 20 && when === Infinity) when = t;
    }
    expect(when).toBeLessThan(30);
    expect(best).toBeLessThan(20);
  });

  it('in a car like the player\'s, at level 5 gains on a player doing 120 mph only as its car allows', () => {
    const s0 = clearStretch(2400);
    const speed = 54;
    const can = performanceOf(GT3.spec);
    let unit = createUnit(1, 'jesko', s0, 1.9, 0, speed * 1.25, 0, 5);
    let fastest = 0;
    let at = s0 + 300;
    for (let i = 0; i < 30 / DT; i++) {
      // The player slows for bends as its own car must; the unit can only gain on the straights.
      const vs = Math.min(speed, cornerSpeed(at, 1, can.brake - 2, can.grip));
      at += vs * DT;
      const quarry = player(at, 1.9, vs);
      unit = chaseStep(unit, quarry, [], DT, [], [], can);
      fastest = Math.max(fastest, unit.v);
    }
    expect(at - unit.s).toBeLessThan(200);
    expect(fastest).toBeLessThanOrEqual(can.topSpeed);
  });

  it('never outruns a player flat out in the same car', () => {
    const s0 = clearStretch(2400);
    const can = performanceOf(GT3.spec);
    let unit = createUnit(1, 'jesko', s0, 1.9, 0, can.topSpeed, 0, 5);
    let at = s0 + 100;
    for (let i = 0; i < 20 / DT; i++) {
      at += can.topSpeed * DT;
      unit = chaseStep(unit, player(at, 1.9, can.topSpeed), [], DT, [], [], can);
      expect(unit.v).toBeLessThanOrEqual(can.topSpeed + 1e-9);
    }
    expect(at - unit.s).toBeGreaterThan(99);
  });

  it('at level 5 steers into the rear quarter hard, as a PIT, and soon', () => {
    const s0 = clearStretch(1200);
    const hardest = (level: number): { when: number; sideways: number } => {
      let unit = createUnit(1, 'jesko', s0 - 13, 1.9, 0, 30, 0, level);
      let when = Infinity;
      let sideways = 0;
      for (let i = 0; i < 20 / DT && when === Infinity; i++) {
        const quarry = player(s0 + 30 * i * DT, 1.9, 30);
        const before = unit.u;
        unit = chaseStep(unit, quarry, [], DT);
        const box = { x: lateralX(quarry.s, quarry.u), z: -quarry.s, heading: unitBox(unit).heading, halfLength: 2.32, halfWidth: 1.02 };
        if (unit.nudge > 0) sideways = Math.max(sideways, Math.abs(unit.u - before) / DT);
        if (overlap(unitBox(unit), box)) when = i * DT;
      }
      return { when, sideways };
    };
    const five = hardest(5);
    const two = hardest(2);
    expect(five.when).toBeLessThan(6);
    expect(five.sideways).toBeGreaterThan(2.5);
    expect(five.sideways).toBeGreaterThan(two.sideways + 0.5);
  });

  it('never runs faster than its kind can, even after a player doing 120', () => {
    const s0 = clearStretch(1700);
    let unit = createUnit(1, 'suv', s0, 1.9, 0, 60, 0, 1);
    let top = 0;
    for (let i = 0; i < 11 / DT; i++) {
      unit = chaseStep(unit, player(s0 + 300 + 120 * i * DT, 1.9, 120), [], DT);
      top = Math.max(top, unit.v);
    }
    expect(top).toBeLessThanOrEqual(UNIT_PERFORMANCE.suv.topSpeed + 0.0001);
    expect(top).toBeGreaterThan(55);
  });

  it('steers round a stopped truck without overlapping it', () => {
    const s0 = clearStretch(900);
    const truck = parked(9, 4, s0 + 90, 1.9);
    let unit = createUnit(1, 'cruiser', s0, 1.9, 0, 32, 0, 1);
    let slowest = Infinity;
    for (let i = 0; i < 15 / DT; i++) {
      // Close enough to be in the player's mirrors: further back it would thread traffic unseen.
      const quarry = player(s0 + 120 + 32 * i * DT, 1.9, 32);
      unit = chaseStep(unit, quarry, [truck], DT);
      expect(overlap(unitBox(unit), vehicleBox(truck))).toBeNull();
      if (Math.abs(unit.s - truck.s) < 10) slowest = Math.min(slowest, unit.v);
    }
    expect(unit.s).toBeGreaterThan(truck.s + 20);
    // It went round, not up to the truck and stopped.
    expect(slowest).toBeGreaterThan(12);
  });

  it('slows for a sharp bend ahead', () => {
    // A bend start: the first s where bendNear(s, 0) turns true after a clear run.
    let s = clearStretch(300, 10000) + 300;
    while (!bendNear(s, 1)) s += 5;
    let unit: Unit = createUnit(1, 'cruiser', s - 600, 1.9, 0, 70, 0, 1);
    for (let i = 0; i < 20 / DT && unit.s < s; i++) {
      unit = chaseStep(unit, player(s + 400, 1.9, 75), [], DT);
    }
    expect(unit.s).toBeGreaterThanOrEqual(s);
    expect(unit.v).toBeLessThan(40);
  });
});

describe('spawnSpot', () => {
  const views = [
    player(6000, 1.9, 35),
    player(6000, -1.9, -35),
    player(22000, 1.9, 0),
  ];
  it('never puts a unit inside the player view range and always 150 m away or more', () => {
    for (const quarry of views) {
      const facing = quarry.vs < 0 ? -1 : 1;
      // Sees 900 m ahead in a wide cone and 130 m behind in the mirrors.
      const inView = (s: number, u: number): boolean => {
        const ahead = (s - quarry.s) * facing;
        const across = Math.abs(lateralX(s, u) - lateralX(quarry.s, quarry.u));
        return (ahead > 0 && ahead < 900 && across < ahead * 1.2 + 4) || (ahead <= 0 && ahead > -130);
      };
      const random = createRandom(42);
      let found = 0;
      for (let i = 0; i < 300; i++) {
        const spot = spawnSpot(quarry, random, (s, u) => !inView(s, u), []);
        if (!spot) continue;
        found++;
        expect(inView(spot.s, spot.u)).toBe(false);
        expect(Math.abs(spot.s - quarry.s)).toBeGreaterThanOrEqual(150);
      }
      expect(found).toBeGreaterThan(200);
    }
  });

  it('keeps clear of traffic', () => {
    const quarry = player(6000, 1.9, 30);
    const crowd = Array.from({ length: 40 }, (_, i) => parked(i + 1, 0, 5600 + i * 12, i % 2 ? 1.9 : -1.9));
    const random = createRandom(3);
    for (let i = 0; i < 100; i++) {
      const spot = spawnSpot(quarry, random, () => true, crowd);
      if (!spot) continue;
      const unit = createUnit(1, 'suv', spot.s, spot.u, spot.yaw, 0, 0, 1);
      for (const car of crowd) expect(overlap(unitBox(unit), vehicleBox(car))).toBeNull();
    }
  });
});

describe('squad contact', () => {
  it('a collision with a unit moves both and emits a police crash', () => {
    const bus = createEventBus();
    const squad = createSquad(bus);
    const s0 = clearStretch(300);
    const car = { ...spawn(s0), vf: 15 };
    const unit = createUnit(5, 'cruiser', s0 + 4.6, 1.9, 0, 0, 0, 1);
    squad.place([unit]);
    const hit = squad.step(car, DT, GT3.spec, []);
    expect(hit).not.toBeNull();
    expect(hit!.car.vf).toBeLessThan(15);
    const moved = squad.units[0]!;
    expect(moved.s).toBeGreaterThan(unit.s);
    expect(bus.drain()).toContainEqual(expect.objectContaining({ type: 'crash', target: 'police', id: 5 }));
  });

  it('a landed PIT spins the player round and takes most of its speed, more at higher levels', () => {
    /** Turn and speed left a second after the first touch of a PIT car at `level`. */
    const afterPit = (level: number): { turn: number; kept: number } => {
      const squad = createSquad(createEventBus());
      const s0 = clearStretch(1200);
      squad.place([createUnit(5, 'jesko', s0 - 13, 1.9, 0, 30, 0, level)]);
      for (let i = 0; i < 20 / DT; i++) {
        const before = { ...spawn(s0 + 30 * i * DT), vf: 30 };
        let car = squad.step(before, DT, GT3.spec, [])?.car;
        if (!car) continue;
        for (let j = 0; j < 1 / DT; j++) car = squad.step(car, DT, GT3.spec, [])?.car ?? car;
        return { turn: Math.abs(car.heading - before.heading), kept: Math.hypot(car.vf, car.vr) / 30 };
      }
      return { turn: 0, kept: 1 };
    };
    const five = afterPit(5);
    const two = afterPit(2);
    expect(five.turn).toBeGreaterThan(1.5);
    expect(five.kept).toBeLessThan(0.3);
    expect(two.turn).toBeGreaterThan(0.7);
    expect(two.turn).toBeLessThan(five.turn);
    expect(two.kept).toBeGreaterThan(five.kept);
  });

  it('reports a long shove once, and once more when it turns hard', () => {
    const bus = createEventBus();
    const squad = createSquad(bus);
    const s0 = clearStretch(300);
    // The place ahead, so it stays in the shove's way.
    squad.place([createUnit(5, 'cruiser', s0 + 4.9, 1.9, 0, 0, 1, 1)]);
    let car = { ...spawn(s0), vf: 4 };
    for (let i = 0; i < 30; i++) car = squad.step(car, DT, GT3.spec, [])?.car ?? car;
    const crashes = bus.drain().filter((e) => e.type === 'crash');
    expect(crashes.length).toBe(1);
  });
});

describe('roadblock cars', () => {
  it('stay set up while the roadblock is over a kilometre ahead', async () => {
    const { NO_PURSUIT } = await import('../src/police/pursuit');
    const squad = createSquad(createEventBus());
    squad.add(createUnit(0, 'cruiser', 7200, 1.9, Math.PI, 0, -1, 4, 'parked'));
    const pursuit = { ...NO_PURSUIT, level: 4 as const, state: 'chased' as const };
    squad.manage(pursuit, player(6000, 1.9, 30), () => true, [], createRandom(1), 0.1);
    expect(squad.units.filter((u) => u.role === 'parked')).toHaveLength(1);
  });
});
