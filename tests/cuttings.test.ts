import { describe, expect, it } from 'vitest';
import { roadY } from '../src/world/road';
import { CHUNK_LENGTH } from '../src/world/chunkTypes';
import { cutPoint } from '../src/world/geology/placeFaces';
import { siteInfluence } from '../src/world/sites';
import { createMeshX } from '../src/world/terrainMesh';
import { SHOULDER, cutHeight, terrainHeight } from '../src/world/terrain';

/** Distances down the road where the cut beside the inland shoulder is deep. */
function deepCuts(): number[] {
  const found: number[] = [];
  for (let s = 0; s < 60_000; s += 37) if (cutHeight(s) > 8) found.push(s);
  return found;
}

describe('road cuttings', () => {
  it('are cut into rising hillside, never a free-standing fin of rock', () => {
    const cuts = deepCuts();
    expect(cuts.length).toBeGreaterThan(20);
    for (const s of cuts) {
      const cut = cutHeight(s);
      const top = SHOULDER + 5.4 + cut * 0.5;
      const brink = terrainHeight(s, -top) - roadY(s);
      // Behind the face the ground carries on up the hill, unless a landmark levels it.
      if ([0, 20, 40, 60].some((d) => siteInfluence(s, -(top + d)).weight > 0)) continue;
      for (const d of [8, 20, 40]) {
        expect(terrainHeight(s, -(top + d)) - roadY(s)).toBeGreaterThan(brink - 2);
      }
      expect(terrainHeight(s, -(top + 60)) - roadY(s)).toBeGreaterThan(cut + 8);
    }
  });

  it('keep the face no steeper than the rock can hold', () => {
    for (const s of deepCuts().slice(0, 60)) {
      let steepest = 0;
      for (let d = SHOULDER + 3; d < SHOULDER + 30; d += 0.5) {
        steepest = Math.max(steepest, (terrainHeight(s, -(d + 0.5)) - terrainHeight(s, -d)) / 0.5);
      }
      expect(steepest).toBeLessThan(7);
    }
  });
});

describe('rock laid on road cuts', () => {
  it('follows the drawn, jutting face rather than the smooth ground beneath it', () => {
    let checked = 0;
    for (let s = 100; s < 30_000 && checked < 400; s += 53) {
      if (cutHeight(s) < 3) continue;
      const s0 = Math.floor(s / CHUNK_LENGTH) * CHUNK_LENGTH;
      const meshX = createMeshX(s0);
      for (const d of [4.2, 6, 8.5, 11]) {
        const [x] = cutPoint(s, d);
        expect(Math.abs(x - meshX(s, -(SHOULDER + d)))).toBeLessThan(0.35);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
});
