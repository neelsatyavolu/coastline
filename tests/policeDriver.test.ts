import { describe, expect, it } from 'vitest';
import { GT3 } from '../src/car/catalog/gt3';
import { spawn } from '../src/car/physics';
import { createEventBus } from '../src/game/events';
import { chaseStep, createUnit, unitBox, type Unit } from '../src/police/driver';
import { createSquad, spawnSpot } from '../src/police/units';
import { UNIT_PERFORMANCE } from '../src/police/tiers';
import { overlap, vehicleBox } from '../src/traffic/sim/collision';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import type { Player, Vehicle } from '../src/traffic/sim/state';
import { bendNear } from '../src/world/bends';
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
      const quarry = player(s0 + 260 + 32 * i * DT, 1.9, 32);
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
