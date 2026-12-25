import { describe, expect, it } from 'vitest';
import { nearestLamps } from '../src/patrol/town/streetLights';

describe('lamps whose pools of light meet', () => {
  it('finds the four nearest, in pool radii, and leaves out those too far to matter', () => {
    const [first, , far] = nearestLamps([{ x: 0, z: 0 }, { x: 28, z: 0 }, { x: 500, z: 500 }, { x: 0, z: -14 }, { x: 0, z: 60 }]);
    expect(first!.slice(0, 4)).toEqual([0, -0.5, 1, 0]);
    expect(first!.slice(4)).toEqual([1000, 1000, 1000, 1000]);
    expect(far!.every((v) => v === 1000)).toBe(true);
  });
});
