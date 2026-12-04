import { describe, expect, it } from 'vitest';
import { landLimit } from '../src/car/barriers';
import { boxedIn, closedSides } from '../src/police/box';
import { UNIT_SIZE, createUnit, type Unit } from '../src/police/driver';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import type { Player, Vehicle } from '../src/traffic/sim/state';
import { barrierSea } from '../src/world/lanes';

const S = 6000;
const middle = (landLimit(S) + barrierSea(S)) / 2;
const player = (u = middle): Player => ({ s: S, u, vs: 0, halfLength: 2.3, halfWidth: 1 });
const at = (id: number, ds: number, du: number, u = middle): Unit => createUnit(id, 'cruiser', S + ds, u + du, 0, 0, 0, 2);

const front = at(1, 6, 0);
const back = at(2, -6, 0);
const right = at(3, 0, 2.8);
const left = at(4, 0, -2.8);

describe('closedSides', () => {
  it('is open all round with nobody there', () => {
    expect(closedSides(player(), [])).toEqual({ front: false, back: false, left: false, right: false });
  });

  it('shuts each side with a car on it', () => {
    expect(closedSides(player(), [front])).toMatchObject({ front: true, back: false, left: false, right: false });
    expect(closedSides(player(), [back])).toMatchObject({ back: true, front: false });
    expect(closedSides(player(), [right])).toMatchObject({ right: true, left: false });
    expect(closedSides(player(), [left])).toMatchObject({ left: true, right: false });
    expect(boxedIn(closedSides(player(), [front, back, left, right]))).toBe(true);
  });

  it('is not shut by cars too far off to block the way', () => {
    const far = [at(1, 14, 0), at(2, -14, 0), at(3, 0, 6), at(4, 0, -6)];
    expect(closedSides(player(), far)).toEqual({ front: false, back: false, left: false, right: false });
  });

  it('counts a barrier as a side, never as front or back', () => {
    const against = barrierSea(S) - 1.4;
    expect(closedSides(player(against), [])).toEqual({ front: false, back: false, left: false, right: true });
    const three = [at(1, 6, 0, against), at(2, -6, 0, against), at(4, 0, -2.8, against)];
    expect(boxedIn(closedSides(player(against), three))).toBe(true);
    expect(boxedIn(closedSides(player(against), three.slice(1)))).toBe(false);
  });

  it('ignores cars that have given up', () => {
    const gone = { ...front, role: 'leave' as const };
    expect(closedSides(player(), [gone]).front).toBe(false);
  });

  it('names the sides as seen from a car facing down the road', () => {
    expect(closedSides(player(), [front], -1)).toMatchObject({ back: true, front: false });
    expect(closedSides(player(), [right], -1)).toMatchObject({ left: true, right: false });
    expect(boxedIn(closedSides(player(), [front, back, left, right], -1))).toBe(true);
  });

  it('counts a stopped vehicle beside the player as that side, and nose to tail as that end', () => {
    const beside = (ds: number, du: number, v = 0): Vehicle =>
      ({ ...createVehicle(3, -1, S + ds, createRandom(3), [], 0), u: middle + du, v });
    expect(closedSides(player(), [], 1, [beside(-3, -3.8)])).toMatchObject({ left: true, front: false, back: false });
    expect(closedSides(player(), [], 1, [beside(-3, -3.8, 6)]).left).toBe(false);
    expect(closedSides(player(), [], 1, [beside(-3, -5.4)]).left).toBe(false);
    expect(closedSides(player(), [], 1, [beside(7, 0), beside(-7, 0)])).toMatchObject({ front: true, back: true });
    expect(closedSides(player(), [], 1, [beside(10, 0), beside(-10, 0)])).toMatchObject({ front: false, back: false });
    expect(closedSides(player(), [], 1, [beside(7, 0, 6)]).front).toBe(false);
  });

  it('counts a police car pressed against the player\'s side as that side, not an end', () => {
    expect(closedSides(player(), [at(2, 0.5, 2.0)])).toMatchObject({ right: true, front: false, back: false });
  });

  it('measures from the car sizes', () => {
    const reach = 2.3 + UNIT_SIZE.cruiser.halfLength;
    expect(closedSides(player(), [at(1, reach + 3, 0)]).front).toBe(true);
    expect(closedSides(player(), [at(1, reach + 4.5, 0)]).front).toBe(false);
  });
});
