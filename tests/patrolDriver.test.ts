import { describe, expect, it, vi } from 'vitest';
import { PATROL } from '../src/car/catalog/patrol';
import { SUPRA } from '../src/car/catalog/supra';
import { spawn, speedOf } from '../src/car/physics';
import { STEP } from '../src/game/simulation';
import { createPursuit, rolling } from '../src/patrol/pursuit';
import { asTraffic, suspectSpec } from '../src/patrol/roadside';
import { createTownDriver } from '../src/patrol/town/driver';
import { clearanceAt } from '../src/patrol/town/ground';
import { town } from '../src/patrol/town/layout';
import { sampleAt } from '../src/patrol/town/path';
import { createTownTraffic } from '../src/patrol/town/traffic';
import { VEHICLES } from '../src/traffic/specs';
import { overlap, playerBox } from '../src/traffic/sim/collision';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { halfLength, halfWidth } from '../src/traffic/sim/state';
import { surfaceGrip } from '../src/world/conditions/grip';

// These exercise the town; without a page the patrol world would be the highway.
vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

// The suspect starts northbound on the highway through x = 0, the cruiser behind it.
const start = { ...rolling(SUPRA.spec, 130, 27), x: 1.9, heading: 0 };
const cop = { ...spawn(0), z: -100, x: 1.9, heading: 0 };

describe('town pursuit driver', () => {
  it.each([1, 7])('takes turns at junctions and accelerates on the straights (seed %i)', (seed) => {
    const driver = createTownDriver(seed, SUPRA.spec, 69);
    let car = start;
    const turns: string[] = [];
    let peak = 0;
    let clearance = Infinity;
    for (let i = 0; i < 140 / STEP; i++) {
      const last = driver.branch;
      const next = driver.step(car, cop, [], STEP);
      if (driver.branch && !last) turns.push(driver.branch);
      if (next.telemetry.impact) throw new Error('Struck a wall');
      car = next.car;
      clearance = Math.min(clearance, clearanceAt(car.x, car.z));
      peak = Math.max(peak, speedOf(car));
    }
    expect(turns.length).toBeGreaterThan(4);
    expect(turns.filter((t) => t !== 'straight').length).toBeGreaterThan(1);
    expect(peak).toBeGreaterThan(50);
    expect(clearance).toBeGreaterThan(1);
    expect(Math.hypot(car.x - start.x, car.z - start.z)).toBeGreaterThan(1000);
  });

  it.each([1, 0.8])('passes two lanes of slow traffic without stopping at grip %d', (grip) => {
    const road = surfaceGrip.value;
    // Mid-block, past the first junction, so there is room to pass before the next one.
    const queue = Array.from({ length: 8 }, (_, i) => ({
      ...createVehicle(i, 1, 560 + Math.floor(i / 2) * 22, createRandom(i), [], 0), u: 1.9 + (i % 2) * 3.5, v: 14,
    }));
    const driver = createTownDriver(1, SUPRA.spec, 69);
    let car = { ...start, z: -460 };
    let min = Infinity;
    try {
      surfaceGrip.value = grip;
      for (let i = 0; i < 10 / STEP; i++) {
        car = driver.step(car, cop, queue, STEP).car;
        min = Math.min(min, speedOf(car));
        for (const v of queue) {
          v.s += v.v * STEP;
          const box = { x: v.u, z: -v.s, heading: 0, halfWidth: halfWidth(v), halfLength: halfLength(v) };
          if (overlap(playerBox(SUPRA.spec, car), box)) throw new Error('Clipped a car');
        }
      }
    } finally {
      surfaceGrip.value = road;
    }
    expect(min).toBeGreaterThan(18);
    expect(-car.z).toBeGreaterThan(queue.at(-1)!.s + 5);
  });

  it.each(['sedan', 'pickup'])('keeps a %s stable braking past a sideways wreck', (kind) => {
    const spec = suspectSpec(VEHICLES.findIndex((v) => v.id === kind));
    const driver = createTownDriver(1, spec, 60);
    const wreck = { ...createVehicle(21, 1, 330, createRandom(23), [], 3), u: 4.2, v: 0, yaw: Math.PI / 2, stun: 1 };
    const box = { x: wreck.u, z: -wreck.s, heading: wreck.yaw, halfLength: halfLength(wreck), halfWidth: halfWidth(wreck) };
    let car = { ...rolling(spec, 130, 40), x: 5.4 };
    let slowest = Infinity;
    let passed = false;
    for (let i = 0; i < 12 / STEP; i++) {
      const next = driver.step(car, cop, [wreck], STEP);
      car = next.car;
      if (next.telemetry.impact || overlap(playerBox(spec, car), box)) throw new Error('Struck wreck or wall');
      if (Math.abs(car.yawRate) > 1.2) throw new Error('Lost control braking for the wreck');
      slowest = Math.min(slowest, car.vf);
      passed ||= -car.z > 345;
    }
    expect(slowest).toBeGreaterThan(5);
    expect(passed).toBe(true);
  });

  it('leaves space for a cruiser making a U-turn up ahead', () => {
    const driver = createTownDriver(1, SUPRA.spec, 60);
    let car = rolling(SUPRA.spec, 130, 42);
    for (let i = 0; i < 3 / STEP; i++) {
      const heading = Math.PI - i * STEP;
      const unit = { ...cop, heading, x: 5.4 + 3.5 * Math.cos(heading), z: -210 + 3.5 * Math.sin(heading), vf: 7, yawRate: -1 };
      car = driver.step(car, unit, [], STEP).car;
      if (overlap(playerBox(SUPRA.spec, car), playerBox(PATROL.spec, unit))) throw new Error('Hit the turning cruiser');
    }
    // Brakes for the turning cruiser, then carries on past it.
    expect(-car.z).toBeGreaterThan(235);
  });

  it.each([1, 7])('keeps pushing through rush hour after opening a lead (seed %i)', (seed) => {
    const traffic = createTownTraffic(seed, 'busy');
    const pursuit = createPursuit(traffic, { ...rolling(SUPRA.spec, 144, 44), x: 5.4 }, seed);
    let distance = 0;
    let peak = 0;
    for (let i = 0; i < 40 / STEP; i++) {
      const car = pursuit.suspect;
      const lead = { ...car, x: car.x - Math.sin(car.heading) * 155, z: car.z + Math.cos(car.heading) * 155 };
      if (i % 3 === 0) traffic.others = [asTraffic(car)];
      traffic.step(lead, STEP, PATROL.spec);
      pursuit.step(lead, PATROL.spec, STEP, false);
      peak = Math.max(peak, car.vf);
      distance += car.vf * STEP;
    }
    // It brakes for queues and occupied junctions rather than ramming through,
    // so gridlock costs it time, but it holds its starting pace and keeps going.
    expect(peak).toBeGreaterThanOrEqual(44);
    expect(distance).toBeGreaterThan(700);
    expect(pursuit.disabled).toBe(false);
  });

  it('starts a new route from a side street in an ordinary sedan', () => {
    const sedan = suspectSpec(VEHICLES.findIndex((v) => v.id === 'sedan'));
    const driver = createTownDriver(1, sedan, 43);
    const road = town().roads.find((r) => r.cls === 'local' && r.path.length > 200)!;
    const p = sampleAt(road.path, 60);
    const from = { ...rolling(sedan, 0, 12), x: p.x - p.tz * 2.5, z: p.z + p.tx * 2.5, heading: Math.atan2(p.tx, -p.tz) };
    let car = from;
    for (let i = 0; i < 35 / STEP; i++) {
      const next = driver.step(car, cop, [], STEP);
      if (next.telemetry.impact) throw new Error('Struck something');
      car = next.car;
    }
    expect(Math.hypot(car.x - from.x, car.z - from.z)).toBeGreaterThan(300);
    expect(clearanceAt(car.x, car.z)).toBeGreaterThan(1);
  });
});
