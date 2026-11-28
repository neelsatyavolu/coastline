import { afterEach, describe, expect, it } from 'vitest';
import { autopilot } from '../src/car/autopilot';
import { GT3 } from '../src/car/catalog/gt3';
import { TAYCAN } from '../src/car/catalog/taycan';
import type { CarSpec } from '../src/car/catalog/types';
import { spawn, stepCar, type CarState } from '../src/car/physics';
import { bendSpeed, drive } from '../src/traffic/sim/driver';
import { createRandom, createVehicle, populate } from '../src/traffic/sim/spawn';
import type { Vehicle } from '../src/traffic/sim/state';
import { createTraffic } from '../src/traffic/sim/traffic';
import { VEHICLES } from '../src/traffic/specs';
import { bendsBetween } from '../src/world/bends';
import { surfaceGrip } from '../src/world/conditions/grip';
import { LANE_WIDTH } from '../src/world/lanes';
import { LANE_CENTRE, roadCurvature, toRoadCoords } from '../src/world/road';

const bends = bendsBetween(0, 200_000);
const MPH = 0.44704;

afterEach(() => {
  surfaceGrip.value = 1;
});

/** Drives the self-driving car through every sharp bend; reports the worst it did. */
function throughEveryBend(spec: CarSpec): { over: number; outside: number; lateral: number; touches: number } {
  const settings = { spec, assist: 'full', transmission: 'auto' } as const;
  let over = -Infinity;
  let outside = -Infinity;
  let lateral = 0;
  let touches = 0;
  for (const bend of bends) {
    let car: CarState = { ...spawn(bend.start - 450), vf: 31 };
    for (let i = 0; i < 120 * 90 && toRoadCoords(car.x, car.z).s < bend.end + 60; i++) {
      const result = stepCar(car, autopilot(spec, car, 31), settings, 1 / 120);
      car = result.car;
      if (result.telemetry.impact > 0 || result.telemetry.scrape > 0) touches++;
      const { s, u } = toRoadCoords(car.x, car.z);
      if (s < bend.start - 50) continue;
      over = Math.max(over, spec.halfWidth - u);
      outside = Math.max(outside, u + spec.halfWidth - (LANE_CENTRE + LANE_WIDTH / 2));
      lateral = Math.max(lateral, Math.abs(car.accelRight));
    }
    expect(toRoadCoords(car.x, car.z).s, `bend at ${bend.start}`).toBeGreaterThan(bend.end + 60);
  }
  return { over, outside, lateral, touches };
}

describe('the self-driving car in the sharp bends', () => {
  it('stays in its lane, comfortably, in all of them', () => {
    const run = throughEveryBend(GT3.spec);
    expect(bends.length).toBeGreaterThan(70);
    expect(run.over).toBeLessThan(0);
    expect(run.outside).toBeLessThan(0.3);
    expect(run.lateral).toBeLessThan(7);
    expect(run.touches).toBe(0);
  }, 120_000);

  it('slows for the wet and still keeps its lane and off the barriers', () => {
    surfaceGrip.value = 0.8;
    const run = throughEveryBend(TAYCAN.spec);
    expect(run.over).toBeLessThan(0);
    expect(run.lateral).toBeLessThan(6);
    expect(run.touches).toBe(0);
  }, 120_000);
});

describe('traffic in the sharp bends', () => {
  const severe = bends.filter((b) => b.grade === 'severe').slice(0, 6);

  it('every kind takes a severe bend near its advisory speed, either way', () => {
    const random = createRandom(11);
    const peak = (from: number, to: number): number => {
      let k = 0;
      for (let s = from; s <= to; s += 1) k = Math.max(k, Math.abs(roadCurvature(s)));
      return k;
    };
    for (let kind = 0; kind < VEHICLES.length; kind++) {
      for (const bend of severe) {
        for (const dir of [1, -1] as const) {
          const from = dir > 0 ? bend.start - 500 : bend.end + 500;
          let car: Vehicle = { ...createVehicle(1, dir, from, random, [], kind), cruise: 31, v: 31 };
          let fastest = 0;
          const tight = 0.85 * peak(bend.start, bend.end);
          for (let i = 0; i < 120 * 120; i++) {
            car = drive(car, [car], null, 1 / 120);
            if (car.s > bend.start && car.s < bend.end) {
              if (Math.abs(roadCurvature(car.s)) > tight) fastest = Math.max(fastest, car.v);
              expect(car.v * car.v * Math.abs(roadCurvature(car.s)), VEHICLES[kind]!.id).toBeLessThan(4.2);
            }
            if ((dir > 0 && car.s > bend.end) || (dir < 0 && car.s < bend.start)) break;
          }
          expect(fastest, `${VEHICLES[kind]!.id} at ${bend.start}`).toBeGreaterThan(0);
          expect(fastest, `${VEHICLES[kind]!.id} at ${bend.start}`).toBeLessThan(bend.mph * MPH * 1.4);
        }
      }
    }
  }, 60_000);

  it('arrives near a bend no faster than it could take it', () => {
    const bend = severe[0]!;
    for (const at of [bend.start - 150, bend.start + 60, bend.end - 20]) {
      const cars = populate('busy', { s: at, u: LANE_CENTRE, vs: 25, halfLength: 2.32, halfWidth: 1.02 }, createRandom(5), 1);
      expect(cars.length).toBeGreaterThan(5);
      for (const car of cars) expect(car.v).toBeLessThanOrEqual(bendSpeed(car) + 1e-9);
    }
  });

  it('costs little more to step near a bend than on open road', () => {
    const timeAt = (s: number): number => {
      const traffic = createTraffic(() => true, 3, 'busy');
      let car: CarState = { ...spawn(s), vf: 20 };
      for (let i = 0; i < 60; i++) traffic.step(car, 1 / 120, GT3.spec);
      const begin = performance.now();
      for (let i = 0; i < 600; i++) {
        car = { ...car, z: car.z - 20 / 120 };
        traffic.step(car, 1 / 120, GT3.spec);
      }
      return (performance.now() - begin) / 600;
    };
    const bend = severe[1]!;
    const open = Math.min(timeAt(bend.start - 1300), timeAt(bend.start - 1300));
    const near = Math.min(timeAt(bend.start - 60), timeAt(bend.start - 60));
    expect(near).toBeLessThan(Math.max(open * 2.5, 0.05));
  }, 60_000);
});
