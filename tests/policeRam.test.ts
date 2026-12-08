import { describe, expect, it } from 'vitest';
import { GT3 } from '../src/car/catalog/gt3';
import { spawn } from '../src/car/physics';
import { createEventBus } from '../src/game/events';
import { createUnit, type Unit } from '../src/police/driver';
import { ramSpot, ramStep, spent } from '../src/police/ram';
import { performanceOf, rammersFor } from '../src/police/tiers';
import { createSquad } from '../src/police/units';
import { createRandom } from '../src/traffic/sim/spawn';
import type { Player } from '../src/traffic/sim/state';
import { bendNear } from '../src/world/bends';

const DT = 1 / 120;
const can = performanceOf(GT3.spec);
const player = (s: number, u: number, vs: number): Player => ({ s, u, vs, halfLength: 2.3, halfWidth: 1 });

function clearStretch(length: number, from = 3000): number {
  for (let s = from; s < from + 60000; s += 100) {
    let clear = true;
    for (let x = 0; x <= length && clear; x += 50) clear = !bendNear(s + x, 300);
    if (clear) return s;
  }
  throw new Error('no clear stretch');
}

/** A rammer `ahead` metres up the road from a player at s0, facing back at them. */
const rammer = (s0: number, ahead: number, u: number, level = 3): Unit =>
  createUnit(7, 'emira', s0 + ahead, u, Math.PI, 25, 0, level, 'ram');

describe('how many rammers', () => {
  it('sends none at level 1 and more at every level above', () => {
    const counts = ([1, 2, 3, 4, 5] as const).map((level) => rammersFor(level, 0).count);
    expect(counts[0]).toBe(0);
    for (let i = 2; i < counts.length; i++) expect(counts[i]!).toBeGreaterThan(counts[i - 1]!);
  });

  it('keeps growing at level 5 the longer the player stays free, up to a limit', () => {
    const early = rammersFor(5, 240);
    const later = rammersFor(5, 300);
    expect(later.count).toBeGreaterThan(early.count);
    expect(later.every).toBeLessThan(early.every);
    expect(rammersFor(5, 3600).count).toBe(24);
    expect(rammersFor(4, 3600)).toEqual(rammersFor(4, 0));
  });
});

describe('a rammer', () => {
  it('joins far up the road in the player\'s lanes, facing back at them', () => {
    const s0 = clearStretch(1200);
    const spot = ramSpot(player(s0, 1.9, 40), createRandom(3), () => true, [], []);
    expect(spot).not.toBeNull();
    expect(spot!.s - s0).toBeGreaterThan(300);
    expect(spot!.u).toBeGreaterThan(0);
    expect(Math.cos(spot!.yaw)).toBeLessThan(0);
  });

  it('drives at the player and lines up on their lane', () => {
    const s0 = clearStretch(1200);
    let unit = rammer(s0, 400, 5.4);
    let quarry = player(s0, 1.9, 30);
    for (let i = 0; i < 10 / DT; i++) {
      unit = ramStep(unit, quarry, [], DT, can);
      quarry = { ...quarry, s: quarry.s + 30 * DT };
      if (unit.s - quarry.s < 20) break;
    }
    expect(unit.s - quarry.s).toBeLessThan(40);
    expect(Math.abs(unit.u - quarry.u)).toBeLessThan(0.6);
    expect(spent(unit, quarry)).toBe(false);
  });

  it('holds off to the far side while chasing cars are on the player', () => {
    const s0 = clearStretch(1200);
    let unit = rammer(s0, 200, 1.9);
    let quarry = player(s0, 1.9, 30);
    for (let i = 0; i < 3 / DT; i++) {
      const box = createUnit(1, 'emira', quarry.s - 8, 1.9, 0, 30, 0, 3);
      unit = ramStep(unit, quarry, [], DT, can, [box]);
      quarry = { ...quarry, s: quarry.s + 30 * DT };
      if (unit.s - quarry.s < 15) break;
    }
    expect(Math.abs(unit.u - quarry.u)).toBeGreaterThan(2.5);
  });

  it('is spent once the player is behind it', () => {
    const s0 = clearStretch(300);
    expect(spent(rammer(s0, -10, 1.9), player(s0, 1.9, 30))).toBe(true);
    expect(spent(rammer(s0, 50, 1.9), player(s0, 1.9, 30))).toBe(false);
  });

  it('stops the player in a head-on hit, and raises nothing', () => {
    const bus = createEventBus();
    const squad = createSquad(bus);
    const s0 = clearStretch(300);
    let car = { ...spawn(s0), vf: 35 };
    squad.place([{ ...rammer(s0, 5.5, 1.9, 4), v: 35 }]);
    let impact = 0;
    for (let i = 0; i < 6; i++) {
      const hit = squad.step(car, DT, GT3.spec, []);
      if (hit) {
        car = hit.car;
        impact = Math.max(impact, hit.impact);
      }
    }
    expect(car.vf).toBeLessThan(10);
    expect(impact).toBeGreaterThan(30);
    expect(bus.drain().filter((e) => e.type === 'crash' || e.type === 'pit')).toEqual([]);
  });
});
