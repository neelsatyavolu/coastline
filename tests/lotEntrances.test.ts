import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import { BAY, ENTRANCE, entrancesOf, plantEntrances } from '../src/patrol/town/entrances';
import { town, type Pad } from '../src/patrol/town/layout';
import { surface } from '../src/patrol/town/ground';
import { parkedCars } from '../src/patrol/town/parked';
import { rectDistance } from '../src/patrol/town/path';
import type { Put } from '../src/patrol/town/rings';

const pad = (hw: number): Pad => ({ x: 0, z: 0, hw, hd: 17, yaw: 0 });

describe('parking lot entrances', () => {
  it('are one in the middle of a short lot and one near each end of a long one, on whole bays', () => {
    expect(entrancesOf(pad(20))).toHaveLength(1);
    const [a, b] = entrancesOf(pad(60));
    expect(a).toBe(-b!);
    expect(b! / BAY - 0.5).toBeCloseTo(Math.round(b! / BAY - 0.5));
    expect(b! + ENTRANCE / 2).toBeLessThan(60);
  });

  it('reach the street from every lot in town, with no car parked across them', () => {
    const t = town();
    const laid = vi.fn(() => 0);
    const mouths = plantEntrances(t, laid as unknown as Put, laid as unknown as Put);
    expect(laid).toHaveBeenCalledTimes(t.pads.flatMap((p) => entrancesOf(p)).length * 2);
    for (const [x, z] of mouths) expect(surface(x, z)).toBe(0);
    for (const [x, z] of mouths) for (const c of parkedCars()) expect(Math.hypot(c.x - x, c.z - z)).toBeGreaterThan(2);
  });

  it('belong to the malls in the same order, which the malls rely on', () => {
    const t = town();
    t.lots.filter((l) => l.kind === 'mall').forEach((mall, n) => {
      expect(rectDistance(t.pads[n]!.x, t.pads[n]!.z, mall.x, mall.z, mall.hw, mall.hd, mall.yaw).distance).toBeLessThan(18);
    });
  });
});
