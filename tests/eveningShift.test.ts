import { beforeEach, expect, it, vi } from 'vitest';
import { hourOf } from '../src/patrol/evening';
import { NO_TALLY } from '../src/patrol/shift';
import { lens } from '../src/world/conditions/lens';
import { createTurn } from '../src/world/conditions/turn';

beforeEach(() => { lens.uExposure.value = 1; });
const closed = { name: '', outcome: 'caught', lines: [], points: 0, tally: NO_TALLY } as const;

it('goes from golden hour to night over the five calls, between one and the next', () => {
  expect([1, 2, 3, 4, 5].map((number) => hourOf({ number, closed: null }))).toEqual(['golden', 'golden', 'dusk', 'dusk', 'night']);
  expect(hourOf({ number: 2, closed })).toBe('dusk');
  expect(hourOf({ number: 5, closed })).toBe('night');
});

it('changes the hour only once the picture is dark, then comes back to the new exposure', () => {
  const apply = vi.fn(() => {
    expect(lens.uExposure.value).toBeLessThan(0.05);
    lens.uExposure.value = 1.8;
  });
  const turn = createTurn(apply, 'golden');
  for (let i = 0; i < 300; i++) turn.step(1 / 60, 'dusk');
  expect(apply).toHaveBeenCalledTimes(1);
  expect(lens.uExposure.value).toBe(1.8);
});

it('brightens again when the hour is wanted no longer, and does nothing when nothing changes', () => {
  const apply = vi.fn();
  const turn = createTurn(apply, 'golden');
  turn.step(1 / 60, 'golden');
  for (let i = 0; i < 10; i++) turn.step(1 / 60, 'dusk');
  expect(lens.uExposure.value).toBeLessThan(1);
  for (let i = 0; i < 60; i++) turn.step(1 / 60, 'golden');
  expect(lens.uExposure.value).toBe(1);
  expect(apply).not.toHaveBeenCalled();
});

it('drops the darkness at once for a photograph', () => {
  const turn = createTurn(vi.fn(), 'golden');
  for (let i = 0; i < 20; i++) turn.step(1 / 60, 'dusk');
  expect(lens.uExposure.value).toBeLessThan(0.7);
  turn.settle();
  expect(lens.uExposure.value).toBe(1);
});
