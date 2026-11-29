import { describe, expect, it } from 'vitest';
import { carById } from '../src/car/catalog';
import { spawn } from '../src/car/physics';
import { bump, changeIn, shove, MAX_SHOVE } from '../src/net/contact';
import { joinSpot, JOIN_ROOM } from '../src/net/join';

const spec = carById('gt3').spec;
const at = (z: number, vf: number) => ({ ...spawn(0), x: 0, z, heading: 0, vf });

describe('two players touching', () => {
  it('does nothing when apart', () => {
    expect(bump(spec, at(0, 30), spec, at(-20, 0))).toBeNull();
  });

  it('slows the car that rams and speeds the one rammed, by the same amount', () => {
    // Heading 0 drives towards -z, so the car at -z is in front.
    const gap = spec.halfLength * 2 - 0.2;
    const rear = at(0, 30);
    const front = at(-gap, 10);
    const mine = bump(spec, rear, spec, front)!;
    const theirs = bump(spec, front, spec, rear)!;
    expect(mine.closing).toBeCloseTo(20, 1);
    expect(mine.car.vf).toBeLessThan(25);
    // Hard hits crumple more than they bounce.
    expect(theirs.car.vf - mine.car.vf).toBeLessThan(20 * 0.15);
    expect(theirs.car.vf).toBeGreaterThan(15);
    expect(30 - mine.car.vf).toBeCloseTo(theirs.car.vf - 10, 1);
    // Both give ground, in opposite directions.
    expect(mine.car.z).toBeGreaterThan(rear.z);
    expect(theirs.car.z).toBeLessThan(front.z);
  });

  it('predicts what the other car does, for drawing it at once', () => {
    const hit = bump(spec, at(0, 30), spec, at(-spec.halfLength * 2 + 0.2, 10))!;
    expect(hit.other.vf).toBeGreaterThan(15);
    expect(hit.other.z).toBeLessThan(0);
    // The change in the other car's speed along the world axes.
    expect(hit.push.dvz).toBeLessThan(-5);
  });

  it('measures what a hit did to a car, so a better answer can replace it', () => {
    const before = at(0, 30);
    expect(changeIn(before, { ...before, vf: 20, yawRate: 0.5 })).toEqual({ dvx: 0, dvz: 10, dyaw: 0.5 });
  });

  it('applies a shove the other player saw, within limits', () => {
    const car = shove(at(0, 10), { dvx: 3, dvz: 0, dyaw: 0.4 });
    expect(car.vr).toBeCloseTo(3, 5);
    expect(car.vf).toBeCloseTo(10, 5);
    // Moved a hair along the push, which says which side was struck.
    expect(car.x).toBeGreaterThan(0);
    const wild = shove(at(0, 0), { dvx: 0, dvz: -500, dyaw: 50 });
    expect(wild.vf).toBeCloseTo(MAX_SHOVE, 5);
    expect(Math.abs(wild.yawRate)).toBeLessThanOrEqual(2.6);
  });
});

describe('where a player joins', () => {
  it('starts apart from the others when nobody is driving', () => {
    expect(Math.abs(joinSpot([], 1) - joinSpot([], 2))).toBeGreaterThanOrEqual(JOIN_ROOM);
  });

  it('is just behind a friend, never on top of anyone', () => {
    const spot = joinSpot([5000, 4990], 3);
    expect(Math.abs(spot - 5000)).toBeLessThan(40);
    for (const other of [5000, 4990]) expect(Math.abs(spot - other)).toBeGreaterThanOrEqual(JOIN_ROOM);
  });

  it('goes ahead of a friend at the very start of the road', () => {
    expect(joinSpot([6], 2)).toBeGreaterThanOrEqual(6 + JOIN_ROOM);
  });
});
