import { describe, expect, it } from 'vitest';
import { bendNear } from '../src/world/bends';
import { CHUNK_LENGTH } from '../src/world/chunkTypes';
import { createKit } from '../src/world/landmarks/kit';
import { Layer } from '../src/world/landmarks/surfaces';
import { sceneCoords } from '../src/world/lanes';
import { townInChunk } from '../src/world/places/town';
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

describe('the petrol station forecourt', () => {
  /** How far each vertex of the asphalt and gravel round the station stands above the ground (m). */
  const standing = (town: (typeof ALL)[number]): number[] => {
    const centre = town.start + 35;
    const s0 = Math.floor(centre / CHUNK_LENGTH) * CHUNK_LENGTH;
    const kit = createKit();
    townInChunk(kit, town, s0);
    const geometry = kit.build();
    const position = geometry.getAttribute('position');
    const surf = geometry.getAttribute('surf');
    const heights: number[] = [];
    for (let i = 0; i < position.count; i++) {
      if (surf.getX(i) % 16 !== Layer.gravel) continue;
      const { s, u } = sceneCoords(position.getX(i), position.getZ(i) - s0);
      if (Math.abs(s - centre) < 32) heights.push(position.getY(i) - terrainHeight(s, u));
    }
    return heights;
  };

  it('lies on the ground, never standing proud of it, with its edges dug in', () => {
    for (const town of ALL) {
      const heights = standing(town);
      expect(heights.length).toBeGreaterThan(100);
      expect(Math.max(...heights), `town at ${town.start}`).toBeLessThan(0.12);
      expect(Math.min(...heights), 'no deep slab').toBeGreaterThan(-0.3);
      expect(heights.filter((h) => h < -0.02).length, 'a rim below the grass').toBeGreaterThan(20);
    }
  });
});
