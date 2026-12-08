import { describe, expect, it } from 'vitest';
import { carById } from '../src/car/catalog';
import { FINISH, GRID, PLAYER_SLOT, trackEdges } from '../src/race/course';
import { LEVELS, lapTime, levelFromQuery, raceLink, tuneFor, type Level } from '../src/race/level';
import { asRival, gridRacer, racerStep, type Rival } from '../src/race/racer';
import { COUNTDOWN, PLAYER, order, ordinal, startRace, stepRace } from '../src/race/standings';
import type { Vehicle } from '../src/traffic/sim/state';

const DT = 1 / 30;

/** Runs a field of four from the grid to the line with no player in the way; seconds each took. */
function runField(level: Level, car = 'jesko'): { times: number[]; minGap: number; offRoad: number } {
  const spec = carById(car).spec;
  const skills = [1.02, 1, 0.98, 0.96];
  let field: Vehicle[] = GRID.map((slot, i) => gridRacer(i + 1, i, slot.s, slot.u));
  const tunes = skills.map((k) => tuneFor(level, spec, k));
  const times: number[] = Array(field.length).fill(Infinity);
  let minGap = Infinity;
  let offRoad = 0;
  for (let t = 0; t < 900 && times.some((x) => x === Infinity); t += DT) {
    field = field.map((car, i) => {
      const others: Rival[] = field.filter((o) => o !== car).map(asRival);
      const next = racerStep(car, others, tunes[i]!, { dt: DT, sinceGo: t, playerLead: -1e4, finished: times[i]! < Infinity });
      if (next.s >= FINISH && times[i] === Infinity) times[i] = t;
      const { lo, hi } = trackEdges(next.s);
      if (next.u < lo - 0.01 || next.u > hi + 0.01) offRoad++;
      return next;
    });
    for (let a = 0; a < field.length; a++) {
      for (let b = a + 1; b < field.length; b++) {
        const A = field[a]!;
        const B = field[b]!;
        if (Math.abs(A.s - B.s) < 4.6) minGap = Math.min(minGap, Math.abs(A.u - B.u));
      }
    }
  }
  return { times, minGap, offRoad };
}

describe('race level', () => {
  it('reads the level from the address', () => {
    expect(levelFromQuery('?race=hard')).toBe('hard');
    expect(levelFromQuery('?race=bogus')).toBe('medium');
    expect(levelFromQuery('?car=gt3')).toBeNull();
    expect(raceLink('https://x.dev/?room=abc&conditions=dusk', 'insane')).toBe('https://x.dev/?conditions=dusk&race=insane');
  });

  it('makes each level faster and grippier than the last', () => {
    const spec = carById('gt3').spec;
    const tunes = LEVELS.map((l) => tuneFor(l, spec));
    for (let i = 1; i < tunes.length; i++) {
      expect(tunes[i]!.power).toBeGreaterThan(tunes[i - 1]!.power);
      expect(tunes[i]!.grip).toBeGreaterThan(tunes[i - 1]!.grip);
      expect(tunes[i]!.reaction).toBeLessThan(tunes[i - 1]!.reaction);
    }
  });

  it('writes times as m:ss.t', () => {
    expect(lapTime(0)).toBe('0:00.0');
    expect(lapTime(221.36)).toBe('3:41.4');
    expect(lapTime(59.96)).toBe('1:00.0');
  });
});

describe('race standings', () => {
  it('counts down, then times each car over the line', () => {
    let race = startRace();
    const at = (p: number, a: number) => [{ id: PLAYER, s: p }, { id: 1, s: a }];
    for (let t = 0; t < COUNTDOWN + 0.05; t += 0.1) race = stepRace(race, 0.1, at(0, 0), at(0, 0));
    expect(race.phase).toBe('racing');
    race = { ...race, time: 100 };
    race = stepRace(race, 1, at(FINISH - 10, FINISH - 30), at(FINISH + 10, FINISH - 10));
    expect(race.phase).toBe('finished');
    expect(race.finishers).toEqual([{ id: PLAYER, time: 100.5 }]);
    race = stepRace(race, 1, at(FINISH + 10, FINISH - 10), at(FINISH + 20, FINISH + 30));
    expect(race.finishers.map((f) => f.id)).toEqual([PLAYER, 1]);
    expect(race.finishers[1]!.time).toBeCloseTo(101.25);
  });

  it('orders those home first, then by distance', () => {
    const race = { ...startRace(), phase: 'racing' as const, finishers: [{ id: 3, time: 200 }] };
    expect(order(race, [{ id: 0, s: 500 }, { id: 1, s: 900 }, { id: 3, s: FINISH + 50 }])).toEqual([3, 1, 0]);
    expect([1, 2, 3, 4, 11, 22].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '22nd']);
  });
});

describe('race drivers', () => {
  it('lines up clear of the player', () => {
    for (const slot of GRID) {
      expect(Math.abs(slot.s - PLAYER_SLOT.s) > 5 || Math.abs(slot.u - PLAYER_SLOT.u) > 2.5).toBe(true);
    }
  });

  const results = Object.fromEntries(LEVELS.map((l) => [l, runField(l)])) as Record<Level, ReturnType<typeof runField>>;

  it.each(LEVELS)('%s: every car finishes, on the road and without driving through another', (level) => {
    const { times, minGap, offRoad } = results[level];
    expect(times.every(Number.isFinite)).toBe(true);
    expect(offRoad).toBe(0);
    expect(minGap).toBeGreaterThan(1);
  });

  it('runs harder levels faster', () => {
    const best = LEVELS.map((l) => Math.min(...results[l].times));
    for (let i = 1; i < best.length; i++) expect(best[i]!).toBeLessThan(best[i - 1]!);
    // A long race, but not an endless one.
    expect(best[0]!).toBeLessThan(420);
    expect(best[3]!).toBeGreaterThan(110);
  });

  it('waits for the green light and its own reaction', () => {
    const car = gridRacer(1, 0, 40, 1.9);
    const tune = tuneFor('easy', carById('gt3').spec);
    const held = racerStep(car, [], tune, { dt: DT, sinceGo: -1, playerLead: 0, finished: false });
    expect(held.v).toBe(0);
    const off = racerStep(car, [], tune, { dt: DT, sinceGo: tune.reaction + 0.1, playerLead: 0, finished: false });
    expect(off.v).toBeGreaterThan(0);
  });

  it('launches a front row side by side without either waiting for the other', () => {
    const tune = tuneFor('hard', carById('gt3').spec);
    let a = gridRacer(1, 0, 40, -1.9);
    let b = gridRacer(2, 1, 40, 1.9);
    for (let t = 0; t < 2; t += DT) {
      const frame = { dt: DT, sinceGo: t, playerLead: 0, finished: false };
      [a, b] = [racerStep(a, [asRival(b)], tune, frame), racerStep(b, [asRival(a)], tune, frame)];
    }
    expect(Math.min(a.v, b.v)).toBeGreaterThan(10);
    expect(Math.abs(a.v - b.v)).toBeLessThan(3);
  });

  it('pulls out to pass a slow car instead of queuing behind it', () => {
    const tune = tuneFor('hard', carById('gt3').spec);
    let car = { ...gridRacer(1, 0, 400, 0), v: 40 };
    let slow: Rival = { s: 430, u: 0, v: 10, halfLength: 2.3, halfWidth: 1 };
    for (let t = 0; t < 6; t += DT) {
      car = racerStep(car, [slow], tune, { dt: DT, sinceGo: 10, playerLead: 0, finished: false });
      slow = { ...slow, s: slow.s + slow.v * DT };
    }
    expect(car.s).toBeGreaterThan(slow.s + 5);
  });
});
