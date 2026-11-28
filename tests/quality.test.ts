import { describe, expect, it } from 'vitest';
import { PROFILES, createGovernor } from '../src/render/quality';

const FAST = 1 / 120;

const run = (governor: ReturnType<typeof createGovernor>, frames: number, seconds: (i: number) => number): void => {
  for (let i = 0; i < frames; i++) governor.sample(seconds(i));
};

describe('the resolution governor', () => {
  it('keeps full resolution through the odd hitch', () => {
    const governor = createGovernor(PROFILES.auto);
    run(governor, 450, (i) => (i % 45 === 10 || i % 45 === 30 ? 0.12 : FAST));
    expect(governor.scale).toBe(1);
  });

  it('lowers the resolution when frames are slow throughout', () => {
    const governor = createGovernor(PROFILES.auto);
    run(governor, 45, () => FAST);
    run(governor, 225, () => FAST * 1.5);
    expect(governor.scale).toBeLessThan(0.9);
  });

  it('ignores stalls such as a hidden tab', () => {
    const governor = createGovernor(PROFILES.auto);
    run(governor, 45, () => FAST);
    run(governor, 100, () => 2);
    expect(governor.scale).toBe(1);
  });
});

describe('the lightest profile', () => {
  it('still smooths edges, while drawing far fewer pixels than the others', () => {
    expect(PROFILES.low.samples).toBeGreaterThanOrEqual(4);
    expect(PROFILES.low.maxScale).toBeLessThanOrEqual(0.7);
  });
});
