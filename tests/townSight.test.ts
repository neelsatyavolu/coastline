import { describe, expect, it } from 'vitest';
import { clearFor, reaches, STRIDE, type Shape, type Step } from '../src/patrol/town/sight';

const car = { halfLength: 2.3, halfWidth: 0.95 };
/** Straight up the road: north is -z. */
const straight: Step[] = Array.from({ length: 40 }, (_, i) => ({ x: 0, z: -i * STRIDE, tx: 0, tz: -1 }));
const thing = (x: number, ahead: number, heading = 0): Shape => ({ ...car, x, z: -ahead, heading });

describe('what a town driver sees ahead', () => {
  it('measures a car by how it is turned', () => {
    expect(reaches(2.3, 0.95, 0)).toEqual({ along: 2.3, across: 0.95 });
    expect(reaches(2.3, 0.95, Math.PI / 2).across).toBeCloseTo(2.3);
  });

  it('finds the way clear until just short of a car in the lane', () => {
    expect(clearFor(straight, 0, 0, car, [], 0.35)).toBe(Infinity);
    const gap = clearFor(straight, 0, 0, car, [thing(0, 30)], 0.35);
    expect(gap).toBeGreaterThan(30 - 4.6 - STRIDE);
    expect(gap).toBeLessThan(30 - 4.6 + STRIDE);
  });

  it('is stopped by a car standing across from the next lane, which would be clear were it straight', () => {
    expect(clearFor(straight, 0, 0, car, [thing(2.8, 30)], 0.35)).toBe(Infinity);
    expect(clearFor(straight, 0, 0, car, [thing(2.8, 30, Math.PI / 2)], 0.35)).toBeLessThan(30);
  });

  it('gets by when it moves across early, and not when it is too close to', () => {
    expect(clearFor(straight, 0, -2.6, car, [thing(0, 30)], 0.35)).toBe(Infinity);
    expect(clearFor(straight, 0, -2.6, car, [thing(0, 7)], 0.35)).toBeLessThan(7);
  });

  it('sees round a corner', () => {
    const bend: Step[] = Array.from({ length: 40 }, (_, i) => i < 10 ? straight[i]!
      : { x: (i - 10) * STRIDE, z: -10 * STRIDE, tx: 1, tz: 0 });
    expect(clearFor(bend, 0, 0, car, [{ ...car, x: 20, z: -15, heading: Math.PI / 2 }], 0.35)).toBeLessThan(35);
    expect(clearFor(bend, 0, 0, car, [thing(0, 40)], 0.35)).toBe(Infinity);
  });
});
