import { describe, expect, it } from 'vitest';
import { engineSmoke } from '../src/car/effects';

describe('smoke from a worn engine', () => {
  it('starts as steam once a car is well worn, and thickens to black', () => {
    expect(engineSmoke(0.3).rate).toBe(0);
    expect(engineSmoke(0.45)).toMatchObject({ black: 0 });
    expect(engineSmoke(0.45).rate).toBeGreaterThan(5);
    expect(engineSmoke(0.95).black).toBe(1);
    expect(engineSmoke(1).rate).toBeGreaterThan(engineSmoke(0.5).rate);
  });
});
