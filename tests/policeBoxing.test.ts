/** The police actually get a box shut: every car driving itself against a still or slowing player. */
import { describe, expect, it } from 'vitest';
import { landLimit } from '../src/car/barriers';
import { boxedIn, closedSides } from '../src/police/box';
import { chaseStep, createUnit, unitBox, type Unit } from '../src/police/driver';
import { assignPlaces } from '../src/police/places';
import { fleetFor, kindFor, type Level } from '../src/police/tiers';
import { overlap } from '../src/traffic/sim/collision';
import type { Player } from '../src/traffic/sim/state';
import { bendNear } from '../src/world/bends';
import { barrierSea } from '../src/world/lanes';

const DT = 1 / 120;

function clearStretch(length: number, from = 3000): number {
  for (let s = from; s < from + 60000; s += 100) {
    let clear = true;
    for (let x = 0; x <= length && clear; x += 50) clear = !bendNear(s + x, 300);
    if (clear) return s;
  }
  throw new Error('no clear stretch');
}

/** Units arriving from behind a player at rest at `u`; seconds until the box is shut, or Infinity. */
function shutAfter(level: Level, u: number, seconds = 45, oncoming: readonly number[] = []): number {
  const s = clearStretch(900) + 500;
  const quarry: Player = { s, u, vs: 0, halfLength: 2.3, halfWidth: 1 };
  let units: readonly Unit[] = Array.from({ length: fleetFor(level).cars }, (_, i) => (oncoming.includes(i)
    ? createUnit(i + 1, kindFor(i, level, () => true), s + 260 + i * 25, -1.9, Math.PI, 26, i, level)
    : createUnit(i + 1, kindFor(i, level, () => true), s - 180 - i * 25, i % 2 ? 1.9 : 5.4, 0, 30, i, level)));
  let held = 0;
  for (let step = 0; step < seconds / DT; step++) {
    if (step % 60 === 0) units = assignPlaces(units, quarry);
    const before = units;
    units = before.map((unit) => chaseStep(unit, quarry, [], DT, before));
    held = boxedIn(closedSides(quarry, units)) ? held + DT : 0;
    if (held >= 3) return step * DT;
  }
  return Infinity;
}

describe('boxing in', () => {
  const s = clearStretch(900) + 500;
  const middle = (landLimit(s) + barrierSea(s)) / 2;

  it.each([2, 3, 4, 5] as const)('shuts all four sides in the open road at level %i', (level) => {
    expect(shutAfter(level, middle)).toBeLessThan(45);
  });

  it.each([1, 3, 5] as const)('shuts the box against a barrier at level %i', (level) => {
    expect(shutAfter(level, barrierSea(s) - 1.4)).toBeLessThan(45);
  });

  it.each([[[0]], [[2, 3]], [[1, 3]], [[0, 1, 2, 3]]])('shuts the box with cars %j arriving from ahead', (oncoming) => {
    expect(shutAfter(3, middle, 60, oncoming)).toBeLessThan(60);
  });

  it('never parks two units inside each other', () => {
    const quarry: Player = { s, u: middle, vs: 0, halfLength: 2.3, halfWidth: 1 };
    let units: readonly Unit[] = [0, 1, 2, 3, 4, 5].map((i) => createUnit(i + 1, 'jesko', s - 150 - i * 20, 1.9, 0, 30, i, 5));
    let worst = 0;
    for (let step = 0; step < 30 / DT; step++) {
      if (step % 60 === 0) units = assignPlaces(units, quarry);
      const before = units;
      units = before.map((unit) => chaseStep(unit, quarry, [], DT, before));
      for (let i = 0; i < units.length; i++) {
        for (let j = i + 1; j < units.length; j++) worst = Math.max(worst, overlap(unitBox(units[i]!), unitBox(units[j]!))?.depth ?? 0);
      }
    }
    expect(worst).toBeLessThan(0.25);
  });
});
