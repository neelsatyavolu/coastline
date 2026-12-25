import { expect, it } from 'vitest';
import { createPin, PINNED } from '../src/patrol/pinned';

const DT = 1 / 60;
/** Seconds until the suspect gives up, or null within `limit`. */
const until = (limit: number, at: (t: number) => { x: number; gap: number }): number | null => {
  const pin = createPin();
  for (let t = 0; t < limit; t += DT) {
    const { x, gap } = at(t);
    if (pin.step({ x, z: 0 }, gap, DT)) return t;
  }
  return null;
};

it('ends a chase in which the suspect only rocks to and fro in front of the cruiser', () => {
  expect(until(60, (t) => ({ x: 2 * Math.sin(t), gap: 6 }))).toBeCloseTo(PINNED, 0);
});

it('leaves alone a suspect who is getting away, however slowly, or whom the cruiser is not next to', () => {
  expect(until(60, (t) => ({ x: 2 * t, gap: 6 }))).toBeNull();
  expect(until(60, (t) => ({ x: 2 * Math.sin(t), gap: 30 }))).toBeNull();
});

it('starts again once the cruiser has backed off', () => {
  expect(until(60, (t) => ({ x: 0, gap: t > 5 && t < 6 ? 20 : 6 }))).toBeGreaterThan(PINNED + 5);
});
