import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import { PATROL } from '../src/car/catalog/patrol';
import { STEP } from '../src/game/simulation';
import { createGear, FIRST } from '../src/patrol/gear';
import { nearestRoad, nearestStreet, surface } from '../src/patrol/town/ground';
import { town } from '../src/patrol/town/layout';
import { routeTo } from '../src/patrol/town/route';
import { backTo, carAt, onRoad, openings } from '../src/patrol/town/spots';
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
    // As far ahead as the fastest suspects need: neither car is near it yet.
    const slower = { ...suspect, x: suspect.x - Math.sin(suspect.heading) * 380, z: suspect.z + Math.cos(suspect.heading) * 380 };
    const early = createGear();
    for (let t = 0; t < FIRST + 0.1; t += STEP) early.step(slower, spec, cop, STEP);
    early.call('roadblock', slower, (d) => ahead(d + 100));
    early.step(slower, spec, cop, STEP);
    expect(early.block).toHaveLength(2);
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

  it('shows the way from the middle of a field', () => {
    const t = town();
    const deep = t.meadows.find((m) => !nearestRoad(m.x, m.z, 150))!;
    expect(deep).toBeDefined();
    const { road, s, dir } = openings()[0]!;
    expect(routeTo(deep, onRoad(road, s, dir, 2))!.length).toBeGreaterThan(100);
  });

  it('counts the drive to the road when starting in a field', () => {
    const t = town();
    const { road, s, dir } = openings()[0]!;
    const goal = onRoad(road, s, dir, 2);
    for (const m of t.meadows) {
      const way = routeTo(m, goal);
      if (way) expect(way.length).toBeGreaterThan(Math.hypot(goal.x - m.x, goal.z - m.z) - 25);
    }
  });

  it('leads out of a field onto a street, not through a highway wall', () => {
    const t = town();
    const { road, s, dir } = openings()[0]!;
    const goal = onRoad(road, s, dir, 2);
    const beside = t.meadows.filter((m) => t.roads[nearestRoad(m.x, m.z, 480)?.road ?? 0]!.cls === 'highway' && nearestStreet(m.x, m.z, 480));
    expect(beside.length).toBeGreaterThan(20);
    for (const m of beside) {
      const [, , x, z] = routeTo(m, goal)!.points;
      expect(nearestStreet(x!, z!, 3)).not.toBeNull();
    }
  });

  it('puts a cruiser back on the side of a divided road that is nearest the suspect by road', () => {
    const roads = town().roads.filter((road) => road.cls === 'highway' && road.path.length > 500);
    expect(roads.length).toBeGreaterThan(3);
    for (const road of roads) {
      for (const lead of [-40, 40]) {
        const suspect = { ...carAt(spec, onRoad(road, 300 + lead, 1, 6)), vf: 20 };
        const car = carAt(spec, onRoad(road, 300, 1, 6));
        const chosen = routeTo(backTo(road, 300, car, suspect), suspect)!.length;
        const sides = [1, -1].map((dir) => routeTo(onRoad(road, 300, dir, 6), suspect)!.length);
        expect(chosen).toBeLessThan(Math.min(...sides) + 1);
      }
    }
  });

  it('breaks up the open blocks without touching streets, homes or landmarks', () => {
    const t = town();
    expect(t.meadows.length).toBeGreaterThan(400);
    for (const m of t.meadows) {
      expect(nearestRoad(m.x, m.z, 34)?.distance ?? 99).toBeGreaterThan(33);
      expect(t.lots.every((l) => Math.hypot(l.x - m.x, l.z - m.z) > 30)).toBe(true);
      expect(t.sites.every((l) => Math.hypot(l.x - m.x, l.z - m.z) > 30)).toBe(true);
    }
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
