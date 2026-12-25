import { afterAll, describe, expect, it, vi } from 'vitest';
import { PATROL } from '../src/car/catalog/patrol';
import { NO_CONTROLS, stepCar } from '../src/car/physics';
import { STEP } from '../src/game/simulation';
import { rolling } from '../src/patrol/pursuit';
import { clearanceAt, nearestRoad, surface, TOWN_GROUND } from '../src/patrol/town/ground';
import { PROFILES, town } from '../src/patrol/town/layout';
import { sampleAt } from '../src/patrol/town/path';

afterAll(() => vi.unstubAllGlobals());

const { spec } = PATROL;
const settings = { spec, ground: TOWN_GROUND, assist: 'full', transmission: 'auto' } as const;

describe('patrol town', () => {
  it('keeps every tree clear of the edge of every road, not only the one it was planted by', () => {
    const t = town();
    const boxes = t.roads.map(({ path: { points }, cls }) => {
      const xs = Array.from(points).filter((_, i) => i % 2 === 0), zs = Array.from(points).filter((_, i) => i % 2 === 1);
      const room = PROFILES[cls].walk + 1.8;
      return { x0: Math.min(...xs) - room, x1: Math.max(...xs) + room, z0: Math.min(...zs) - room, z1: Math.max(...zs) + room };
    });
    const near = t.trees.filter((tree) => t.roads.some((r, id) => {
      const box = boxes[id]!;
      if (tree.x < box.x0 || tree.x > box.x1 || tree.z < box.z0 || tree.z > box.z1) return false;
      const p = r.path.points;
      for (let i = 0; i < p.length / 2; i++) {
        if (Math.hypot(p[2 * i]! - tree.x, p[2 * i + 1]! - tree.z) < PROFILES[r.cls].walk + 1.8) return true;
      }
      return false;
    }));
    expect(near).toEqual([]);
  });

  it('mixes highways, main roads and streets, with dead ends, in one connected network', () => {
    const t = town();
    const length = (cls: string) => t.roads.filter((r) => r.cls === cls).reduce((sum, r) => sum + r.path.length, 0);
    expect(length('highway')).toBeGreaterThan(15000);
    expect(length('arterial')).toBeGreaterThan(30000);
    expect(length('local')).toBeGreaterThan(30000);
    expect(t.nodes.filter((n) => n.roads.length === 1).length).toBeGreaterThan(40);
    expect(t.lots.filter((l) => l.kind === 'house').length).toBeGreaterThan(1500);
    const seen = new Set([0]);
    const queue = [0];
    while (queue.length) {
      for (const id of t.nodes[queue.pop()!]!.roads) {
        const r = t.roads[id]!;
        for (const n of [r.from, r.to]) if (!seen.has(n)) { seen.add(n); queue.push(n); }
      }
    }
    expect(seen.size).toBe(t.nodes.length);
  });

  it('keeps every road clear of buildings and walls across its kerbs', () => {
    for (const road of town().roads) {
      const prof = PROFILES[road.cls];
      for (let s = 30; s < road.path.length - 30; s += 40) {
        const p = sampleAt(road.path, s);
        for (const lane of prof.lanes) {
          for (const side of [1, -1]) {
            expect(clearanceAt(p.x - p.tz * lane * side, p.z + p.tx * lane * side)).toBeGreaterThan(spec.halfWidth);
          }
        }
      }
    }
  });

  it('lets cars onto sidewalks and lawns, with less grip on the grass', () => {
    // Midway along a main road with no mall's parking lot nearby.
    const t = town();
    const p = t.roads.filter((r) => r.cls === 'arterial').map((r) => sampleAt(r.path, r.path.length / 2))
      .find((q) => t.pads.every((pad) => Math.hypot(pad.x - q.x, pad.z - q.z) > 200))!;
    const prof = PROFILES.arterial;
    const at = (offset: number) => [p.x - p.tz * offset, p.z + p.tx * offset] as const;
    expect(surface(...at(prof.lanes[0]!))).toBe(0);
    expect(surface(...at((prof.kerb + prof.walk) / 2))).toBe(0);
    const lawn = at(prof.walk + 2.5);
    expect(nearestRoad(...lawn, 4)).toBeNull();
    expect(surface(...lawn)).toBeGreaterThan(0.2);
    expect(clearanceAt(...lawn)).toBeGreaterThan(1);
  });

  it('makes driving into a house a collision', () => {
    const house = town().lots.find((l) => l.kind === 'house')!;
    const fx = Math.sin(house.yaw), fz = Math.cos(house.yaw);
    let car = { ...rolling(spec, 0, 20), x: house.x + fx * (house.hd + 20), z: house.z + fz * (house.hd + 20), heading: -house.yaw };
    let impact = 0;
    for (let i = 0; i < 3 / STEP; i++) {
      const step = stepCar(car, { ...NO_CONTROLS, throttle: 0.3 }, settings, STEP);
      car = step.car;
      impact = Math.max(impact, step.telemetry.impact);
    }
    expect(impact).toBeGreaterThan(10);
    expect(Math.hypot(car.x - house.x, car.z - house.z)).toBeGreaterThan(house.hd);
  });

  it('runs straight up the highway through its interchanges', () => {
    let car = { ...rolling(spec, 100, 40), x: 5.4, heading: 0 };
    for (let i = 0; i < 20 / STEP; i++) car = stepCar(car, NO_CONTROLS, settings, STEP).car;
    expect(-car.z).toBeGreaterThan(700);
    expect(car.x).toBeCloseTo(5.4, 1);
  });

  it('keeps patrol coordinates separate from the coast, race and shared drive', async () => {
    const sample = async (search: string) => {
      vi.stubGlobal('window', { location: { search } });
      vi.resetModules();
      const { roadX, roadY } = await import('../src/world/road');
      return [roadX(2450), roadY(2450)];
    };
    expect(await sample('?patrol')).toEqual([0, 30]);
    const coast = await sample('');
    expect(coast).not.toEqual([0, 30]);
    expect(await sample('?room=abcdefghij&patrol')).toEqual(coast);
    expect(await sample('?race=medium&patrol')).toEqual(coast);
  });
});
