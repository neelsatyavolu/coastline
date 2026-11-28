import { describe, expect, it } from 'vitest';
import { MIRROR_ROAD, MIRROR_SKY, mirrorColours } from '../src/car/mirrorGlass';

describe('mirror glass', () => {
  // Two mirrors, one each side, at different heights: x, y, z per vertex.
  const positions = new Float32Array([
    -1, 0.9, 0, -1, 1.1, 0, // left: bottom, top
    1, 0.95, 0, 1, 1.05, 0, // right: bottom, top
  ]);
  const colours = mirrorColours(positions);
  const at = (i: number): number[] => Array.from(colours.slice(i * 3, i * 3 + 3), (v) => +v.toFixed(4));

  it('shows the sky at the top and the road at the bottom of each mirror', () => {
    expect(at(1)).toEqual(MIRROR_SKY);
    expect(at(0)).toEqual(MIRROR_ROAD);
    // The right mirror is shaded by its own height, not the left one's.
    expect(at(3)).toEqual(MIRROR_SKY);
    expect(at(2)).toEqual(MIRROR_ROAD);
  });

  it('is never black', () => {
    for (let i = 0; i < 4; i++) expect(Math.max(...at(i))).toBeGreaterThan(0.1);
  });
});
