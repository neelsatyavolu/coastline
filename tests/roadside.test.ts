import { describe, expect, it, vi } from 'vitest';
import { Ray, Vector3 } from 'three';
import { PATROL } from '../src/car/catalog/patrol';
import { speedOf } from '../src/car/physics';
import { parsePreferences } from '../src/core/settings';
import { STEP } from '../src/game/simulation';
import { createPursuit } from '../src/patrol/pursuit';
import { createRadar, fleeingVehicle, lightUp, park, radarCars, vehicleName } from '../src/patrol/roadside';
import { clickedCar } from '../src/patrol/pick';
import { TOWN_HEIGHT } from '../src/patrol/town/ground';
import { createSiren } from '../src/patrol/siren';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { createTownTraffic } from '../src/patrol/town/traffic';
import { VEHICLES } from '../src/traffic/specs';

// These exercise the town; without a page the patrol world would be the highway.
vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

const parker = park();
const { spec } = PATROL;
const sedan = createVehicle(1, 1, -parker.z + 8, createRandom(9), [], 0);

describe('roadside patrol', () => {
  it.each(['off', 'light', 'busy'] as const)('keeps a stationary radar supplied with different passing drivers (%s)', (level) => {
    const traffic = createTownTraffic(42, level);
    traffic.watching = true;
    const seen = new Map<number, number>();
    const models = new Set<string>();
    let wait = 0, longest = 0;
    for (let i = 0; i < 50 / STEP; i++) {
      if (traffic.step(parker, STEP, spec)) throw new Error('Traffic touched the parked cruiser');
      const car = radarCars(traffic.vehicles, parker)[0];
      if (car) {
        wait = 0;
        if (!seen.has(car.id)) seen.set(car.id, car.v);
        models.add(vehicleName(car));
      } else {
        wait += STEP;
        longest = Math.max(longest, wait);
      }
    }
    expect(seen.size).toBeGreaterThan(5);
    expect(models.size).toBeGreaterThan(1);
    expect(Math.max(...seen.values()) - Math.min(...seen.values())).toBeGreaterThan(3);
    expect(longest).toBeLessThan(10);
  });

  it('selects the closest passing passenger vehicle, excluding oncoming, stopped and distant cars', () => {
    const others = [{ ...sedan, dir: -1 as const }, { ...sedan, v: 0 }, { ...sedan, s: -parker.z + 180 },
      { ...sedan, s: -parker.z - 5 }, { ...sedan, kind: VEHICLES.findIndex((v) => v.id === 'bus') }];
    expect(radarCars(others, parker)).toHaveLength(0);
    expect(radarCars([...others, { ...sedan, s: sedan.s + 10 }, sedan], parker)[0]).toBe(sedan);
  });

  it('keeps the displayed target past 58 m and ignores a late press when it leaves', () => {
    const radar = createRadar();
    radar.scan([sedan], parker, STEP);
    const next = { ...sedan, id: 2 };
    const marked = { ...sedan, s: sedan.s + 85 };
    radar.scan([next, marked], parker, STEP);
    expect(radar.selected).toBe(marked);
    radar.scan([next], parker, STEP);
    radar.scan([next], parker, 0.5);
    expect(radar.selected).toBeUndefined();
    radar.scan([next], parker, 0.6);
    expect(radar.selected).toBe(next);
  });

  it('cycles both directions and never silently replaces a manual pick', () => {
    const radar = createRadar();
    const far = { ...sedan, id: 2, s: sedan.s + 70 };
    radar.scan([far, sedan], parker, STEP);
    radar.cycle(1);
    expect(radar.selected).toBe(far);
    radar.cycle(-1);
    expect(radar.selected).toBe(sedan);
    radar.cycle(-1);
    expect(radar.selected).toBe(far);
    radar.pick(sedan.id);
    const passed = { ...sedan, s: sedan.s + 210 };
    radar.scan([passed, far], parker, STEP);
    expect(radar.selected).toBe(passed);
    radar.scan([{ ...sedan, s: sedan.s + 310 }, far], parker, STEP);
    radar.scan([far], parker, 5);
    expect(radar.selected).toBeUndefined();
    radar.cycle(1);
    expect(radar.selected).toBe(far);
    radar.pick(undefined);
    expect(radar.selected).toBeUndefined();
  });

  it('picks the frontmost body under the pointer, including on a cross street', () => {
    const front = { ...sedan, yaw: Math.PI / 2, u: 0, s: 15 };
    const back = { ...front, id: 2, s: 35 };
    const ray = new Ray(new Vector3(2, TOWN_HEIGHT + 0.9, 0), new Vector3(0, 0, -1));
    expect(clickedCar(ray, [back, front])).toBe(front.id);
    expect(clickedCar(ray, [{ ...front, yaw: 0 }, back])).toBe(back.id);
    ray.origin.x = 5;
    expect(clickedCar(ray, [front, back])).toBeUndefined();
  });

  it('hands off one car without changing its speed, lateral motion, appearance or position', () => {
    const traffic = createTownTraffic();
    const moving = { ...sedan, yaw: 0.08, vu: 1.1, v: 25, u: 5.1 };
    traffic.place([moving]);
    const source = traffic.take(moving.id)!;
    expect(traffic.take(moving.id)).toBeUndefined();
    expect(traffic.vehicles).toHaveLength(0);
    const target = lightUp(source, 7);
    const draw = fleeingVehicle(source, target.start, source.wheel);
    expect(draw).toMatchObject({ kind: moving.kind, paint: moving.paint, plate: moving.plate, id: moving.id });
    expect(draw.s).toBeCloseTo(moving.s);
    expect(draw.u).toBeCloseTo(moving.u);
    expect(draw.vu).toBeCloseTo(moving.vu);
    expect(draw.v).toBeCloseTo(moving.v);
    expect(speedOf(target.start)).toBeCloseTo(Math.hypot(moving.v, moving.vu));
    expect(target.spec.mass).toBe(VEHICLES[source.kind]!.mass);
    expect(lightUp(source, 23).cruise).not.toBe(target.cruise);
    const chase = createPursuit(traffic, target.start, 7, target.spec, target.cruise);
    for (let i = 0; i < 4 / STEP; i++) chase.step(parker, spec, STEP);
    expect(-chase.suspect.z).toBeGreaterThan(moving.s + 100);
    expect(chase.outcome).toBeNull();
  });
});

describe('emergency tones', () => {
  it('uses an independent, bounded siren level and keeps old preferences valid', () => {
    expect(parsePreferences({ volume: 0.4 }).sirenVolume).toBe(1);
    expect(parsePreferences({ volume: 0.7, sirenVolume: 0 })).toMatchObject({ volume: 0.7, sirenVolume: 0 });
    expect(parsePreferences({ sirenVolume: '1.5' }).sirenVolume).toBe(1);
    expect(parsePreferences({ sirenVolume: '0.35' }).sirenVolume).toBe(0.35);
  });
  it('changes tones, clears a queue in Auto, and restores the selected tone after the horn', () => {
    const siren = createSiren();
    for (const tone of ['wail', 'yelp', 'phaser', 'hiLo']) {
      siren.update(false, parker, [], STEP);
      expect(siren.tone).toBe(tone);
      siren.cycle();
    }
    // Rumbler: the yelp with the low-frequency layer under it.
    siren.update(false, parker, [], STEP);
    expect(siren.tone).toBe('yelp');
    expect(siren.layer).toBe('rumbler');
    expect(siren.label).toBe('Yelp + Rumbler');
    siren.cycle();
    siren.update(false, parker, [sedan], STEP);
    expect(siren.layer).toBeNull();
    expect(siren.tone).toBe('yelp');
    siren.update(true, parker, [], STEP);
    expect(siren.tone).toBe('horn');
    siren.update(false, parker, [], 0.2);
    expect(siren.tone).toBe('yelp');
    siren.update(false, parker, [], 2);
    expect(siren.tone).toBe('wail');
    siren.cycle();
    siren.update(false, parker, [], STEP);
    expect(siren.tone).toBe('off');
  });
});
