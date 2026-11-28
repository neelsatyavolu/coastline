import { describe, expect, it } from 'vitest';
import { bendNear } from '../src/world/bends';
import { laneCount } from '../src/world/lanes';
import { lateralX, roadCurvature, roadY } from '../src/world/road';
import { sunVisibility } from '../src/world/sunShadow';
import { SHOULDER, onBridge, terrainHeight } from '../src/world/terrain';
import { TUNNEL_APPROACH, tunnelAt, tunnelCover, tunnelsBetween } from '../src/world/tunnels';

const ALL = tunnelsBetween(0, 120_000);

describe('tunnels', () => {
  it('come every few miles and are a few hundred metres long', () => {
    expect(ALL.length).toBeGreaterThanOrEqual(15);
    for (const t of ALL) {
      expect(t.end - t.start).toBeGreaterThan(150);
      expect(t.end - t.start).toBeLessThan(400);
    }
  });

  it('report 0 outside, 1 deep inside and never anything else', () => {
    const t = ALL[0]!;
    expect(tunnelAt(t.start - 5)).toBe(0);
    expect(tunnelAt(t.end + 5)).toBe(0);
    expect(tunnelAt((t.start + t.end) / 2)).toBe(1);
    for (let s = t.start - 100; s < t.end + 100; s += 3) {
      const v = tunnelAt(s);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('keep one lane each way and no sharp bend through the bore and its cuttings', () => {
    for (const t of ALL) {
      expect(bendNear((t.start + t.end) / 2, (t.end - t.start) / 2 + TUNNEL_APPROACH)).toBe(false);
      for (let s = t.start - TUNNEL_APPROACH; s <= t.end + TUNNEL_APPROACH; s += 5) {
        expect(laneCount(s)).toBe(1);
        expect(onBridge(s)).toBe(false);
        expect(Math.abs(roadCurvature(s))).toBeLessThan(1 / 150);
      }
    }
  });

  it('run under high ground on both sides, and the sun never reaches the road inside', () => {
    const sun = [0.62, 0.22, -0.75] as const;
    for (const t of ALL.slice(0, 6)) {
      for (let s = t.start + 10; s < t.end - 10; s += 15) {
        expect(tunnelCover(s)).toBe(1);
        expect(terrainHeight(s, -(SHOULDER + 12)) - roadY(s)).toBeGreaterThan(9);
        expect(terrainHeight(s, SHOULDER + 5) - roadY(s)).toBeGreaterThan(9);
        expect(sunVisibility(lateralX(s, 2), roadY(s) + 0.1, -s, sun)).toBe(0);
      }
    }
  });
});
