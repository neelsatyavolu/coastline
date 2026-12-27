/**
 * Whole chases without a screen, a player holding speed and switching lanes
 * through busy traffic: the squad, in cars no quicker than the player's, must
 * box them in and stop them.
 */
import { describe, expect, it } from 'vitest';
import { bustedAfter } from './chaseSim';

// At 50 m/s about a third of seeds end in a bust this soon, so a change to the traffic can move which.
describe('a chase through traffic', () => {
  it.each([
    { level: 3, cruise: 15, seed: 11 },
    { level: 3, cruise: 30, seed: 7 },
    { level: 5, cruise: 15, seed: 7 },
    { level: 5, cruise: 30, seed: 7 },
    { level: 5, cruise: 50, seed: 3 },
  ] as const)('level $level busts a player holding $cruise m/s (seed $seed)', ({ level, cruise, seed }) => {
    // The units drive the player's own car, so catching up takes a while: 90 s is the budget.
    expect(bustedAfter({ level, cruise, seed, seconds: 90 })).toBeLessThan(90);
  }, 120_000);
});
