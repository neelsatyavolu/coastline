import { describe, expect, it } from 'vitest';
import { KIND_TIER, UNIT_PERFORMANCE, fleetFor, kindFor } from '../src/police/tiers';

const LEVELS = [1, 2, 3, 4, 5] as const;
const everything = () => true;

describe('police tiers', () => {
  it('sends 3, 5, 6, 8 and 10 cars', () => {
    expect(LEVELS.map((level) => fleetFor(level).cars)).toEqual([3, 5, 6, 8, 10]);
    expect(fleetFor(0).cars).toBe(0);
  });

  it('gets faster, stronger and quicker to send help at every step up', () => {
    const best = LEVELS.map((level) => UNIT_PERFORMANCE[fleetFor(level).kinds.at(-1)!]);
    for (let i = 1; i < best.length; i++) {
      expect(best[i]!.topSpeed).toBeGreaterThan(best[i - 1]!.topSpeed);
      expect(best[i]!.accel).toBeGreaterThan(best[i - 1]!.accel);
      expect(best[i]!.grip).toBeGreaterThanOrEqual(best[i - 1]!.grip);
      expect(fleetFor(LEVELS[i]!).spawnEvery).toBeLessThanOrEqual(fleetFor(LEVELS[i - 1]!).spawnEvery);
    }
    expect(Math.round(best[0]!.topSpeed * 3.6)).toBe(200);
    expect(Math.round(best[4]!.topSpeed * 3.6)).toBe(450);
  });

  it('mixes cruisers and SUVs at level 2 and sends one interceptor kind from level 3', () => {
    const at = (level: 1 | 2 | 3 | 4 | 5) => new Set([0, 1, 2, 3, 4, 5].map((slot) => kindFor(slot, level, everything)));
    expect(at(1)).toEqual(new Set(['cruiser']));
    expect(at(2)).toEqual(new Set(['cruiser', 'suv']));
    expect(at(3)).toEqual(new Set(['emira']));
    expect(at(4)).toEqual(new Set(['765lt']));
    expect(at(5)).toEqual(new Set(['jesko']));
  });

  it('sends the tier below while a model is still loading', () => {
    const noJesko = (kind: string) => kind !== 'jesko';
    expect(kindFor(0, 5, noJesko)).toBe('765lt');
    expect(kindFor(0, 5, (kind) => kind === 'cruiser' || kind === 'suv')).toMatch(/cruiser|suv/);
    expect(KIND_TIER.jesko).toBe(5);
  });
});
