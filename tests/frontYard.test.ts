import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import { CIRCLE, frontYard, RING } from '../src/patrol/town/frontYard';
import { PROFILES, town, type Lot, type Town } from '../src/patrol/town/layout';
import { rectDistance, sampleAt } from '../src/patrol/town/path';
import { parkedCars } from '../src/patrol/town/parked';

const house = { x: 0, z: -24.5, hw: 6.5, hd: 5.5, yaw: 0 } as Lot;
const deadEnd = { nodes: [{ x: 0, z: 0, roads: [1] }] } as unknown as Town;

describe('front yards', () => {
  it('stop at the paving round a turning circle', () => {
    const yard = frontYard(deadEnd, house, 13);
    expect(yard.room(0)).toBeCloseTo(24.5 - 5.5 - RING);
    expect(yard.room(6)).toBeGreaterThan(yard.room(0));
    expect(yard.onCircle(3, 4.9)).toBe(true);
  });

  it('run a drive onto the paving but not the asphalt', () => {
    const drive = frontYard(deadEnd, house, 13).drive(3.5, 4.9);
    for (const across of [1.05, 3.5, 5.95]) expect(Math.hypot(across, -24.5 + 5.5 + drive)).toBeGreaterThan(CIRCLE);
  });

  it('are as deep as the street allows away from one', () => {
    const yard = frontYard({ nodes: [] } as unknown as Town, house, 7);
    expect(yard.room(2)).toBe(7);
    expect(yard.drive(3, 4.9)).toBe(7);
    expect(yard.onCircle(3, 4.9)).toBe(false);
  });

  it('and buildings and lots stand clear of the streets', () => {
    const t = town();
    for (const road of t.roads) {
      for (let s = 0; s <= road.path.length; s += 4) {
        const p = sampleAt(road.path, s);
        for (const r of [...t.lots, ...t.pads, ...t.sites]) {
          if (Math.abs(r.x - p.x) > 120 || Math.abs(r.z - p.z) > 120) continue;
          const { distance } = rectDistance(p.x, p.z, r.x, r.z, r.hw, r.hd, r.yaw);
          if (distance < PROFILES[road.cls].kerb) throw new Error(`${'kind' in r ? r.kind : 'pad'} at ${r.x}, ${r.z}: ${distance}`);
        }
      }
    }
  });

  it('keep parked cars and trees out of every turning circle', () => {
    const t = town();
    for (const end of t.nodes.filter((n) => n.roads.length === 1)) {
      for (const c of parkedCars()) expect(Math.hypot(c.x - end.x, c.z - end.z)).toBeGreaterThan(RING + 1.5);
      for (const tree of t.trees) expect(Math.hypot(tree.x - end.x, tree.z - end.z)).toBeGreaterThan(CIRCLE);
    }
  });
});
