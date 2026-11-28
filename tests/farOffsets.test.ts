import { describe, expect, it } from 'vitest';
import {
  STRETCH_FULL, STRETCH_NONE, lateralX, roadSlopeX, roadX, toRoadCoords,
} from '../src/world/road';

const OFFSETS = [-2400, -900, -300, -161, -120, -61, -20, -3, 0, 4, 18, 59, 75, 130, 160, 400, 1500, 3000];

describe('offsets far from the road', () => {
  it('stretch with the heading near the road, as before', () => {
    for (let s = 0; s < 200_000; s += 997) {
      const h = Math.hypot(1, roadSlopeX(s));
      for (const u of [-STRETCH_FULL, -9, 0, 6.7, STRETCH_FULL]) expect(lateralX(s, u)).toBeCloseTo(roadX(s) + u * h, 9);
    }
  });

  it('shift distant land no more than a fixed amount wherever the road swings', () => {
    let worst = 0;
    for (let s = 0; s < 200_000; s += 97) {
      const h = Math.hypot(1, roadSlopeX(s));
      for (const u of [-3000, -800, 800, 3000]) {
        const shift = Math.abs(lateralX(s, u) - roadX(s) - u);
        worst = Math.max(worst, shift);
        expect(shift).toBeLessThanOrEqual((h - 1) * (STRETCH_FULL + STRETCH_NONE) / 2 + 1e-6);
      }
    }
    // Was (1/cos - 1) times the offset: about 270 m at 400 m out.
    expect(worst).toBeLessThan(80);
  });

  it('map back exactly, and never fold', () => {
    for (let s = 0; s < 200_000; s += 211) {
      let before = -Infinity;
      for (const u of OFFSETS) {
        const x = lateralX(s, u);
        expect(x).toBeGreaterThan(before);
        before = x;
        expect(toRoadCoords(x, -s).u).toBeCloseTo(u, 6);
      }
      // No crease: the stretch per metre changes smoothly through the easing.
      for (const u of [STRETCH_FULL, STRETCH_NONE]) {
        const left = lateralX(s, u) - lateralX(s, u - 0.01);
        const right = lateralX(s, u + 0.01) - lateralX(s, u);
        expect(Math.abs(left - right)).toBeLessThan(1e-3);
      }
    }
  });
});
