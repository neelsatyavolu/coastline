import { describe, expect, it } from 'vitest';
import { laneCount } from '../src/world/lanes';
import { gantriesBetween } from '../src/world/places/gantries';
import { onBridge } from '../src/world/terrain';
import { townWeight } from '../src/world/towns';
import { tunnelCover } from '../src/world/tunnels';

describe('gantry signs', () => {
  const all = gantriesBetween(0, 60_000);
  it('span the highway only where it is wide and steady', () => {
    expect(all.length).toBeGreaterThanOrEqual(8);
    for (const g of all) {
      for (let d = -60; d <= 60; d += 10) {
        expect(laneCount(g.s + d)).toBeGreaterThan(1.98);
        expect(onBridge(g.s + d)).toBe(false);
      }
      expect(townWeight(g.s)).toBe(0);
      expect(tunnelCover(g.s)).toBe(0);
    }
  });

  it('stand well apart', () => {
    for (let i = 1; i < all.length; i++) expect(all[i]!.s - all[i - 1]!.s).toBeGreaterThan(250);
  });
});
