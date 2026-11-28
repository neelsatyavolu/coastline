import { describe, expect, it } from 'vitest';
import { CARS } from '../src/car/catalog';
import { GT3 } from '../src/car/catalog/gt3';
import { NO_CONTROLS, spawn, type Settings } from '../src/car/physics';
import { ACHIEVEMENTS, achievementList, bestFigures, tally } from '../src/challenges/achievements';
import { createScorekeeper, type ScoreFrame } from '../src/challenges/keeper';
import { nextPaintUnlock, paintThreshold, unlockedPaints } from '../src/challenges/paints';
import { MAX_SHOWN, agePopups, queuePopups, shownPopups, type Popup } from '../src/challenges/popups';
import { NO_SCORE, scoreStep, type ScoreState } from '../src/challenges/score';
import { createProgressStore } from '../src/challenges/store';
import { createEventBus, type GameEvent } from '../src/game/events';
import type { Feature } from '../src/game/feature';
import { DEFAULT_PROGRESS, type Progress } from '../src/game/progress';
import { STEP, createSimulation } from '../src/game/simulation';
import { createWheelWatch } from '../src/game/takeOver';
import { createEncounters } from '../src/traffic/sim/encounters';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { lateralX, roadHeading } from '../src/world/road';

const nearMiss = (speed = 30, gap = 0.8): GameEvent => ({ type: 'nearMiss', speed, gap });
const drift = (seconds: number, angle = 0.4): GameEvent => ({ type: 'drift', seconds, angle });
const escaped = (level: number): GameEvent => ({ type: 'escaped', seconds: 30, level });
const crash: GameEvent = { type: 'crash', target: 'barrier', speed: 4 };

/** Runs the scorer over a list of [events, seconds] frames. */
const run = (frames: ReadonlyArray<readonly [readonly GameEvent[], number]>, from: ScoreState = NO_SCORE) => {
  let state = from;
  const points: number[] = [];
  for (const [happened, dt] of frames) {
    const step = scoreStep(state, happened, dt);
    state = step.state;
    points.push(...step.awards.map((a) => a.points));
  }
  return { state, points };
};
/** `seconds` of quiet play in frames. */
const quiet = (seconds: number): Array<readonly [readonly GameEvent[], number]> =>
  Array.from({ length: Math.round(seconds * 20) }, () => [[], 0.05] as const);

describe('scoreStep', () => {
  it('pays 100 for a near miss and raises the combo up to five', () => {
    const frames = Array.from({ length: 7 }, () => [[nearMiss()], 0.05] as const);
    expect(run(frames).points).toEqual([100, 200, 300, 400, 500, 500, 500]);
    expect(run(frames).state.points).toBe(2500);
  });

  it('names the combo in the award', () => {
    const first = scoreStep(NO_SCORE, [nearMiss()], 0.05);
    expect(first.awards[0]!.label).toBe('Near miss');
    expect(scoreStep(first.state, [nearMiss()], 0.05).awards[0]!.label).toBe('Near miss x2');
  });

  it('wants under 1.2 m at over 20 m/s', () => {
    expect(run([[[nearMiss(30, 1.2)], 0.05]]).points).toEqual([]);
    expect(run([[[nearMiss(20, 0.5)], 0.05]]).points).toEqual([]);
    expect(run([[[nearMiss(20.1, 1.19)], 0.05]]).points).toEqual([100]);
  });

  it('keeps the combo just inside 6 s and lets it lapse at 6 s', () => {
    expect(run([[[nearMiss()], 0.05], ...quiet(5.9), [[nearMiss()], 0.05]]).points).toEqual([100, 200]);
    expect(run([[[nearMiss()], 0.05], ...quiet(5.95), [[nearMiss()], 0.05]]).points).toEqual([100, 100]);
    expect(run([[[nearMiss()], 0.05], ...quiet(6)]).state.combo).toBe(0);
  });

  it('pays 10 a second of drift', () => {
    expect(run([[[drift(3.24)], 0.05]]).points).toEqual([32]);
    expect(run([[[drift(1)], 0.05]]).points).toEqual([10]);
  });

  it('pays 500 times the level for an escape', () => {
    expect(run([[[escaped(1)], 0.05]]).points).toEqual([500]);
    expect(run([[[escaped(5)], 0.05]]).points).toEqual([2500]);
  });

  it('pays nothing while paused and keeps the state', () => {
    const state = scoreStep(NO_SCORE, [nearMiss()], 0.05).state;
    for (const dt of [0, -1, Number.NaN]) {
      const step = scoreStep(state, [nearMiss(), drift(5), escaped(3)], dt);
      expect(step.awards).toEqual([]);
      expect(step.state).toBe(state);
    }
  });

  it('pays nothing for crashes and warnings', () => {
    const others: GameEvent[] = [crash, { type: 'wanted', level: 2 }, { type: 'busted' }, { type: 'bendAhead', grade: 'tight', direction: 1, distance: 200 }];
    expect(run([[others, 0.05]]).points).toEqual([]);
  });
});

describe('achievements', () => {
  const driving = { speed: 0, dt: 0.05, carId: 'gt3', combo: 0 } as const;

  it('offers at least twenty, each with its own id and name', () => {
    expect(ACHIEVEMENTS.length).toBeGreaterThanOrEqual(20);
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(ACHIEVEMENTS.length);
    expect(new Set(ACHIEVEMENTS.map((a) => a.name)).size).toBe(ACHIEVEMENTS.length);
    for (const a of ACHIEVEMENTS) expect(a.goal).toBeGreaterThan(0);
  });

  it('starts with nothing done', () => {
    expect(achievementList(DEFAULT_PROGRESS).filter((a) => a.done)).toEqual([]);
    expect(achievementList(DEFAULT_PROGRESS).every((a) => a.value === 0)).toBe(true);
  });

  it('counts events into the stored figures', () => {
    const stats = tally({}, [nearMiss(60, 0.3), drift(3.5, 0.8), escaped(3)], { ...driving, combo: 4 });
    expect(stats).toMatchObject({
      'near.count': 1, 'near.thread': 1, 'near.speed': 60, 'near.combo': 4,
      'drift.count': 1, 'drift.longest': 3.5, 'drift.total': 3.5, 'drift.angle': 0.8,
      'escape.count': 1, 'escape.level': 3,
    });
  });

  it('measures distance, speed and the run since the last crash', () => {
    let stats = tally({}, [], { ...driving, speed: 50, dt: 2 });
    expect(stats).toMatchObject({ distance: 100, 'clean.run': 100, 'clean.best': 100, 'speed.gt3': 50, 'driven.gt3': 100 });
    stats = tally(stats, [crash], { ...driving, speed: 10, dt: 1 });
    expect(stats).toMatchObject({ distance: 110, 'clean.run': 10, 'clean.best': 100, 'speed.gt3': 50 });
  });

  it('changes nothing it was given', () => {
    const before = { distance: 5 };
    tally(before, [nearMiss()], { ...driving, speed: 30 });
    expect(before).toEqual({ distance: 5 });
  });

  it('shows progress towards each and reads the best figures', () => {
    const progress: Progress = { ...DEFAULT_PROGRESS, points: 12000, best: { 'near.count': 10, 'speed.gt3': 70, 'speed.w1': 80, distance: 16093.44 } };
    const threading = achievementList(progress).find((a) => a.id === 'near-25')!;
    expect(threading).toMatchObject({ value: 10, goal: 25, done: false });
    const figures = Object.fromEntries(bestFigures(progress, 'mph').map((f) => [f.label, f.value]));
    expect(figures['Top speed']).toBe('179 mph');
    expect(figures['Distance driven']).toBe('10.0 mi');
    expect(Object.fromEntries(bestFigures(progress, 'kmh').map((f) => [f.label, f.value]))['Top speed']).toBe('288 km/h');
  });
});

describe('paints', () => {
  it('gives every car its first colour free and asks more for each after it', () => {
    for (const car of CARS) {
      const paints = unlockedPaints(car, 0);
      expect(paints).toHaveLength(car.look.paints.length);
      expect(paints[0]!.unlocked).toBe(true);
      expect(paints.slice(1).every((p) => !p.unlocked)).toBe(true);
    }
    expect(paintThreshold(0)).toBe(0);
    for (let i = 1; i < 12; i++) expect(paintThreshold(i)).toBeGreaterThan(paintThreshold(i - 1));
  });

  it('opens a colour exactly at its threshold and names the next one', () => {
    const car = CARS.find((c) => c.look.paints.length > 2)!;
    expect(unlockedPaints(car, paintThreshold(1) - 1)[1]!.unlocked).toBe(false);
    expect(unlockedPaints(car, paintThreshold(1))[1]!.unlocked).toBe(true);
    expect(nextPaintUnlock(0)).toBe(paintThreshold(1));
    expect(nextPaintUnlock(paintThreshold(1))).toBe(paintThreshold(2));
    expect(nextPaintUnlock(1e9)).toBeNull();
  });
});

/** A stand-in for the browser's saved progress. */
const memory = (start: Progress = DEFAULT_PROGRESS) => {
  let saved = start;
  return {
    get saved() { return saved; },
    write(next: Progress) { saved = next; },
    load: () => saved,
    save: (next: Progress) => { saved = next; },
  };
};

describe('progress store', () => {
  it('saves points without undoing a car or paint chosen meanwhile', () => {
    const disk = memory();
    const store = createProgressStore(disk.load, disk.save);
    store.change((p) => ({ ...p, points: 300 }));
    disk.write({ ...disk.saved, car: 'w1', paint: 2 });
    store.flush();
    expect(disk.saved).toMatchObject({ points: 300, car: 'w1', paint: 2 });
  });

  it('writes only when something changed', () => {
    let writes = 0;
    const store = createProgressStore(() => DEFAULT_PROGRESS, () => { writes++; });
    store.flush();
    store.change((p) => p);
    store.flush();
    expect(writes).toBe(0);
    store.change((p) => ({ ...p, points: 1 }));
    store.flush();
    store.flush();
    expect(writes).toBe(1);
  });
});

describe('scorekeeper', () => {
  const frame = (more: Partial<ScoreFrame> = {}): ScoreFrame =>
    ({ dt: 0.05, happened: [], selfDriving: false, speed: 30, carId: 'gt3', units: 'mph', ...more });

  it('adds points to the saved total, announces them and saves at once', () => {
    const disk = memory({ ...DEFAULT_PROGRESS, points: 1000 });
    const keeper = createScorekeeper(createProgressStore(disk.load, disk.save));
    const popups = keeper.step(frame({ happened: [nearMiss()] }));
    expect(disk.saved.points).toBe(1100);
    expect(popups.some((p) => p.title === '+100' && p.detail === 'Near miss')).toBe(true);
    expect(keeper.points).toBe(1100);
  });

  it('never scores while the car drives itself', () => {
    const disk = memory();
    const keeper = createScorekeeper(createProgressStore(disk.load, disk.save));
    for (let i = 0; i < 400; i++) {
      expect(keeper.step(frame({ selfDriving: true, speed: 80, happened: [nearMiss(), drift(4), escaped(5)] }))).toEqual([]);
    }
    keeper.flush();
    expect(disk.saved).toEqual(DEFAULT_PROGRESS);
  });

  it('never scores while paused, and saves what is waiting', () => {
    const disk = memory();
    const keeper = createScorekeeper(createProgressStore(disk.load, disk.save));
    keeper.step(frame({ speed: 40, dt: 0.1 }));
    expect(keeper.step(frame({ dt: 0, happened: [nearMiss()] }))).toEqual([]);
    expect(disk.saved.points).toBe(0);
    expect(disk.saved.best.distance).toBeCloseTo(4);
  });

  it('saves driving figures every few seconds', () => {
    const disk = memory();
    const keeper = createScorekeeper(createProgressStore(disk.load, disk.save));
    for (let i = 0; i < 120; i++) keeper.step(frame({ dt: 0.05 }));
    expect(disk.saved.best.distance).toBeGreaterThan(100);
  });

  it('awards each achievement once', () => {
    const disk = memory();
    const keeper = createScorekeeper(createProgressStore(disk.load, disk.save));
    const first = keeper.step(frame({ happened: [nearMiss()] }));
    expect(first.filter((p) => p.kind === 'achievement').map((p) => p.detail)).toContain('Close call');
    const second = keeper.step(frame({ happened: [nearMiss()] }));
    expect(second.filter((p) => p.kind === 'achievement').map((p) => p.detail)).not.toContain('Close call');
    expect(new Set(disk.saved.achievements).size).toBe(disk.saved.achievements.length);
    expect(disk.saved.achievements).toContain('near-1');
  });

  it('says when points open new paint colours', () => {
    const disk = memory({ ...DEFAULT_PROGRESS, points: paintThreshold(1) - 100 });
    const keeper = createScorekeeper(createProgressStore(disk.load, disk.save));
    const popups = keeper.step(frame({ happened: [nearMiss()] }));
    expect(popups.some((p) => p.title === 'New paint unlocked')).toBe(true);
  });
});

describe('popups', () => {
  const popup = (title: string, kind: Popup['kind'] = 'points', left = 2): Popup => ({ kind, title, detail: '', left });
  const titles = (list: readonly Popup[]) => shownPopups(list).map((p) => p.title);

  it('shows the two newest awards and one achievement', () => {
    const list = queuePopups([], [popup('a', 'achievement'), popup('1'), popup('2'), popup('3'), popup('b', 'achievement')]);
    expect(titles(list)).toEqual(['2', '3', 'a']);
    expect(shownPopups(list).length).toBeLessThanOrEqual(MAX_SHOWN);
  });

  it('keeps later achievements waiting, with their full time, until their turn', () => {
    let list = queuePopups([], [popup('a', 'achievement', 1), popup('b', 'achievement', 1)]);
    list = agePopups(list, 0.6);
    expect(titles(list)).toEqual(['a']);
    list = agePopups(list, 0.6);
    expect(titles(list)).toEqual(['b']);
    expect(shownPopups(list)[0]!.left).toBe(1);
  });

  it('ages them out in game time only', () => {
    const list = [popup('x', 'points', 1)];
    expect(agePopups(list, 0)).toEqual(list);
    expect(agePopups(list, 0.5)[0]!.left).toBeCloseTo(0.5);
    expect(agePopups(list, 1)).toEqual([]);
  });
});

describe('taking the wheel', () => {
  it('still counts the first frame as the car driving', () => {
    const watch = createWheelWatch();
    expect(watch.frame(true)).toEqual({ selfDriving: true, tookOver: false });
    expect(watch.frame(false)).toEqual({ selfDriving: true, tookOver: true });
    expect(watch.frame(false)).toEqual({ selfDriving: false, tookOver: false });
    expect(watch.frame(true)).toEqual({ selfDriving: true, tookOver: false });
  });

  it('drops a drift the car began and tells the features', () => {
    const settings: Settings = { spec: GT3.spec, assist: 'off', transmission: 'auto' };
    for (const handOver of [false, true]) {
      const bus = createEventBus();
      let told = 0;
      let step = 0;
      // Held sideways at 30 m/s for a second and a half (flicking, to stay on the road), then straightened.
      const slide: Feature = {
        takeOver: () => { told++; },
        collide(car) {
          step++;
          const vr = step > 180 ? 0 : step % 2 ? 10 : -10;
          return step > 300 ? null : { car: { ...car, vf: 30, vr }, impact: 0 };
        },
      };
      const simulation = createSimulation(60, [slide], bus);
      for (let i = 0; i < 175; i++) simulation.advance(STEP, NO_CONTROLS, settings, false);
      if (handOver) simulation.takeOver();
      for (let i = 0; i < 200; i++) simulation.advance(STEP, NO_CONTROLS, settings, false);
      expect(told).toBe(handOver ? 1 : 0);
      expect(bus.drain().filter((e) => e.type === 'drift')).toHaveLength(handOver ? 0 : 1);
    }
  });

  it('forgets a pass the car began', () => {
    const random = createRandom(5);
    const other = { ...createVehicle(1, 1, 500, random, [], 0), u: 1.9, v: 0, bias: 0 };
    for (const handOver of [false, true]) {
      const bus = createEventBus();
      const encounters = createEncounters(bus);
      for (let s = 480; s <= 520; s += 0.25) {
        const car = { ...spawn(s), x: lateralX(s, 4.5), z: -s, heading: roadHeading(s), vf: 30 };
        encounters.step(GT3.spec, car, [other], [], STEP);
        if (handOver && s === 498) encounters.forgetPasses();
      }
      expect(bus.drain().filter((e) => e.type === 'nearMiss')).toHaveLength(handOver ? 0 : 1);
    }
  });
});
