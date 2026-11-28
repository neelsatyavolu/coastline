import { describe, expect, it } from 'vitest';
import { HELI_SIGHT, HELI_SPEED, LOCK_RANGE, SEARCH_TIME, launchHeli, stepHeli, type Heli, type Target } from '../src/police/helicopter';
import { PINNED_RANGE } from '../src/police/pursuit';

const DT = 1 / 60;
/** A target driving straight up -z at `speed`, hidden between `from` and `to` seconds. */
const run = (speed: number, seconds: number, cover: [number, number] = [-1, -1]) => {
  const at = (t: number): Target => ({ x: 0, z: -speed * t, vx: 0, vz: -speed, hidden: t >= cover[0] && t < cover[1] });
  let heli: Heli = launchHeli(at(0), 0);
  const seen: boolean[] = [];
  for (let i = 0; i < seconds / DT; i++) {
    heli = stepHeli(heli, at(i * DT), DT);
    seen.push(heli.sees);
  }
  return { heli, seen, target: at(seconds) };
};

describe('helicopter', () => {
  it('reports the player beyond the pinned range, so it can never bust alone', () => {
    expect(HELI_SIGHT).toBeGreaterThan(PINNED_RANGE);
  });

  it('arrives and holds its light on a car at 50 m/s', () => {
    const { seen } = run(50, 60);
    expect(seen.slice(-60 * 20).every(Boolean)).toBe(true);
  });

  it('loses the player in a tunnel and searches before locking on again', () => {
    const { seen } = run(40, 70, [40, 48]);
    const at = (t: number): boolean => seen[Math.round(t / DT)]!;
    expect(at(39)).toBe(true);
    expect(at(44)).toBe(false);
    expect(at(48 + SEARCH_TIME - 0.5)).toBe(false);
    expect(at(48 + SEARCH_TIME + 1)).toBe(true);
  });

  it('is outrun by a car well above its top speed', () => {
    const { heli, target } = run(HELI_SPEED + 30, 60);
    expect(heli.sees).toBe(false);
    expect(Math.hypot(heli.x - target.x, heli.z - target.z)).toBeGreaterThan(LOCK_RANGE);
  });
});
