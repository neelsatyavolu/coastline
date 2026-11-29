import { describe, expect, it } from 'vitest';
import { occlusionOf } from '../scripts/assets/car/occlusion.mjs';

/** A square from `a`, spanned by `u` and `v`, as two triangles. */
function square(a: number[], u: number[], v: number[]): number[] {
  const at = (s: number, t: number) => a.map((x, i) => x + u[i]! * s + v[i]! * t);
  return [at(0, 0), at(1, 0), at(1, 1), at(0, 0), at(1, 1), at(0, 1)].flat();
}

describe('baked occlusion', () => {
  // A floor with a wall standing on it along x = 0.
  const triangles = new Float32Array([
    ...square([-0.5, 0, -0.5], [1, 0, 0], [0, 0, 1]),
    ...square([0, 0, -0.5], [0, 0.5, 0], [0, 0, 1]),
  ]);
  const shade = (x: number): number => occlusionOf(
    triangles, new Float32Array([x, 0, 0]), new Float32Array([0, 1, 0]),
    { distance: 0.2, voxel: 0.008, floor: 0.3 },
  )[0]!;

  it('leaves open surface as it was', () => {
    expect(shade(0.35)).toBeGreaterThan(0.97);
  });

  it('darkens the corner where the floor meets the wall', () => {
    expect(shade(0.02)).toBeLessThan(0.75);
    expect(shade(0.02)).toBeLessThan(shade(0.1));
  });

  it('never goes below the floor value', () => {
    expect(shade(0.02)).toBeGreaterThanOrEqual(0.3);
  });
});
