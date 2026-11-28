import { afterEach, describe, expect, it, vi } from 'vitest';
import { GT3 } from '../src/car/catalog/gt3';
import { NO_CONTROLS, spawn, type CarState, type Settings } from '../src/car/physics';
import type { Feature } from '../src/game/feature';
import { HARD_HIT, createContactLog, createEventBus, type GameEvent } from '../src/game/events';
import { createDriftWatch } from '../src/game/drift';
import { DEFAULT_PROGRESS, loadProgress, parseProgress, saveProgress } from '../src/game/progress';
import { STEP, createSimulation } from '../src/game/simulation';
import { createEncounters } from '../src/traffic/sim/encounters';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { halfWidth, type Direction, type Vehicle } from '../src/traffic/sim/state';
import { createTraffic } from '../src/traffic/sim/traffic';
import { bendsBetween, warningDistance } from '../src/world/bends';
import { lateralX, roadHeading, toRoadCoords } from '../src/world/road';

const settings: Settings = { spec: GT3.spec, assist: 'full', transmission: 'auto' };
const random = createRandom(5);
const vehicle = (id: number, s: number, u: number, dir: Direction = 1, v = 0): Vehicle =>
  ({ ...createVehicle(id, dir, s, random, [], 0), u, v, bias: 0 });
const of = <T extends GameEvent['type']>(events: readonly GameEvent[], type: T): Extract<GameEvent, { type: T }>[] =>
  events.filter((e): e is Extract<GameEvent, { type: T }> => e.type === type);

/** Gives the car a shove on the first physics step, since a simulation starts at rest. */
const launch = (change: (car: CarState) => CarState): Feature => {
  let done = false;
  return {
    collide(car) {
      if (done) return null;
      done = true;
      return { car: change(car), impact: 0 };
    },
  };
};

describe('event bus', () => {
  it('hands each event out once, in order', () => {
    const bus = createEventBus();
    bus.emit({ type: 'busted' });
    bus.emit({ type: 'wanted', level: 2 });
    expect(bus.drain()).toEqual([{ type: 'busted' }, { type: 'wanted', level: 2 }]);
    expect(bus.drain()).toEqual([]);
  });
});

describe('contact log', () => {
  it('reports a contact once, at the first step that is hard enough', () => {
    const log = createContactLog();
    expect(log.touch(1, 0.4, 0)).toBe(false);
    expect(log.touch(1, 7, 0.1)).toBe(true);
    for (let t = 0.2; t < 5; t += 0.5) expect(log.touch(1, 5, t)).toBe(false);
  });

  it('counts a new contact only after a second apart', () => {
    const log = createContactLog();
    expect(log.touch(1, 5, 0)).toBe(true);
    expect(log.touch(1, 5, 0.9)).toBe(false);
    expect(log.touch(1, 5, 2.0)).toBe(true);
    expect(log.touch(2, 5, 2.0)).toBe(true);
    log.clear();
    expect(log.touch(1, 5, 2.1)).toBe(true);
  });

  it('reports again, once, when a gentle contact turns into a hard hit', () => {
    const log = createContactLog();
    expect(log.touch(1, 2, 0)).toBe(true);
    expect(log.touch(1, 5.9, 0.2)).toBe(false);
    expect(log.touch(1, 6, 0.5)).toBe(true);
    expect(log.touch(1, 12, 0.7)).toBe(false);
    expect(log.touch(1, 2, 0.9)).toBe(false);
    expect(log.touch(1, 9, 1.1)).toBe(false);
  });

  it('takes its own bar for a hard hit', () => {
    const log = createContactLog(HARD_HIT.police);
    expect(log.touch(1, 6.5, 0)).toBe(true);
    expect(log.touch(1, 7.9, 0.2)).toBe(false);
    expect(log.touch(1, 8, 0.4)).toBe(true);
    expect(log.touch(1, 8.5, 0.6)).toBe(false);
  });
});

describe('traffic crashes', () => {
  it('emits one crash with the vehicle id and closing speed, however many steps the contact lasts', () => {
    const bus = createEventBus();
    const traffic = createTraffic(() => true);
    const encounters = createEncounters(bus);
    const target = vehicle(41, 530, 1.9);
    const player = { ...spawn(target.s - 4.2, target.u), vf: 10 };
    let touching = 0;
    let first = 0;
    // The same ramming, step after step for a second.
    for (let i = 0; i < 120; i++) {
      traffic.place([target], true);
      const hit = traffic.step(player, STEP, GT3.spec);
      if (hit) {
        touching++;
        first ||= hit.impact;
        expect(hit.id).toBe(41);
      }
      encounters.step(GT3.spec, hit?.car ?? player, traffic.vehicles, hit?.contacts ?? [], STEP);
    }
    expect(touching).toBe(120);
    expect(bus.drain()).toEqual([{ type: 'crash', target: 'traffic', speed: first, id: 41 }]);
    expect(first).toBeCloseTo(10, 0);
  });

  it('names the hardest contact and lists them all', () => {
    const traffic = createTraffic(() => true);
    traffic.place([vehicle(3, 500, 3.7), vehicle(4, 504.4, 1.9)], true);
    const hit = traffic.step({ ...spawn(500, 1.9), vf: 12 }, STEP, GT3.spec)!;
    expect(hit.contacts.map((c) => c.id).sort()).toEqual([3, 4]);
    expect(hit.id).toBe(4);
  });
});

describe('near misses', () => {
  /** Metres of clear air between the bodies when side by side with lanes `across` apart. */
  const side = (across: number): number => across - GT3.spec.halfWidth - halfWidth(vehicle(1, 0, 0));

  /** Drives the player past one vehicle at `speed`, `gap` metres clear of it. */
  const pass = (
    gap: number, speed: number, other: { s?: number; dir?: Direction; v?: number; touch?: boolean } = {},
  ) => {
    const bus = createEventBus();
    const encounters = createEncounters(bus);
    const u = 1.9;
    let car = vehicle(8, other.s ?? 540, u + gap - side(0), other.dir ?? 1, other.v ?? 0);
    for (let t = 0, s = 500; t < 8; t += STEP) {
      s += speed * STEP;
      car = { ...car, s: car.s + car.v * car.dir * STEP };
      const touching = other.touch && Math.abs(car.s - s) < 1 ? [{ id: 8, closing: 0.2 }] : [];
      encounters.step(GT3.spec, { ...spawn(s, u), vf: speed }, [car], touching, STEP);
    }
    return bus.drain();
  };

  it('reports one close pass, with the speed and the clear gap', () => {
    const events = pass(0.8, 30);
    expect(events).toHaveLength(1);
    const miss = of(events, 'nearMiss')[0]!;
    expect(miss.speed).toBeCloseTo(30, 5);
    expect(miss.gap).toBeCloseTo(0.8, 1);
  });

  it('counts oncoming traffic too', () => {
    expect(of(pass(0.8, 30, { dir: -1, v: 20 }), 'nearMiss')).toHaveLength(1);
  });

  it('ignores a wide pass, a slow one, and one that touched', () => {
    expect(pass(1.35, 30)).toEqual([]);
    expect(pass(0.8, 19)).toEqual([]);
    expect(pass(0.8, 30, { touch: true })).toEqual([]);
  });

  it('does not count being overtaken', () => {
    expect(pass(0.8, 25, { s: 470, v: 40 })).toEqual([]);
  });

  it('does not count riding alongside and dropping back', () => {
    const bus = createEventBus();
    const encounters = createEncounters(bus);
    const u = 1.9;
    const other = vehicle(8, 500, u + 0.8 - side(0));
    for (let t = 0; t < 6; t += STEP) {
      // From 12 m behind, up to level with it, and back again.
      const offset = -12 + 12 * Math.sin((Math.PI * t) / 6);
      const car = { ...other, s: 500 + 25 * t, v: 25 };
      encounters.step(GT3.spec, { ...spawn(car.s + offset, u), vf: 25 }, [car], [], STEP);
    }
    expect(bus.drain()).toEqual([]);
  });

  it('counts each vehicle once, however often it is passed', () => {
    const bus = createEventBus();
    const encounters = createEncounters(bus);
    const car = vehicle(8, 540, 1.9 + 0.8 - side(0));
    for (let run = 0; run < 2; run++) {
      for (let s = 520; s < 560; s += 30 * STEP) {
        encounters.step(GT3.spec, { ...spawn(s, 1.9), vf: 30 }, [car], [], STEP);
      }
    }
    expect(of(bus.drain(), 'nearMiss')).toHaveLength(1);
  });
});

describe('barrier crashes', () => {
  it('emits one barrier crash for one hit and the scraping after it', () => {
    const bus = createEventBus();
    const simulation = createSimulation(500, [launch((car) => ({ ...car, vf: 25, heading: car.heading + 0.35 }))], bus);
    let scraping = 0;
    for (let i = 0; i < 60 * 4; i++) {
      simulation.advance(1 / 60, { ...NO_CONTROLS, throttle: 0.4, steer: 1 }, settings, false);
      if (simulation.telemetry.scrape > 0) scraping++;
    }
    expect(scraping).toBeGreaterThan(0);
    const crashes = of(bus.drain(), 'crash');
    expect(crashes).toHaveLength(1);
    expect(crashes[0]!.target).toBe('barrier');
    expect(crashes[0]!.speed).toBeGreaterThan(1.2);
  });
});

describe('drifting', () => {
  const slide = (angle: number, speed = 20): CarState =>
    ({ ...spawn(500), vf: speed * Math.cos(angle), vr: speed * Math.sin(angle) });

  const watch = (parts: ReadonlyArray<readonly [seconds: number, car: CarState, crashed?: boolean]>) => {
    const bus = createEventBus();
    const drift = createDriftWatch(bus);
    for (const [seconds, car, crashed] of parts) {
      for (let i = 0; i < Math.round(seconds / STEP); i++) drift.step(car, crashed ?? false, STEP);
    }
    return of(bus.drain(), 'drift');
  };

  it('reports one drift when it ends, with its length and widest angle', () => {
    const drifts = watch([[1, slide(0.3)], [0.5, slide(-0.5)], [0.5, slide(0.3)], [2, slide(0)]]);
    expect(drifts).toHaveLength(1);
    expect(drifts[0]!.seconds).toBeCloseTo(2, 1);
    expect(drifts[0]!.angle).toBeCloseTo(0.5, 5);
  });

  it('says nothing while it is still going', () => {
    expect(watch([[3, slide(0.4)]])).toEqual([]);
  });

  it('rides out a short straightening but splits on a long one', () => {
    expect(watch([[1, slide(0.4)], [0.2, slide(0)], [1, slide(-0.4)], [1, slide(0)]])).toHaveLength(1);
    expect(watch([[1.2, slide(0.4)], [0.8, slide(0)], [1.2, slide(0.4)], [1, slide(0)]])).toHaveLength(2);
  });

  it('ignores a twitch, a slow slide, a gentle one and reversing', () => {
    expect(watch([[0.8, slide(0.4)], [1, slide(0)]])).toEqual([]);
    expect(watch([[2, slide(0.4, 8)], [1, slide(0)]])).toEqual([]);
    expect(watch([[2, slide(0.12)], [1, slide(0)]])).toEqual([]);
    expect(watch([[2, slide(Math.PI)], [1, slide(0)]])).toEqual([]);
  });

  it('loses a drift that ends in a crash or a spin', () => {
    expect(watch([[2, slide(0.4)], [STEP, slide(0.4), true], [1, slide(0)]])).toEqual([]);
    expect(watch([[2, slide(0.4)], [0.2, slide(2.4)], [1, slide(0)]])).toEqual([]);
  });

  it('is watched by the simulation, and forgotten on reset', () => {
    const bus = createEventBus();
    let sliding = true;
    // Holds the car sideways in its lane, clear of the barriers.
    const sideways: Feature = {
      collide(car) {
        if (!sliding) return null;
        const s = -car.z;
        return { car: { ...car, x: lateralX(s, 1.9), heading: roadHeading(s), yawRate: 0, vf: 18, vr: 8 }, impact: 0 };
      },
    };
    const simulation = createSimulation(500, [sideways], bus);
    const run = (seconds: number): void => {
      for (let i = 0; i < seconds * 60; i++) simulation.advance(1 / 60, NO_CONTROLS, settings, false);
    };
    run(2);
    sliding = false;
    simulation.reset();
    run(1);
    expect(bus.drain()).toEqual([]);

    sliding = true;
    run(2);
    sliding = false;
    // The tyres bite, the slide ends and it is reported.
    run(3);
    expect(of(bus.drain(), 'drift')).toHaveLength(1);
  });
});

describe('bend warnings', () => {
  const bend = bendsBetween(0, 40_000)[2]!;
  const drive = (simulation: ReturnType<typeof createSimulation>, until: number): void => {
    for (let i = 0; i < 60 * 120 && toRoadCoords(simulation.view.x, simulation.view.z).s < until; i++) {
      simulation.advance(1 / 60, NO_CONTROLS, settings, true);
    }
    expect(toRoadCoords(simulation.view.x, simulation.view.z).s).toBeGreaterThanOrEqual(until);
  };

  it('warns once per section as the car comes within warning distance, and again after a reset behind it', () => {
    const bus = createEventBus();
    const simulation = createSimulation(bend.start - 600, [], bus);
    drive(simulation, bend.end + 20);
    const first = bus.drain();
    expect(first).toHaveLength(1);
    const warning = of(first, 'bendAhead')[0]!;
    expect(warning).toMatchObject({ grade: bend.grade, direction: bend.entry });
    expect(warning.distance).toBeLessThanOrEqual(warningDistance(31, bend.mph));
    expect(warning.distance).toBeGreaterThan(warningDistance(31, bend.mph) - 2);

    // Reset in the middle of the section: not behind it, so no new warning.
    simulation.reset((bend.start + bend.end) / 2);
    drive(simulation, bend.end + 20);
    expect(bus.drain()).toEqual([]);

    simulation.reset(bend.start - 100);
    drive(simulation, bend.end + 20);
    expect(of(bus.drain(), 'bendAhead')).toHaveLength(1);
  }, 30_000);

  it('does not repeat while paused or when the warning distance shrinks and grows', () => {
    const bus = createEventBus();
    const simulation = createSimulation(bend.start - 200, [], bus);
    for (let i = 0; i < 30; i++) simulation.advance(1 / 60, NO_CONTROLS, settings, false);
    expect(bus.drain()).toHaveLength(1);
    for (let i = 0; i < 200; i++) simulation.advance(0, NO_CONTROLS, settings, false);
    for (let i = 0; i < 200; i++) simulation.advance(1 / 60, NO_CONTROLS, settings, false);
    expect(bus.drain()).toEqual([]);
  });

  it('says nothing to a car driving down the road', () => {
    const bus = createEventBus();
    const turn = launch((car) => ({ ...car, heading: car.heading + Math.PI }));
    const simulation = createSimulation(bend.start - 200, [turn], bus);
    for (let i = 0; i < 60; i++) simulation.advance(1 / 60, NO_CONTROLS, settings, false);
    expect(bus.drain()).toEqual([]);
  });
});

describe('saved progress', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('starts empty', () => {
    expect(DEFAULT_PROGRESS).toEqual({ points: 0, best: {}, achievements: [], car: 'gt3', paint: 0 });
  });

  it('falls back to the defaults for missing or broken data', () => {
    for (const raw of [null, undefined, 4, 'x', [], { points: 'x', car: 'tank' }]) {
      expect(parseProgress(raw)).toEqual(DEFAULT_PROGRESS);
    }
    expect(parseProgress({ points: -3, paint: 1.5, best: [1], achievements: 'all' })).toEqual(DEFAULT_PROGRESS);
    expect(parseProgress({ points: Infinity, paint: -1, best: null })).toEqual(DEFAULT_PROGRESS);
  });

  it('keeps what is valid and drops the rest', () => {
    expect(parseProgress({
      points: 1200, car: 'gt3', paint: 2, best: { sprint: 61.5, drift: 'no', run: NaN },
      achievements: ['first', 7, 'first', 'second', ''], extra: true,
    })).toEqual({ points: 1200, car: 'gt3', paint: 2, best: { sprint: 61.5 }, achievements: ['first', 'second'] });
  });

  it('saves and loads, and survives unreadable storage', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });
    expect(loadProgress()).toEqual(DEFAULT_PROGRESS);
    const saved = { ...DEFAULT_PROGRESS, points: 50, achievements: ['first'] };
    saveProgress(saved);
    expect(loadProgress()).toEqual(saved);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const key of store.keys()) store.set(key, '{not json');
    expect(loadProgress()).toEqual(DEFAULT_PROGRESS);
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('full'); } });
    expect(() => saveProgress(saved)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
