import { describe, expect, it } from 'vitest';
import { bendNear } from '../src/world/bends';
import { roadY } from '../src/world/road';
import { SHOULDER, coastShape, cutHeight, onBridge, terrainHeight } from '../src/world/terrain';
import { TOWN_FRINGE, builtUp, townsBetween } from '../src/world/towns';
import { tunnelCover } from '../src/world/tunnels';

const ALL = townsBetween(0, 100_000);

describe('towns', () => {
  it('come along every few miles, a petrol station first', () => {
    expect(ALL.length).toBeGreaterThanOrEqual(10);
    for (const t of ALL) {
      expect(t.streetStart).toBeGreaterThan(t.start + 60);
      expect(t.end - t.streetStart).toBeGreaterThan(200);
    }
  });

  it('stand clear of bridges, tunnels and sharp bends', () => {
    for (const t of ALL) {
      expect(bendNear((t.start + t.end) / 2, (t.end - t.start) / 2 + TOWN_FRINGE)).toBe(false);
      for (let s = t.start - TOWN_FRINGE; s < t.end + TOWN_FRINGE; s += 10) {
        expect(onBridge(s)).toBe(false);
        expect(tunnelCover(s)).toBe(0);
      }
    }
  });

  it('sit on level ground beside the road with no rock cut, and room on the seaward shelf', () => {
    for (const t of ALL) {
      for (let s = t.start; s < t.end; s += 9) {
        expect(cutHeight(s)).toBe(0);
        expect(coastShape(s).bluff).toBeGreaterThan(16);
        for (const v of [-9, -16, -25, -35, 9, 12]) {
          expect(Math.abs(terrainHeight(s, v) - roadY(s))).toBeLessThan(0.6);
        }
        expect(builtUp(s, -20)).toBe(true);
        expect(builtUp(s, -SHOULDER + 1)).toBe(false);
      }
    }
  });
});
