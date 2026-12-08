/** A police PIT counts only as on a real road: front corner into the rear quarter, from behind. */
import { describe, expect, it } from 'vitest';
import { GT3 } from '../src/car/catalog/gt3';
import { spawn, type CarState } from '../src/car/physics';
import { pitsPlayer } from '../src/police/contact';
import { createUnit, unitBox } from '../src/police/driver';
import { overlap, playerBox } from '../src/traffic/sim/collision';
import { bendNear } from '../src/world/bends';
import { lateralX, roadHeading } from '../src/world/road';

function clearStretch(length: number, from = 3000): number {
  for (let s = from; s < from + 60000; s += 100) {
    let clear = true;
    for (let x = 0; x <= length && clear; x += 50) clear = !bendNear(s + x, 300);
    if (clear) return s;
  }
  throw new Error('no clear stretch');
}

const S = clearStretch(300) + 100;
const U = 1.9;
const player: CarState = { ...spawn(S), x: lateralX(S, U), z: -S, heading: roadHeading(S), vf: 27, vr: 0 };
/** A cruiser `along` metres up the road from the player and `across` to its right, its nose turned by `yaw`. */
const unit = (along: number, across: number, yaw: number, v = 28) => createUnit(1, 'cruiser', S + along, U + across, yaw, v, 0, 3);

/** The cars touch, so a false answer is the rule's and not a miss. */
const touching = (u: ReturnType<typeof unit>) => {
  expect(overlap(playerBox(GT3.spec, player), unitBox(u))).not.toBeNull();
  return u;
};

describe('a police PIT', () => {
  it('lands when a car from behind steers its nose into the rear quarter', () => {
    expect(pitsPlayer(GT3.spec, player, touching(unit(-3.6, 2.0, -0.2)))).toBe(true);
    expect(pitsPlayer(GT3.spec, player, touching(unit(-3.6, -2.0, 0.2)))).toBe(true);
  });

  it('does not land from a car level with the player or ahead of it', () => {
    expect(pitsPlayer(GT3.spec, player, touching(unit(0, 2.0, -0.2)))).toBe(false);
    expect(pitsPlayer(GT3.spec, player, touching(unit(1.5, 2.0, -0.2)))).toBe(false);
  });

  it('does not land from a car steering away, straight behind, or not touching', () => {
    expect(pitsPlayer(GT3.spec, player, touching(unit(-3.6, 1.6, 0.2)))).toBe(false);
    expect(pitsPlayer(GT3.spec, player, touching(unit(-4.4, 0, 0)))).toBe(false);
    expect(pitsPlayer(GT3.spec, player, unit(-3.6, 4, -0.2))).toBe(false);
  });
});
