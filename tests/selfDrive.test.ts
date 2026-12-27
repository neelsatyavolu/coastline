import { afterEach, describe, expect, it } from 'vitest';
import { GT3 } from '../src/car/catalog/gt3';
import { DRIVE_STYLES, driveStyle, nextDriveStyle, type DriveStyle } from '../src/car/driveStyle';
import { spawn, speedOf, type CarState } from '../src/car/physics';
import { createSimulation } from '../src/game/simulation';
import { createOvertaker, passTime } from '../src/traffic/sim/overtake';
import { createSelfDriver } from '../src/traffic/sim/selfDriver';
import { surfaceGrip } from '../src/world/conditions/grip';
import { createVehicle, createRandom } from '../src/traffic/sim/spawn';
import { createTraffic, playerOn } from '../src/traffic/sim/traffic';
import type { TrafficLevel, Vehicle } from '../src/traffic/sim/state';

const SETTINGS = { spec: GT3.spec, assist: 'full', transmission: 'auto' } as const;
const NO_KEYS = { steer: 0, throttle: 0, brake: 0, handbrake: false, shiftUp: false, shiftDown: false };

interface Run {
  readonly hits: number;
  /** Times it touched a barrier. */
  readonly walls: number;
  /** Lowest speed once it had got going, m/s. */
  readonly slowest: number;
  /** Vehicles going our way that began ahead and ended behind. */
  readonly passed: number;
  /** Metres covered. */
  readonly distance: number;
  /** Seconds spent across the centre line. */
  readonly across: number;
  readonly traffic: ReturnType<typeof createTraffic>;
  readonly car: CarState;
}

/** The self-driving car among traffic for `seconds`, with the lane planner the game uses. */
function selfDrive(
  style: DriveStyle, seconds: number, options: { level?: TrafficLevel; seed?: number; start?: number; place?: readonly Vehicle[] } = {},
): Run {
  const { level = 'busy', seed = 7, start = 4000, place } = options;
  const traffic = createTraffic(() => true, seed, level);
  if (place) traffic.place(place);
  const driver = createSelfDriver();
  let hits = 0, walls = 0, slowest = Infinity;
  const simulation = createSimulation(start, [{
    autopilotLimit: (c, s, lane) => traffic.limit(c, s, lane),
    autopilotPass: (c, s, dt, spec) => driver.plan(c, spec, traffic.vehicles, [], s, dt),
    collide: (c, dt) => {
      const hit = traffic.step(c, dt, GT3.spec, style.push);
      if (hit) hits++;
      return hit;
    },
  }]);
  const ahead = new Set<number>();
  const passed = new Set<number>();
  let across = 0;
  for (let frame = 0; frame < seconds * 60; frame++) {
    if (simulation.advance(1 / 60, NO_KEYS, SETTINGS, true, style).impact > 0.5) walls++;
    if (frame > 600) slowest = Math.min(slowest, speedOf(simulation.view));
    const me = playerOn(simulation.view, GT3.spec);
    if (me.u < 0) across += 1 / 60;
    for (const c of traffic.vehicles) {
      if (c.dir < 0) continue;
      if (c.s > me.s + 8) ahead.add(c.id);
      else if (c.s < me.s - 8 && ahead.has(c.id)) passed.add(c.id);
    }
  }
  return { hits, walls, slowest, passed: passed.size, distance: simulation.distance, across, traffic, car: simulation.view };
}

const slowCar = (id: number, s: number, v: number, kind = 5): Vehicle => {
  const base = createVehicle(id, 1, s, createRandom(id), [], kind);
  return { ...base, v, cruise: v };
};

describe('driving styles', () => {
  it('go from slowest to fastest and step round in order', () => {
    const cruises = DRIVE_STYLES.map((style) => style.cruise);
    expect([...cruises].sort((a, b) => a - b)).toEqual(cruises);
    expect(DRIVE_STYLES.map((style) => style.id)).toEqual(['sloth', 'chill', 'standard', 'hurry', 'madmax']);
    expect(nextDriveStyle('madmax').id).toBe('sloth');
    expect(driveStyle('hurry').name).toBe('Hurry');
  });

  it('works out how long a pass takes', () => {
    // Already at full speed: 60 m at 10 m/s faster.
    expect(passTime(60, 30, 20, 30, 3)).toBeCloseTo(6, 5);
    // Speeding up all the way: 0.5 * 2 * t² = 25.
    expect(passTime(25, 20, 20, 40, 2)).toBeCloseTo(5, 5);
    expect(passTime(60, 20, 20, 20, 3)).toBe(Infinity);
  });
});

describe('self-driving in each style', () => {
  for (const style of DRIVE_STYLES) {
    it(`${style.name} drives four minutes of busy traffic without touching anything`, () => {
      const run = selfDrive(style, 240);
      expect(run.hits).toBe(0);
      expect(run.distance / 240).toBeGreaterThan(style.cruise * 0.3);
      expect(run.distance / 240).toBeLessThan(style.cruise + 0.5);
    }, 120_000);
  }

  it('the quicker styles get past more traffic', () => {
    const passed = (id: 'sloth' | 'standard' | 'madmax'): number => selfDrive(driveStyle(id), 180, { seed: 21 }).passed;
    const [sloth, standard, madmax] = [passed('sloth'), passed('standard'), passed('madmax')];
    expect(standard).toBeGreaterThan(sloth);
    expect(madmax).toBeGreaterThan(standard);
  }, 120_000);
});

describe('the styles that never wait', () => {
  afterEach(() => { surfaceGrip.value = 1; });

  it.each(['standard', 'hurry', 'madmax'] as const)('%s keeps moving through busy traffic', (id) => {
    for (const seed of [3, 11]) {
      const run = selfDrive(driveStyle(id), 150, { seed });
      expect(run.hits).toBe(0);
      expect(run.walls).toBe(0);
      expect(run.slowest).toBeGreaterThan(8);
      expect(run.distance / 150).toBeGreaterThan(driveStyle(id).cruise * (id === 'madmax' ? 0.6 : 0.85));
    }
  }, 120_000);

  it('Mad Max stays clear of everything in the rain', () => {
    surfaceGrip.value = 0.8;
    const run = selfDrive(driveStyle('madmax'), 150, { seed: 5 });
    expect(run.hits).toBe(0);
    expect(run.walls).toBe(0);
    expect(run.slowest).toBeGreaterThan(8);
  }, 120_000);
});

describe('passing across the centre line', () => {
  // The first 1800 m of road have one lane each way.
  const lorry = (): Vehicle[] => [slowCar(1, 260, 17, 10)];

  it('Chill pulls out round a slow lorry on an empty road and tucks back in', () => {
    const run = selfDrive(driveStyle('chill'), 60, { start: 150, place: lorry() });
    const me = playerOn(run.car, GT3.spec);
    expect(run.hits).toBe(0);
    expect(run.across).toBeGreaterThan(2);
    expect(me.s).toBeGreaterThan(run.traffic.vehicles[0]!.s + 20);
    expect(me.u).toBeCloseTo(1.9, 0);
  });

  it('Mad Max gets past everything in light traffic and still touches nothing', () => {
    const run = selfDrive(driveStyle('madmax'), 200, { level: 'light', seed: 1, start: 2800 });
    expect(run.hits).toBe(0);
    expect(run.passed).toBeGreaterThan(6);
  }, 120_000);

  it('Mad Max keeps well over 100 km/h through light traffic', () => {
    const run = selfDrive(driveStyle('madmax'), 240, { level: 'light', seed: 13, start: 40800 });
    expect(run.hits).toBe(0);
    expect(run.distance / 240 * 3.6).toBeGreaterThan(105);
  }, 120_000);

  it('Sloth stays behind it', () => {
    const run = selfDrive(driveStyle('sloth'), 25, { start: 150, place: lorry() });
    expect(run.across).toBe(0);
    expect(playerOn(run.car, GT3.spec).s).toBeLessThan(run.traffic.vehicles[0]!.s);
  });

  it('waits while something is coming the other way', () => {
    const coming = { ...createVehicle(2, -1, 520, createRandom(2), [], 0), v: 26, cruise: 26 };
    const run = selfDrive(driveStyle('chill'), 6, { start: 150, place: [...lorry(), coming] });
    expect(run.across).toBe(0);
    expect(run.hits).toBe(0);
  });

  it('does not start a pass it cannot see the end of', () => {
    const overtaker = createOvertaker();
    const me = { s: 200, u: 1.9, vs: 17, halfLength: 2.3, halfWidth: 1 };
    const close = { ...createVehicle(2, -1, 330, createRandom(2), [], 0), v: 28 };
    expect(overtaker.plan(me, [slowCar(1, 216, 17), close], driveStyle('madmax'), 1)).toBeNull();
    expect(speedOf(spawn(0))).toBe(0);
  });
});
