import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import { PATROL } from '../src/car/catalog/patrol';
import { STEP } from '../src/game/simulation';
import { createGear, FIRST } from '../src/patrol/gear';
import { nearestRoad, surface } from '../src/patrol/town/ground';
import { town } from '../src/patrol/town/layout';
import { routeTo } from '../src/patrol/town/route';
import { carAt, onRoad, openings } from '../src/patrol/town/spots';
import { createTownTraffic } from '../src/patrol/town/traffic';

const { spec } = PATROL;

describe('a roadblock', () => {
  it('stands until both cars are well past it, however far back the cruiser is', () => {
    const { road, s, dir } = openings()[0]!;
    const suspect = carAt(spec, onRoad(road, s, dir, 2), 45);
    const cop = { ...suspect, x: suspect.x - Math.sin(suspect.heading) * 400, z: suspect.z + Math.cos(suspect.heading) * 400 };
    const gear = createGear();
    for (let t = 0; t < FIRST + 0.1; t += STEP) gear.step(suspect, spec, cop, STEP);
    const ahead = (distance: number) => ({
      x: suspect.x + Math.sin(suspect.heading) * distance, z: suspect.z - Math.cos(suspect.heading) * distance, heading: suspect.heading, road,
    });
    expect(gear.call('roadblock', suspect, ahead)).toBe(true);
    gear.step(suspect, spec, cop, STEP);
    expect(gear.block).toHaveLength(2);
    const gone = { ...suspect, x: suspect.x + 3000 };
    gear.step(gone, spec, gone, STEP);
    expect(gear.block).toHaveLength(0);
  });
});

describe('town', () => {
  it('routes round to a suspect ahead on the far side of the median', () => {
    const road = town().roads.find((r) => r.cls === 'highway' && r.path.length > 600)!;
    const route = routeTo(onRoad(road, 200, 1, 5), onRoad(road, 450, -1, 5))!;
    expect(route.length).toBeGreaterThan(400);
  });

  it('is paved right to the back of a gas station', () => {
    const deep = town().sites.filter((site) => site.paved).flatMap((site) => {
      const c = Math.cos(site.yaw), s = Math.sin(site.yaw), z = -site.hd + 0.5;
      return [-0.9, 0, 0.9].map((k) => [site.x + c * site.hw * k + s * z, site.z - s * site.hw * k + c * z] as const);
    });
    // Some lie further from any road than the ordinary look-up reaches.
    expect(deep.some(([x, z]) => !nearestRoad(x, z))).toBe(true);
    for (const [x, z] of deep) expect(surface(x, z)).toBe(0);
  });

  it('keeps its traffic when a cruiser is put back on the road, and starts afresh for a new chase', () => {
    const { road, s, dir } = openings()[0]!;
    const traffic = createTownTraffic(3, 'busy');
    const car = carAt(spec, onRoad(road, s, dir, 2), 0);
    for (let i = 0; i < 240; i++) traffic.step(car, STEP, spec);
    const before = traffic.vehicles.map((v) => v.id);
    expect(before.length).toBeGreaterThan(10);
    traffic.clearAround(car);
    const kept = traffic.vehicles;
    expect(kept.length).toBeGreaterThan(before.length * 0.7);
    for (const v of kept) expect(Math.hypot(v.u - car.x, -v.s - car.z)).toBeGreaterThan(14);
    traffic.clearAround({ ...car, vf: 20 });
    expect(traffic.vehicles).toHaveLength(0);
  });
});
