import { describe, expect, it } from 'vitest';
import { GT3 } from '../src/car/catalog/gt3';
import { ACHIEVEMENTS, bestFigures, carRecords, tally } from '../src/challenges/achievements';
import { createDirector, panelFor, type DirectorFrame } from '../src/challenges/director';
import { createScorekeeper } from '../src/challenges/keeper';
import {
  COUNTDOWN, RACE_LENGTH, REVERSE_LIMIT, beside, startRace, stepRace, type Race, type RaceInput,
} from '../src/challenges/race';
import { RIVAL_KIND, parkedRival, rivalSpot, rivalStep, type Quarry } from '../src/challenges/rival';
import { NO_SCORE, scoreStep } from '../src/challenges/score';
import { NO_WATCH, TRAP_SPACING, stepTrap, trapAt, type TrapWatch } from '../src/challenges/speedTrap';
import { createProgressStore } from '../src/challenges/store';
import { createInput, type Action } from '../src/core/input';
import { DEFAULT_PROGRESS, type Progress } from '../src/game/progress';
import { overlap, vehicleBox } from '../src/traffic/sim/collision';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import type { Direction, Vehicle } from '../src/traffic/sim/state';
import { bendsBetween } from '../src/world/bends';
import { barrierLand, barrierSea, laneCentre } from '../src/world/lanes';
import { roadCurvature } from '../src/world/road';
import { onBridge } from '../src/world/terrain';
import { inTunnel } from '../src/world/tunnels';

describe('speed trap placing', () => {
  it('stands about every 4 km, in the open', () => {
    expect(trapAt(0)).toBeGreaterThan(500);
    for (let i = 0; i < 40; i++) {
      const s = trapAt(i);
      expect(trapAt(i + 1) - s).toBeGreaterThan(TRAP_SPACING - 900);
      expect(trapAt(i + 1) - s).toBeLessThan(TRAP_SPACING + 900);
      expect(inTunnel(s)).toBe(false);
      expect(onBridge(s)).toBe(false);
    }
  });

  it('keeps the rivals clear of the traps', () => {
    for (let n = 0; n < 30; n++) {
      const s = rivalSpot(n);
      expect(rivalSpot(n + 1) - s).toBeGreaterThan(5000);
      expect(rivalSpot(n + 1) - s).toBeLessThan(7000);
      expect(inTunnel(s)).toBe(false);
      expect(onBridge(s)).toBe(false);
      for (let i = 0; i < 50; i++) expect(Math.abs(trapAt(i) - s)).toBeGreaterThan(100);
    }
  });
});

/** Drives through a list of positions and collects the speeds the trap reports. */
const through = (positions: readonly number[], selfDriving = false, from: TrapWatch = NO_WATCH) => {
  let watch = from;
  const results: number[] = [];
  for (const s of positions) {
    const step = stepTrap(watch, { s, speed: 55, selfDriving });
    watch = step.watch;
    if (step.speed !== null) results.push(step.speed);
  }
  return { watch, results };
};
const span = (a: number, b: number, step = 1.5): number[] =>
  Array.from({ length: Math.floor(Math.abs(b - a) / step) + 1 }, (_, i) => a + Math.sign(b - a) * i * step);

describe('speed trap', () => {
  const at = trapAt(2);

  it('gives one result for each pass', () => {
    expect(through(span(at - 60, at + 60)).results).toEqual([55]);
    // Rocking over the line is the same pass.
    expect(through([...span(at - 30, at + 5), ...span(at + 5, at - 8), ...span(at - 8, at + 30)]).results).toEqual([55]);
    // Going well back and through again is another.
    expect(through([...span(at - 30, at + 30), ...span(at + 30, at - 150), ...span(at - 150, at + 30)]).results).toEqual([55, 55]);
  });

  it('works for every trap in turn', () => {
    expect(through(span(trapAt(0) - 20, trapAt(2) + 20, 8)).results).toHaveLength(3);
  });

  it('ignores a car put down past it, or driving back down the road', () => {
    expect(through([at - 400, at + 20, at + 22]).results).toEqual([]);
    expect(through(span(at + 40, at - 40)).results).toEqual([]);
  });

  it('records nothing for the self-driving car, and uses the pass up', () => {
    const auto = through(span(at - 40, at - 1), false);
    const passed = through(span(at - 1, at + 5), true, auto.watch);
    expect(passed.results).toEqual([]);
    expect(through([...span(at + 5, at - 5), ...span(at - 5, at + 20)], false, passed.watch).results).toEqual([]);
  });
});

const input = (more: Partial<RaceInput> = {}): RaceInput =>
  ({ dt: 0.1, playerS: 1000, rivalS: 1000, busted: false, selfDriving: false, ...more });
/** A race past its countdown, from a standstill at 1000 m. */
const underway = (): Race => {
  let race = startRace(1000, 1000);
  for (let i = 0; i < 40 && race.phase === 'countdown'; i++) race = stepRace(race, input()).race!;
  return race;
};

describe('race', () => {
  it('starts only from a standstill beside the rival', () => {
    const rival = { s: 500, u: 5 };
    const player = { s: 497, u: 1.9, speed: 0.4, forward: true };
    expect(beside(player, rival)).toBe(true);
    expect(beside({ ...player, speed: 3 }, rival)).toBe(false);
    expect(beside({ ...player, s: 485 }, rival)).toBe(false);
    expect(beside({ ...player, u: -1.9 }, rival)).toBe(false);
    expect(beside({ ...player, forward: false }, rival)).toBe(false);
  });

  it('counts down three seconds, not while paused, then runs 3 km', () => {
    let race = startRace(1000, 1002);
    expect(race).toMatchObject({ phase: 'countdown', count: COUNTDOWN, finish: 1002 + RACE_LENGTH });
    expect(stepRace(race, input({ dt: 0 })).race).toBe(race);
    for (let i = 0; i < 29; i++) race = stepRace(race, input()).race!;
    expect(race.phase).toBe('countdown');
    race = stepRace(race, input()).race!;
    expect(race.phase).toBe('racing');
  });

  it('is won by reaching the finish first', () => {
    const race = underway();
    const step = stepRace(race, input({ playerS: race.finish + 0.5, rivalS: race.finish - 20 }));
    expect(step).toMatchObject({ race: null, outcome: 'won' });
  });

  it('is lost when the rival gets there first', () => {
    const race = underway();
    expect(stepRace(race, input({ playerS: race.finish - 20, rivalS: race.finish })))
      .toMatchObject({ race: null, outcome: 'lost' });
  });

  it('gives a dead heat to whoever is further across', () => {
    const race = underway();
    expect(stepRace(race, input({ playerS: race.finish + 2, rivalS: race.finish + 1 })).outcome).toBe('won');
    expect(stepRace(race, input({ playerS: race.finish + 1, rivalS: race.finish + 2 })).outcome).toBe('lost');
  });

  it('is cancelled by being busted, even on the line', () => {
    const race = underway();
    expect(stepRace(race, input({ busted: true, playerS: race.finish + 1 })))
      .toMatchObject({ race: null, outcome: 'cancelled', reason: 'busted' });
    expect(stepRace(startRace(1000, 1000), input({ busted: true })).outcome).toBe('cancelled');
  });

  it('is cancelled by reversing 200 m, not less', () => {
    let race = underway();
    race = stepRace(race, input({ playerS: 1600 })).race!;
    expect(stepRace(race, input({ playerS: 1600 - REVERSE_LIMIT + 1 })).race).not.toBeNull();
    expect(stepRace(race, input({ playerS: 1600 - REVERSE_LIMIT })))
      .toMatchObject({ outcome: 'cancelled', reason: 'reversed' });
  });

  it('is cancelled by moving off early, or handing the car over', () => {
    expect(stepRace(startRace(1000, 1000), input({ playerS: 1004 }))).toMatchObject({ outcome: 'cancelled', reason: 'jumped' });
    expect(stepRace(underway(), input({ selfDriving: true }))).toMatchObject({ outcome: 'cancelled', reason: 'autopilot' });
  });

  it('pays 1000 points for a win and nothing otherwise', () => {
    const won = scoreStep(NO_SCORE, [{ type: 'race', outcome: 'won' }], 0.05);
    expect(won.awards).toEqual([{ label: 'Race won', points: 1000 }]);
    for (const outcome of ['lost', 'cancelled'] as const) {
      expect(scoreStep(NO_SCORE, [{ type: 'race', outcome }], 0.05).awards).toEqual([]);
    }
  });
});

const random = createRandom(11);
const vehicle = (id: number, s: number, u: number, dir: Direction = 1, v = 0): Vehicle =>
  ({ ...createVehicle(id, dir, s, random, [], 0), u, v, bias: 0 });
const FAR_OFF: Quarry = { s: -1000, u: 1.9, v: 0 };
/** Runs the rival for `seconds`, moving the traffic along its lanes. */
const drive = (
  rival: Vehicle, seconds: number, traffic: readonly Vehicle[] = [], quarry: (r: Vehicle) => Quarry = () => FAR_OFF,
  watch: (r: Vehicle, others: readonly Vehicle[]) => void = () => {},
) => {
  let car = rival;
  let others = traffic;
  const dt = 1 / 30;
  for (let t = 0; t < seconds; t += dt) {
    car = rivalStep(car, quarry(car), others, dt);
    others = others.map((o) => ({ ...o, s: o.s + o.v * o.dir * dt }));
    watch(car, others);
  }
  return car;
};
const hits = (rival: Vehicle, others: readonly Vehicle[]): number =>
  others.filter((o) => overlap(vehicleBox(rival), vehicleBox(o))).length;

describe('rival', () => {
  it('waits on the shoulder, clear of the lanes', () => {
    const rival = parkedRival(rivalSpot(0));
    expect(rival).toMatchObject({ kind: RIVAL_KIND, v: 0, dir: 1 });
    expect(rival.u - 1).toBeGreaterThan(laneCentre(0) + 1.5);
    expect(rival.u + 1).toBeLessThan(barrierSea(rival.s));
  });

  it('covers the sprint at a pace that can be beaten, inside the barriers', () => {
    for (const n of [0, 1, 3]) {
      const start = parkedRival(rivalSpot(n));
      let time = 0;
      let finished = 0;
      drive(start, 120, [], () => FAR_OFF, (r) => {
        time += 1 / 30;
        if (!finished && r.s >= start.s + RACE_LENGTH) finished = time;
        expect(r.u).toBeLessThan(barrierSea(r.s));
        expect(r.u).toBeGreaterThan(barrierLand(r.s));
      });
      expect(finished).toBeGreaterThan(50);
      expect(finished).toBeLessThan(105);
    }
  });

  it('slows for a sharp bend', () => {
    const bend = bendsBetween(0, 40_000)[0]!;
    let slowest = Infinity;
    let hardest = 0;
    drive({ ...parkedRival(bend.start - 500), u: laneCentre(0), v: 50 }, 30, [], () => FAR_OFF, (r) => {
      if (r.s < bend.start || r.s > bend.end) return;
      slowest = Math.min(slowest, r.v);
      hardest = Math.max(hardest, r.v ** 2 * Math.abs(roadCurvature(r.s)));
    });
    expect(slowest).toBeLessThan(25);
    // Never cornering harder than a good car can.
    expect(hardest).toBeLessThan(12);
  });

  it('goes round a slow car when the other lane is clear', () => {
    const slow = vehicle(1, 260, laneCentre(0), 1, 10);
    let touched = 0;
    const end = drive({ ...parkedRival(150), u: laneCentre(0), v: 35 }, 12, [slow], () => FAR_OFF, (r, o) => { touched += hits(r, o); });
    expect(touched).toBe(0);
    expect(end.s).toBeGreaterThan(260 + 120 + 40);
    expect(end.u).toBeGreaterThan(0);
  });

  it('queues behind it when the shoulder is taken and traffic is coming', () => {
    const slow = vehicle(1, 200, laneCentre(0), 1, 12);
    const parked = Array.from({ length: 12 }, (_, i) => vehicle(30 + i, 190 + i * 12, 5.1, 1, 0));
    const wall = Array.from({ length: 14 }, (_, i) => vehicle(2 + i, 230 + i * 45, -laneCentre(0), -1, 22));
    let touched = 0;
    const end = drive({ ...parkedRival(150), u: laneCentre(0), v: 30 }, 4, [slow, ...parked, ...wall], () => FAR_OFF,
      (r, o) => { touched += hits(r, o); });
    expect(touched).toBe(0);
    expect(end.s).toBeLessThan(200 + 12 * 4);
    expect(end.v).toBeLessThan(20);
  });

  it('gets by on the shoulder when only the other side is busy', () => {
    const slow = vehicle(1, 230, laneCentre(0), 1, 10);
    const wall = Array.from({ length: 14 }, (_, i) => vehicle(2 + i, 260 + i * 45, -laneCentre(0), -1, 22));
    let touched = 0;
    const end = drive({ ...parkedRival(120), u: laneCentre(0), v: 30 }, 12, [slow, ...wall], () => FAR_OFF,
      (r, o) => { touched += hits(r, o); });
    expect(touched).toBe(0);
    expect(end.s).toBeGreaterThan(230 + 120 + 30);
  });

  it('does not drive into the player', () => {
    const player = vehicle(99, 180, laneCentre(0), 1, 0);
    let touched = 0;
    drive({ ...parkedRival(120), u: laneCentre(0), v: 30 }, 10, [], () => ({ s: 180, u: laneCentre(0), v: 0 }),
      (r) => { touched += hits(r, [player]); });
    expect(touched).toBe(0);
  });

  it('eases off far ahead and pushes on far behind', () => {
    const run = (gap: number) => drive({ ...parkedRival(100), u: laneCentre(0), v: 30 }, 8, [], (r) => ({ s: r.s - gap, u: -1.9, v: 30 }));
    expect(run(400).s).toBeLessThan(run(0).s - 5);
    expect(run(-400).s).toBeGreaterThan(run(0).s + 5);
  });
});

describe('director', () => {
  const spot = rivalSpot(0);
  const frame = (more: Partial<DirectorFrame> = {}): DirectorFrame => ({
    dt: 0.05, s: spot - 2, u: 1.9, speed: 0, forward: true, selfDriving: false, busted: false, around: [], ...more,
  });
  const run = (director: ReturnType<typeof createDirector>, seconds: number, more: Partial<DirectorFrame> = {}) => {
    const events = [];
    for (let t = 0; t < seconds - 1e-9; t += 0.05) events.push(...director.step(frame(more)));
    return events;
  };

  it('puts a rival out as the player comes near and asks for Enter beside it', () => {
    const director = createDirector();
    director.step(frame({ s: spot - 2000 }));
    expect(director.rival).toBeNull();
    director.step(frame({ s: spot - 120, speed: 20 }));
    expect(director.rival?.s).toBe(spot);
    expect(panelFor(director, 'mph')?.title).toBe('Rival ahead');
    director.step(frame());
    expect(panelFor(director, 'mph')?.title).toBe('Press Enter or B to race');
  });

  it('starts on Enter only beside it, with the player at the wheel', () => {
    for (const more of [{ s: spot - 60 }, { speed: 10 }, { selfDriving: true }]) {
      const director = createDirector();
      director.step(frame(more));
      director.interact();
      director.step(frame(more));
      expect(director.race).toBeNull();
    }
    const director = createDirector();
    director.step(frame());
    director.interact();
    director.step(frame());
    expect(director.race?.phase).toBe('countdown');
    expect(panelFor(director, 'mph')?.title).toBe('3');
  });

  it('forgets an Enter pressed while paused', () => {
    const director = createDirector();
    director.step(frame());
    director.interact();
    director.step(frame({ dt: 0 }));
    director.step(frame());
    expect(director.race).toBeNull();
  });

  const begin = () => {
    const director = createDirector();
    director.step(frame());
    director.interact();
    director.step(frame());
    run(director, COUNTDOWN + 0.1);
    expect(director.race?.phase).toBe('racing');
    return director;
  };

  it('reports a loss once when the player stays put', () => {
    const director = begin();
    const events = run(director, 130);
    expect(events).toEqual([{ type: 'race', outcome: 'lost' }]);
    expect(director.race).toBeNull();
  });

  it('reports a win once when the player gets there first', () => {
    const director = begin();
    const finish = director.race!.finish;
    const events = [...director.step(frame({ s: finish + 1, speed: 60 })), ...run(director, 2, { s: finish + 40 })];
    expect(events).toEqual([{ type: 'race', outcome: 'won' }]);
    expect(panelFor(director, 'mph')?.title).not.toBe('Press Enter or B to race');
  });

  it('reports a cancel once for a busting, and says why', () => {
    const director = begin();
    expect(director.step(frame({ busted: true }))).toEqual([{ type: 'race', outcome: 'cancelled' }]);
    expect(panelFor(director, 'mph')).toMatchObject({ title: 'Race cancelled', detail: 'You were busted' });
    expect(run(director, 1)).toEqual([]);
  });

  it('shows the distance left and the gap in the chosen units', () => {
    const director = begin();
    expect(panelFor(director, 'kmh')?.title).toBe('Go');
    run(director, 1.5);
    expect(panelFor(director, 'kmh')?.title).toBe('3.0 km to go');
    expect(panelFor(director, 'mph')?.title).toBe('1.9 mi to go');
  });

  it('counts the last stretch down in feet or metres', () => {
    const director = begin();
    run(director, 1.5);
    const finish = director.race!.finish;
    director.step(frame({ s: finish - 150, speed: 60 }));
    expect(panelFor(director, 'kmh')?.title).toBe('150 m to go');
    expect(panelFor(director, 'mph')?.title).toBe('490 ft to go');
  });

  it('offers the same rival again after a jumped start, not after a race', () => {
    const director = createDirector();
    director.step(frame());
    director.interact();
    director.step(frame());
    expect(director.step(frame({ s: spot + 3, speed: 5 }))).toEqual([{ type: 'race', outcome: 'cancelled' }]);
    run(director, 6);
    expect(director.rival?.s).toBe(spot);
    director.interact();
    director.step(frame());
    expect(director.race?.phase).toBe('countdown');

    const raced = begin();
    raced.step(frame({ busted: true }));
    run(raced, 6, { s: spot + 900 });
    run(raced, 1);
    expect(raced.rival).toBeNull();
  });
});

describe('records', () => {
  it('keeps the best trap speed for each car', () => {
    const drive = { speed: 0, dt: 0.05, combo: 0 } as const;
    let stats = tally({}, [{ type: 'speedTrap', speed: 50 }], { ...drive, carId: 'gt3' });
    stats = tally(stats, [{ type: 'speedTrap', speed: 40 }], { ...drive, carId: 'gt3' });
    stats = tally(stats, [{ type: 'speedTrap', speed: 70 }], { ...drive, carId: 'w1' });
    stats = tally(stats, [{ type: 'race', outcome: 'won' }, { type: 'race', outcome: 'lost' }], { ...drive, carId: 'w1' });
    expect(stats).toMatchObject({ 'trap.gt3': 50, 'trap.w1': 70, 'traps.count': 3, 'race.count': 2, 'race.wins': 1 });
    const progress: Progress = { ...DEFAULT_PROGRESS, best: stats };
    expect(carRecords(progress, 'gt3').trap).toBe(50);
    const figures = Object.fromEntries(bestFigures(progress, 'mph').map((f) => [f.label, f.value]));
    expect(figures['Fastest speed trap']).toBe('157 mph');
    expect(figures['Races won']).toBe('1');
    expect(ACHIEVEMENTS.length).toBeGreaterThanOrEqual(25);
  });

  it('announces a trap speed against the best for that car', () => {
    let saved: Progress = { ...DEFAULT_PROGRESS, achievements: ['trap-1', 'trap-100'] };
    const keeper = createScorekeeper(createProgressStore(() => saved, (p) => { saved = p; }));
    const pass = (speed: number, selfDriving = false) => keeper.step({
      dt: 0.05, happened: [{ type: 'speedTrap', speed }], selfDriving, speed: 0, carId: GT3.spec.id, units: 'mph',
    });
    expect(pass(50)[0]).toMatchObject({ kind: 'note', title: 'Speed trap 112 mph', detail: 'Your best in this car' });
    expect(pass(40)[0]).toMatchObject({ title: 'Speed trap 89 mph', detail: 'Best 112 mph' });
    expect(pass(80, true)).toEqual([]);
    expect(saved.best['trap.gt3']).toBe(50);
  });
});

describe('Enter', () => {
  /** A page with just enough of a window for the keyboard. */
  const keyboard = () => {
    const listeners = new Map<string, (event: unknown) => void>();
    Object.assign(globalThis, { addEventListener: (name: string, fn: (event: unknown) => void) => listeners.set(name, fn) });
    const actions: Action[] = [];
    const input = createInput({ addEventListener: () => {} } as unknown as HTMLElement, {
      action: (a) => actions.push(a), look: () => {}, zoom: () => {},
    });
    const press = (target: unknown = null) => {
      let prevented = false;
      listeners.get('keydown')!({
        code: 'Enter', repeat: false, target, metaKey: false, ctrlKey: false, altKey: false,
        preventDefault: () => { prevented = true; },
      });
      return prevented;
    };
    return { actions, input, press };
  };

  it('asks for a race only while driving', () => {
    const { actions, input, press } = keyboard();
    expect(press()).toBe(false);
    expect(actions).toEqual([]);
    input.driving = true;
    expect(press()).toBe(true);
    expect(actions).toEqual(['race']);
  });

  it('is left to a focused button, link or field', () => {
    const { actions, input, press } = keyboard();
    input.driving = true;
    expect(press({ closest: () => ({}) })).toBe(false);
    expect(actions).toEqual([]);
    expect(press({ closest: () => null })).toBe(true);
  });
});

describe('a parked rival that is bumped', () => {
  it('stays where the bump left it, at rest, with its hazards on', async () => {
    const { createDirector } = await import('../src/challenges/director');
    const { rivalSpot } = await import('../src/challenges/rival');
    const { collide } = await import('../src/traffic/sim/collision');
    const { GT3 } = await import('../src/car/catalog/gt3');
    const { spawn } = await import('../src/car/physics');
    const { lateralX } = await import('../src/world/road');
    const director = createDirector();
    const frame = (s: number) => ({ dt: 1 / 60, s, u: 1.9, speed: 0, forward: true, selfDriving: false, busted: false, around: [] });
    director.step(frame(rivalSpot(0) - 300));
    const rival = director.rival!;
    const car = { ...spawn(rival.s - 4.6, rival.u), vf: 6, heading: 0, x: lateralX(rival.s - 4.0, rival.u), z: -(rival.s - 4.0) };
    const hit = collide(GT3.spec, car, rival);
    expect(hit).not.toBeNull();
    director.bump(hit!.vehicle);
    const pushed = director.rival!;
    for (let i = 0; i < 600; i++) director.step(frame(rival.s - 40));
    expect(director.rival!.v).toBe(0);
    expect(director.rival!.vu).toBe(0);
    expect(director.rival!.s).toBeCloseTo(pushed.s);
  });
});
