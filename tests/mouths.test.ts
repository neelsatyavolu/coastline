import { expect, it } from 'vitest';
import { mouthFinder } from '../src/patrol/town/mouths';

it('finds the same driveways as looking at every one', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const mouths = Array.from({ length: 400 }, () => [random() * 300 - 150, random() * 300 - 150] as const);
  const near = mouthFinder(mouths);
  const answers = Array.from({ length: 3000 }, () => {
    const x = random() * 320 - 160, z = random() * 320 - 160, reach = random() < 0.5 ? 3.5 : 4;
    const plain = mouths.some(([mx, mz]) => Math.abs(mx - x) < reach && Math.abs(mz - z) < reach);
    expect(near(x, z, reach)).toBe(plain);
    return plain;
  });
  expect(new Set(answers).size).toBe(2);
});
