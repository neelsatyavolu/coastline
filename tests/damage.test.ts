import { describe, expect, it } from 'vitest';
import { GT3 } from '../src/car/catalog/gt3';
import {
  FULL_SPEED, NO_DAMAGE, addDamage, createDamageKeeper, sideOf, type Bump, type Side,
} from '../src/car/damage/state';
import { crackLevel, smokeFrom } from '../src/car/damage/visuals';
import { NO_CONTROLS, spawn, type CarState, type Settings } from '../src/car/physics';
import type { GameEvent } from '../src/game/events';
import type { Feature } from '../src/game/feature';
import { STEP, createSimulation } from '../src/game/simulation';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { collide } from '../src/traffic/sim/collision';
import type { Vehicle } from '../src/traffic/sim/state';
import { lateralX } from '../src/world/road';

describe('addDamage', () => {
  it('does nothing under 4 m/s', () => {
    for (const speed of [0, 2, 3.99, 4, -20, Number.NaN]) {
      expect(addDamage(NO_DAMAGE, 'front', speed)).toBe(NO_DAMAGE);
    }
    expect(addDamage(NO_DAMAGE, 'front', 4.5).front).toBeGreaterThan(0);
  });

  it('fills a panel at 35 m/s', () => {
    expect(addDamage(NO_DAMAGE, 'rear', FULL_SPEED).rear).toBe(1);
    expect(addDamage(NO_DAMAGE, 'rear', 34.9).rear).toBeLessThan(1);
    expect(addDamage(NO_DAMAGE, 'rear', 19.5).rear).toBeCloseTo(0.5);
    expect(addDamage(NO_DAMAGE, 'rear', 90).rear).toBe(1);
  });

  it('adds up on one panel, to the full and no further', () => {
    let damage = addDamage(NO_DAMAGE, 'left', 19.5);
    damage = addDamage(damage, 'left', 19.5);
    damage = addDamage(damage, 'left', 19.5);
    expect(damage).toEqual({ front: 0, rear: 0, left: 1, right: 0 });
  });

  it('leaves the damage it was given alone', () => {
    const before = addDamage(NO_DAMAGE, 'right', 10);
    const kept = { ...before };
    addDamage(before, 'right', 30);
    expect(before).toEqual(kept);
    expect(NO_DAMAGE).toEqual({ front: 0, rear: 0, left: 0, right: 0 });
  });
});

describe('sideOf', () => {
  it('names the panel facing what was hit', () => {
    // Heading 0 faces -Z, with +X to the right.
    expect(sideOf(0, 0, -1)).toBe('front');
    expect(sideOf(0, 0, 1)).toBe('rear');
    expect(sideOf(0, 1, 0)).toBe('right');
    expect(sideOf(0, -1, 0)).toBe('left');
    expect(sideOf(Math.PI / 2, 1, 0)).toBe('front');
    expect(sideOf(Math.PI / 2, 0, 1)).toBe('right');
  });
});

const bump = (speed: number, side: Side = 'front'): Bump => ({ side, speed });

describe('damage keeper', () => {
  const step = (keeper: ReturnType<typeof createDamageKeeper>, bumps: readonly Bump[], seconds = 0.05,
    happened: readonly GameEvent[] = [], selfDriving = false) => keeper.step(bumps, happened, seconds, selfDriving);

  it('counts one contact once, however many steps report it', () => {
    const keeper = createDamageKeeper();
    step(keeper, [bump(19.5)]);
    step(keeper, [bump(19.5)]);
    step(keeper, [bump(12)]);
    expect(keeper.damage.front).toBeCloseTo(0.5);
    // A harder second blow in the same contact adds only the difference.
    step(keeper, [bump(FULL_SPEED)]);
    expect(keeper.damage.front).toBeCloseTo(1);
  });

  it('counts again once the contact is over, and each side apart', () => {
    const keeper = createDamageKeeper();
    step(keeper, [bump(10), bump(10, 'left')]);
    for (let i = 0; i < 20; i++) step(keeper, []);
    step(keeper, [bump(10)]);
    expect(keeper.damage.front).toBeCloseTo(2 * 6 / 31);
    expect(keeper.damage.left).toBeCloseTo(6 / 31);
  });

  it('takes no damage while the car drives itself or the game is paused', () => {
    const keeper = createDamageKeeper();
    step(keeper, [bump(30)], 0.05, [], true);
    step(keeper, [bump(30)], 0);
    expect(keeper.damage).toBe(NO_DAMAGE);
  });

  it('repairs when no chase is on', () => {
    const keeper = createDamageKeeper();
    expect(keeper.repair()).toBe('none');
    step(keeper, [bump(30)]);
    expect(keeper.repair()).toBe('repaired');
    expect(keeper.damage).toBe(NO_DAMAGE);
  });

  it('will not repair during a chase, until it ends either way', () => {
    for (const end of [{ type: 'escaped', seconds: 30, level: 1 }, { type: 'busted' }] as const) {
      const keeper = createDamageKeeper();
      step(keeper, [bump(30)], 0.05, [{ type: 'wanted', level: 1 }]);
      expect(keeper.repair()).toBe('chase');
      expect(keeper.damage.front).toBeGreaterThan(0);
      step(keeper, [], 0.05, [end]);
      expect(keeper.repair()).toBe('repaired');
    }
  });

  it('takes none while damage is switched off, and clears what was there, even in a chase', () => {
    const keeper = createDamageKeeper();
    step(keeper, [bump(30)], 0.05, [{ type: 'wanted', level: 1 }]);
    keeper.setEnabled(false);
    expect(keeper.damage).toBe(NO_DAMAGE);
    step(keeper, [bump(FULL_SPEED)]);
    expect(keeper.damage).toBe(NO_DAMAGE);
    expect(keeper.repair()).toBe('none');
    // A new drive does not switch it back on.
    keeper.reset();
    step(keeper, [bump(FULL_SPEED)]);
    expect(keeper.damage).toBe(NO_DAMAGE);
  });

  it('takes damage again once switched back on, and remembers a chase begun while off', () => {
    const keeper = createDamageKeeper();
    keeper.setEnabled(false);
    step(keeper, [bump(30)], 0.05, [{ type: 'wanted', level: 1 }]);
    keeper.setEnabled(true);
    expect(keeper.damage).toBe(NO_DAMAGE);
    // The contact seen while off does not count against the next one.
    step(keeper, [bump(19.5)]);
    expect(keeper.damage.front).toBeCloseTo(0.5);
    expect(keeper.repair()).toBe('chase');
  });

  it('starts afresh', () => {
    const keeper = createDamageKeeper();
    step(keeper, [bump(30)], 0.05, [{ type: 'wanted', level: 2 }]);
    keeper.reset();
    expect(keeper.damage).toBe(NO_DAMAGE);
    expect(keeper.repair()).toBe('none');
    step(keeper, [bump(30)]);
    expect(keeper.repair()).toBe('repaired');
  });
});

describe('what shows', () => {
  it('smokes only from panels over 0.6', () => {
    expect(smokeFrom({ front: 0.6, rear: 0.2, left: 0, right: 0 })).toEqual([]);
    expect(smokeFrom({ front: 0.61, rear: 0, left: 0, right: 1 }).map((s) => s.side)).toEqual(['front', 'right']);
  });

  it('cracks the windscreen after a heavy blow to the front', () => {
    expect(crackLevel({ ...NO_DAMAGE, rear: 1, left: 1, right: 1 })).toBe(0);
    expect(crackLevel({ ...NO_DAMAGE, front: 0.3 })).toBe(0);
    expect(crackLevel({ ...NO_DAMAGE, front: 0.5 })).toBeGreaterThan(0);
    expect(crackLevel({ ...NO_DAMAGE, front: 1 })).toBe(1);
  });
});

const settings: Settings = { spec: GT3.spec, assist: 'off', transmission: 'auto' };
const random = createRandom(3);
/** Collects every bump over `seconds` of driving. */
const bumps = (features: readonly Feature[], seconds: number, from = 200): Bump[] => {
  const simulation = createSimulation(from, features);
  const all: Bump[] = [];
  for (let t = 0; t < seconds; t += STEP) all.push(...(simulation.advance(STEP, NO_CONTROLS, settings, false).bumps ?? []));
  return all;
};
/** Changes the car on the first physics step. */
const shove = (change: (car: CarState) => CarState): Feature => {
  let done = false;
  return {
    collide(car) {
      if (done) return null;
      done = true;
      return { car: change(car), impact: 0 };
    },
  };
};
/** One other vehicle that the player can run into. */
const obstacle = (start: Vehicle): Feature => {
  let other = start;
  return {
    collide(car, dt, spec) {
      other = { ...other, s: other.s + other.v * dt };
      const hit = collide(spec, car, other);
      if (!hit) return null;
      other = hit.vehicle;
      return { car: hit.player, impact: hit.closing };
    },
  };
};

describe('impacts from the simulation', () => {
  it('reports a car ahead on the front, with the closing speed', () => {
    const other = { ...createVehicle(1, 1, 215, random, [], 0), u: 1.9, v: 0 };
    const hits = bumps([shove((car) => ({ ...car, vf: 25 })), obstacle(other)], 1);
    expect(hits[0]!.side).toBe('front');
    expect(hits[0]!.speed).toBeGreaterThan(15);
  });

  it('reports being run into from behind on the rear', () => {
    const other = { ...createVehicle(2, 1, 190, random, [], 0), u: 1.9, v: 20 };
    const hits = bumps([obstacle(other)], 1);
    expect(hits[0]!.side).toBe('rear');
  });

  it('reports the sea barrier on the right, and the land barrier on the left', () => {
    for (const [u, vr, side] of [[5.2, 14, 'right'], [-6, -14, 'left']] as const) {
      const hits = bumps([shove((car) => ({ ...spawn(200, u), x: lateralX(200, u), heading: car.heading, vf: 15, vr }))], 1.5);
      expect(hits.find((h) => h.speed > 4)?.side).toBe(side);
    }
  });

  it('reports a barrier met nose first on the front', () => {
    const nose = shove((car) => ({ ...spawn(200, 3), x: lateralX(200, 3), heading: car.heading + 1.3, vf: 18 }));
    expect(bumps([nose], 1).find((h) => h.speed > 4)?.side).toBe('front');
  });
});
