import { describe, expect, it } from 'vitest';
import { SegmentIndex, town } from '../src/patrol/town/layout';
import { projectSegment } from '../src/patrol/town/path';

/** The plain way: every segment of every road. */
function slowly(x: number, z: number, reach: number) {
  let best = { road: -1, distance: Infinity, s: 0 };
  for (const road of town().roads) {
    for (let k = 0; k < road.path.cum.length - 1; k++) {
      const hit = projectSegment(road.path, k, x, z);
      if (hit.distance < best.distance) best = { road: road.id, distance: hit.distance, s: hit.s };
    }
  }
  return best.distance <= reach ? best : null;
}

describe('the road index', () => {
  const paths = town().roads.map((road) => road.path);
  const coarse = new SegmentIndex(paths, 40);
  const fine = new SegmentIndex(paths, 16, 14);
  for (const road of town().roads) { coarse.add(road.id); fine.add(road.id); }

  it('finds the same nearest road as looking at all of them, in big cells or small', () => {
    let found = 0;
    for (let n = 0; n < 1500; n++) {
      // Spread over the town, half of them close to a road.
      const road = town().roads[(n * 37) % paths.length]!.path;
      const at = 2 * ((n * 13) % road.cum.length);
      const spread = n % 2 ? 40 : 300;
      const x = road.points[at]! + Math.sin(n * 12.9898) * spread, z = road.points[at + 1]! + Math.sin(n * 78.233) * spread;
      const right = slowly(x, z, 14);
      for (const index of [coarse, fine]) {
        const hit = index.nearest(x, z, 14);
        expect(hit === null).toBe(right === null);
        if (hit && right) expect(hit.distance).toBeCloseTo(right.distance, 6);
      }
      if (right) found++;
    }
    expect(found).toBeGreaterThan(200);
  });
});
