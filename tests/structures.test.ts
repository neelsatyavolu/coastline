import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH } from '../src/world/chunkTypes';
import { WALL_PIER_REACH, railedAt, wallCovers } from '../src/world/landmarks/roadside/schedule';
import { roadY } from '../src/world/road';
import { archDrop, archSpring, buildStructures } from '../src/world/structures';
import { bridgeInCell, terrainHeight } from '../src/world/terrain';

describe('bridge arches', () => {
  it('spring from the canyon wall, landing on ground at both ends', () => {
    for (let cell = 0; cell < 40; cell++) {
      const bridge = bridgeInCell(cell);
      for (const side of [-1, 1] as const) {
        const spring = archSpring(bridge, side);
        const s = bridge.centre + side * spring.offset;
        const foot = roadY(s) + spring.drop;
        const ground = Math.max(terrainHeight(s, -4.2), terrainHeight(s, 4.4));
        // The rib is 1.15 m deep: its top shows above the ground, its underside is buried.
        expect(foot).toBeGreaterThan(ground);
        expect(foot - 1.15).toBeLessThan(ground);
        expect(archDrop(bridge, spring, s)).toBeCloseTo(spring.drop, 6);
        // Nowhere short of the springing does the arch dive underground.
        for (let d = 0; d < spring.offset - 2; d += 1) {
          const at = bridge.centre + side * d;
          const top = roadY(at) + archDrop(bridge, spring, at);
          expect(top).toBeGreaterThan(Math.min(terrainHeight(at, -4.2), terrainHeight(at, 4.4)));
        }
      }
    }
  });
});

describe('steel rail beside the stone parapet', () => {
  it('stops at the end pier instead of running into the wall', () => {
    let joints = 0;
    for (let s = 0; s < 30_000; s += 0.1) {
      if (!railedAt(s)) continue;
      expect(wallCovers(s - WALL_PIER_REACH + 0.01) || wallCovers(s + WALL_PIER_REACH - 0.01)).toBe(false);
      if (wallCovers(s + WALL_PIER_REACH + 0.2)) joints++;
    }
    expect(joints).toBeGreaterThan(3);
  });

  it('builds no rail vertex inside a wall', () => {
    for (let index = 0; index < 60; index++) {
      const { steel } = buildStructures(index * CHUNK_LENGTH, 0);
      if (!steel) continue;
      for (let i = 2; i < steel.position.length; i += 3) {
        const s = index * CHUNK_LENGTH - steel.position[i]!;
        expect(wallCovers(s)).toBe(false);
      }
    }
  });
});
