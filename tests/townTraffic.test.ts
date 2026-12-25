import { describe, expect, it, vi } from 'vitest';
import { PATROL } from '../src/car/catalog/patrol';
import { STEP } from '../src/game/simulation';
import { rolling } from '../src/patrol/pursuit';
import { town } from '../src/patrol/town/layout';
import { phases, signal } from '../src/patrol/town/signals';
import { createTownTraffic } from '../src/patrol/town/traffic';
import type { Vehicle } from '../src/traffic/sim/state';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true }));

const { spec } = PATROL;
/** The cruiser starts on the north-south highway through x = 0; northbound lanes are at +x. */
const cruiser = (s: number, x: number, vf: number, heading = 0) => ({ ...rolling(spec, s, vf), x, heading });
const heading = (v: Vehicle) => v.yaw + (v.dir < 0 ? Math.PI : 0);
const along = (v: Vehicle) => Math.cos(heading(v));

describe('town traffic', () => {
  it('fills the streets around the cruiser and keeps every car on the map', () => {
    const traffic = createTownTraffic(7, 'busy');
    const cop = cruiser(100, 8, 0);
    let fewest = Infinity;
    for (let i = 0; i < 40 / STEP; i++) {
      traffic.step(cop, STEP, spec);
      if (i > 1 / STEP) fewest = Math.min(fewest, traffic.vehicles.length);
    }
    expect(fewest).toBeGreaterThan(100);
    for (const v of traffic.vehicles) {
      expect(Number.isFinite(v.u + v.s + v.v + v.yaw)).toBe(true);
      expect(Math.hypot(v.u - cop.x, v.s + cop.z)).toBeLessThan(900);
    }
  });

  it('pulls over and slows for a cruiser coming up behind', () => {
    const traffic = createTownTraffic(42, 'busy');
    const start = cruiser(100, 5.4, 32);
    traffic.step(start, STEP, spec);
    const ahead = traffic.vehicles.find((v) => Math.abs(v.u - 5.4) < 1.2 && along(v) > 0.95
      && -v.s < start.z - 50 && -v.s > start.z - 140)!;
    expect(ahead).toBeDefined();
    let car = ahead;
    for (let i = 1; i <= 3 / STEP; i++) {
      const cop = { ...start, z: start.z - start.vf * i * STEP };
      traffic.step(cop, STEP, spec);
      car = traffic.vehicles.find((v) => v.id === ahead.id) ?? car;
      if (-car.s > cop.z - 8) break;
    }
    expect(car.u - ahead.u).toBeGreaterThan(1);
    expect(car.v).toBeLessThan(ahead.v - 2);
  });

  it('brakes, dodges and honks at a cruiser coming the wrong way down its lane', () => {
    const traffic = createTownTraffic(42, 'busy');
    // Southbound in the northbound middle lane.
    const start = cruiser(400, 5.4, 22, Math.PI);
    traffic.step(start, STEP, spec);
    const facing = traffic.vehicles.find((v) => Math.abs(v.u - 5.4) < 1.2 && along(v) > 0.95
      && -v.s > start.z + 110 && -v.s < start.z + 220)!;
    expect(facing).toBeDefined();
    // It may lean on the horn the moment it sees the cruiser, on the first step.
    let honked = (facing.horn ?? 0) > 0, closest = Infinity, slowest = facing.v, car = facing;
    for (let i = 1; i <= 6 / STEP; i++) {
      const cop = { ...start, z: start.z + start.vf * i * STEP };
      traffic.step(cop, STEP, spec);
      const next = traffic.vehicles.find((v) => v.id === facing.id);
      if (!next) break;
      car = next;
      honked ||= (car.horn ?? 0) > 0;
      slowest = Math.min(slowest, car.v);
      closest = Math.min(closest, Math.hypot(car.u - cop.x, -car.s - cop.z));
      if (-car.s < cop.z) break;
    }
    expect(honked).toBe(true);
    expect(slowest).toBeLessThan(facing.v * 0.5);
    // Either it got out of the lane or it stopped short.
    expect(closest).toBeGreaterThan(spec.halfWidth + 1);
  });
});

describe('town traffic yields to the chase', () => {
  it('stops for the cruiser cutting across its path', () => {
    const traffic = createTownTraffic(42, 'busy');
    traffic.step(cruiser(100, 5.4, 0), STEP, spec);
    const ref = cruiser(100, 5.4, 0);
    const car = traffic.vehicles.find((v) => Math.abs(v.u - 5.4) < 1.2 && along(v) > 0.95 && v.v > 8
      && Math.abs(-v.s - ref.z) < 200)!;
    expect(car).toBeDefined();
    // Aim to reach its lane exactly where it would be in two seconds.
    const meetZ = -car.s - 2 * car.v;
    const start = { ...cruiser(0, car.u - 60, 30, Math.PI / 2), z: meetZ };
    let closest = Infinity;
    for (let i = 1; i <= 4 / STEP; i++) {
      const cop = { ...start, x: start.x + 30 * i * STEP };
      traffic.step(cop, STEP, spec);
      const next = traffic.vehicles.find((v) => v.id === car.id);
      if (!next) break;
      const dx = Math.abs(next.u - cop.x), dz = Math.abs(-next.s - cop.z);
      // Overlap of the two boxes, roughly: positive means clear.
      closest = Math.min(closest, Math.max(dx - spec.halfLength - 1, dz - spec.halfWidth - 2.4));
    }
    expect(closest).toBeGreaterThan(0);
  });

  it('pulls over for the suspect racing up behind', () => {
    const traffic = createTownTraffic(42, 'busy');
    const cop = cruiser(-300, 8, 0);
    traffic.step(cop, STEP, spec);
    const ahead = traffic.vehicles.find((v) => Math.abs(v.u - 5.4) < 1.2 && along(v) > 0.95
      && -v.s < cop.z - 40 && -v.s > cop.z - 200)!;
    expect(ahead).toBeDefined();
    const z0 = -ahead.s + 70;
    let car = ahead;
    for (let i = 1; i <= 2 / STEP; i++) {
      const suspect: Vehicle = { ...ahead, id: -1, u: 5.4, s: -(z0 - 40 * i * STEP), v: 40, vu: 0, yaw: 0, dir: 1 };
      traffic.others = [suspect];
      traffic.step(cop, STEP, spec);
      car = traffic.vehicles.find((v) => v.id === ahead.id) ?? car;
    }
    expect(Math.abs(car.u - 5.4)).toBeGreaterThan(1);
  });
});

describe('town signals', () => {
  it('never shows green to crossing roads at once', () => {
    const t = town();
    let signalled = 0;
    for (const node of t.nodes) {
      const groups = phases(node.id);
      if (!groups) continue;
      signalled++;
      for (let time = 0; time < 60; time += 0.5) {
        const green = node.roads.filter((r) => signal(node.id, r, time) === 'green');
        const owners = new Set(green.map((r) => groups.get(r)));
        expect(owners.size).toBeLessThanOrEqual(1);
      }
    }
    expect(signalled).toBeGreaterThan(20);
  });

  it('gives every approach a green within a cycle', () => {
    const t = town();
    for (const node of t.nodes) {
      if (!phases(node.id)) continue;
      for (const road of node.roads) {
        let seen = false;
        for (let time = 0; time < 31 && !seen; time += 0.25) seen = signal(node.id, road, time) === 'green';
        expect(seen).toBe(true);
      }
    }
  });
});
