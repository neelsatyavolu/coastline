/** The garage: what is chosen and saved, the figures shown, swapping cars, the turntable and the pad. */
import { describe, expect, it, vi } from 'vitest';
import { CARS, carById } from '../src/car/catalog';
import type { CarId, CarSpec } from '../src/car/catalog/types';
import { NO_CONTROLS, spawn, stepCar } from '../src/car/physics';
import { DEFAULTS, parsePreferences } from '../src/core/settings';
import { DEFAULT_PROGRESS, parseProgress } from '../src/game/progress';
import { cycleCar, initialChoice, paintFor, withChoice } from '../src/garage/choice';
import { createCarSwap } from '../src/garage/carSwap';
import { createPadMenu } from '../src/garage/padMenu';
import { ZERO_TO_100, creditOf, figuresOf, peakPower, readouts, summary } from '../src/garage/stats';
import { turntablePose } from '../src/garage/turntable';
import { roadCurvature, roadGrade } from '../src/world/road';

describe('the saved choice', () => {
  it('restores the saved car and paint', () => {
    const saved = parseProgress(JSON.parse(JSON.stringify({ ...DEFAULT_PROGRESS, points: 5_000, car: '765lt', paint: 2 })));
    expect(initialChoice(saved, '')).toEqual({ car: '765lt', paint: 2 });
  });

  it('falls back to the first paint while the saved one is still locked', () => {
    expect(initialChoice(parseProgress({ points: 4_999, car: '765lt', paint: 2 }), '').paint).toBe(0);
    expect(paintFor(carById('765lt'), 1, 1_999)).toBe(0);
    expect(paintFor(carById('765lt'), 1, 2_000)).toBe(1);
  });

  it('falls back to the GT3 for an unknown or broken saved car', () => {
    for (const car of ['f40', '', null, 42, { id: 'p1' }]) {
      expect(initialChoice(parseProgress({ car, paint: 1 }), '').car).toBe('gt3');
    }
    expect(initialChoice(parseProgress('not json at all'), '')).toEqual({ car: 'gt3', paint: 0 });
  });

  it('keeps the paint only when the car has it', () => {
    // The GT3 has one livery; the 765LT four paints.
    expect(initialChoice(parseProgress({ car: 'gt3', paint: 3 }), '').paint).toBe(0);
    const all = 1e9;
    expect(paintFor(carById('765lt'), 3, all)).toBe(3);
    expect(paintFor(carById('765lt'), 4, all)).toBe(0);
    expect(paintFor(carById('765lt'), -1, all)).toBe(0);
    expect(paintFor(carById('765lt'), 1.5, all)).toBe(0);
  });

  it('lets ?car= pick the car for one visit', () => {
    const saved = parseProgress({ car: '765lt', paint: 2 });
    expect(initialChoice(saved, '?car=jesko&mute')).toEqual({ car: 'jesko', paint: 0 });
    expect(initialChoice(saved, '?car=nope').car).toBe('gt3');
  });

  it('saves a new choice without touching points, records or achievements', () => {
    const saved = parseProgress({ points: 900, best: { drift: 12 }, achievements: ['first'], car: 'gt3', paint: 0 });
    const next = withChoice(saved, { car: 'nevera', paint: 1 });
    expect(next).toEqual({ ...saved, car: 'nevera', paint: 1 });
    expect(saved.car).toBe('gt3');
    expect(parseProgress(JSON.parse(JSON.stringify(next)))).toEqual(next);
  });

  it('cycles through every car in catalogue order and wraps round', () => {
    const seen: CarId[] = [];
    let id: CarId = 'gt3';
    for (let i = 0; i < CARS.length; i++) {
      seen.push(id);
      id = cycleCar(id, 1);
    }
    expect(id).toBe('gt3');
    expect(seen).toEqual(CARS.map((car) => car.spec.id));
    expect(cycleCar('gt3', -1)).toBe(CARS.at(-1)!.spec.id);
  });
});

describe('the time of day setting', () => {
  it('defaults to golden and keeps only the five conditions', () => {
    expect(DEFAULTS.conditions).toBe('golden');
    expect(parsePreferences({ conditions: 'night' }).conditions).toBe('night');
    expect(parsePreferences({ conditions: 'snow' }).conditions).toBe('golden');
    expect(parsePreferences(null).conditions).toBe('golden');
  });
});

/** A level, straight stretch, as in the published-figures tests. */
const FLAT = Array.from({ length: 2000 }, (_, i) => 20 + i * 10)
  .find((s) => Math.abs(roadGrade(s)) < 0.002 && Math.abs(roadCurvature(s)) < 0.0006)!;

/** Seconds from rest to 100 km/h, full throttle, held straight on that stretch. */
function measureZeroTo100(spec: CarSpec): number {
  const DT = 1 / 120;
  const start = spawn(FLAT);
  let car = start;
  for (let i = 1; i <= 20 / DT; i++) {
    const next = stepCar(car, { ...NO_CONTROLS, throttle: 1 }, { spec, assist: 'full', transmission: 'auto' }, DT).car;
    car = { ...next, x: start.x, z: start.z, heading: start.heading, vr: 0, yawRate: 0 };
    if (car.vf >= 100 / 3.6) return i * DT;
  }
  return Infinity;
}

describe('the figures', () => {
  it.each(CARS.map((car) => [car.spec.id, car] as const))('for the %s match what its physics does', (id, { spec }) => {
    const measured = measureZeroTo100(spec);
    expect(Math.abs(ZERO_TO_100[id] - measured), `${id} measures ${measured.toFixed(2)} s`).toBeLessThan(0.051);
    const figures = figuresOf(spec);
    expect(figures.zeroTo100).toBe(ZERO_TO_100[id]);
    expect(figures.mass).toBe(spec.mass);
    expect(figures.topSpeed).toBe(spec.topSpeed);
    expect(figures.kw).toBe(peakPower(spec));
  });

  it('take peak power from the torque curve', () => {
    const flat = { ...CARS[0]!.spec, torque: [[0, 500], [6000, 500], [7000, 0]] as [number, number][] };
    // 500 Nm at 6000 rpm is 314 kW.
    expect(peakPower(flat)).toBeCloseTo(314.2, 0);
  });

  it('read in the chosen units', () => {
    const figures = { kw: 470, mass: 1380, topSpeed: 80.65, zeroTo100: 3.37 };
    expect(readouts(figures, 'mph')).toEqual([
      { label: 'Power', value: '630', unit: 'hp' },
      { label: 'Weight', value: '3,042', unit: 'lb' },
      { label: 'Top speed', value: '180', unit: 'mph' },
      { label: '0–100 km/h', value: '3.4', unit: 's' },
    ]);
    expect(readouts(figures, 'kmh')).toEqual([
      { label: 'Power', value: '470', unit: 'kW' },
      { label: 'Weight', value: '1,380', unit: 'kg' },
      { label: 'Top speed', value: '290', unit: 'km/h' },
      { label: '0–100 km/h', value: '3.4', unit: 's' },
    ]);
  });

  it('describe each car in a few words', () => {
    expect(summary(carById('gt3'))).toBe('Rear-wheel drive, 6 gears');
    expect(summary(carById('taycan'))).toBe('Electric, all-wheel drive, 2 gears');
    expect(summary(carById('nevera'))).toMatch(/^Electric, all-wheel drive/);
  });

  it('credit every model by title, author and licence, with links', () => {
    for (const { spec, look } of CARS) {
      const credit = creditOf(look);
      expect(credit.title, spec.id).toBe(look.credit.title);
      expect(credit.author, spec.id).toMatch(/^[\w ]+(?:™\uFE0F?)?$/u);
      expect(credit.url, spec.id).toMatch(/^https:\/\/sketchfab\.com\//);
      // The Supra's author published it under Sketchfab's own licence, not Creative Commons.
      if (spec.id === 'supra') {
        expect(credit.licence, spec.id).toBe('Sketchfab Standard licence');
        expect(credit.licenceUrl, spec.id).toBe('https://sketchfab.com/licenses');
        continue;
      }
      expect(credit.licence, spec.id).toMatch(/^CC BY(-NC)?(-SA)? 4\.0$/);
      expect(credit.licenceUrl, spec.id).toMatch(/^https:\/\/creativecommons\.org\/licenses\/[a-z-]+\/4\.0\/$/);
    }
    expect(creditOf(carById('one1').look).author).toBe('Allay Design');
    expect(creditOf(carById('gt3').look)).toMatchObject({ author: 'VTX', licence: 'CC BY-NC-SA 4.0' });
  });
});

describe('swapping cars', () => {
  interface Model { id: string; dispose: () => void }
  const deferred = () => {
    const calls: Array<{ id: string; resolve: (m: Model) => void; reject: (e: Error) => void; model: Model }> = [];
    const load = (entry: { spec: { id: string } }): Promise<Model> => new Promise((resolve, reject) => {
      calls.push({ id: entry.spec.id, resolve, reject, model: { id: entry.spec.id, dispose: vi.fn() } });
    });
    return { calls, load };
  };

  it('installs only the car asked for last and frees the others', async () => {
    const { calls, load } = deferred();
    const installed: string[] = [];
    const swap = createCarSwap<Model>('gt3', load, (_entry, model) => installed.push(model.id));
    const first = swap.request(carById('p1'));
    const second = swap.request(carById('w1'));
    expect(swap.busy).toBe(true);
    calls[1]!.resolve(calls[1]!.model);
    calls[0]!.resolve(calls[0]!.model);
    expect(await second).toBe(true);
    expect(await first).toBe(false);
    expect(installed).toEqual(['w1']);
    expect(calls[0]!.model.dispose).toHaveBeenCalledOnce();
    expect(calls[1]!.model.dispose).not.toHaveBeenCalled();
    expect(swap.busy).toBe(false);
    expect(swap.current).toBe('w1');
  });

  it('does nothing for the car already on the road, and cancels a load on the way', async () => {
    const { calls, load } = deferred();
    const install = vi.fn();
    const swap = createCarSwap<Model>('gt3', load, install);
    expect(await swap.request(carById('gt3'))).toBe(false);
    expect(calls).toHaveLength(0);
    const away = swap.request(carById('jesko'));
    expect(await swap.request(carById('gt3'))).toBe(false);
    expect(swap.busy).toBe(false);
    calls[0]!.resolve(calls[0]!.model);
    expect(await away).toBe(false);
    expect(install).not.toHaveBeenCalled();
    expect(calls[0]!.model.dispose).toHaveBeenCalledOnce();
  });

  it('keeps the old car when a load fails', async () => {
    const { calls, load } = deferred();
    const install = vi.fn();
    const swap = createCarSwap<Model>('gt3', load, install);
    const attempt = swap.request(carById('emira'));
    calls[0]!.reject(new Error('offline'));
    await expect(attempt).rejects.toThrow('offline');
    expect(install).not.toHaveBeenCalled();
    expect(swap.current).toBe('gt3');
    expect(swap.busy).toBe(false);
  });

  it('reports a failed load only for the car asked for last', async () => {
    const { calls, load } = deferred();
    const swap = createCarSwap<Model>('gt3', load, vi.fn());
    const flicked = swap.request(carById('emira'));
    const last = swap.request(carById('p1'));
    calls[0]!.reject(new Error('offline'));
    expect(await flicked).toBe(false);
    expect(swap.busy).toBe(true);
    calls[1]!.resolve(calls[1]!.model);
    expect(await last).toBe(true);
  });

  it('starts in the GT3 when the saved car will not load', async () => {
    const { firstCar } = await import('../src/garage/carSwap');
    const tried: string[] = [];
    const load = async (entry: { spec: { id: string } }): Promise<string> => {
      tried.push(entry.spec.id);
      if (entry.spec.id === 'jesko') throw new Error('missing');
      return `model of ${entry.spec.id}`;
    };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await firstCar(carById('jesko'), load)).toEqual({ entry: carById('gt3'), model: 'model of gt3' });
    expect(tried).toEqual(['jesko', 'gt3']);
    await expect(firstCar(carById('gt3'), async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    quiet.mockRestore();
  });
});

describe('the turntable', () => {
  const ground = (): number => 0;
  const pose = (time: number, spec = carById('gt3').spec, aspect = 16 / 10) =>
    turntablePose({ x: 10, y: 0.2, z: -400 }, 0.3, spec, time, aspect, 30, ground);

  it('circles the car at a distance that fits it in the picture', () => {
    for (const time of [0, 3, 9, 20]) {
      const { eye, aim } = pose(time);
      const reach = Math.hypot(eye[0] - 10, eye[2] + 400);
      expect(reach).toBeGreaterThan(5);
      expect(reach).toBeLessThan(11);
      expect(eye[1]).toBeGreaterThan(0.2 + 0.6);
      expect(Math.hypot(aim[0] - 10, aim[2] + 400)).toBeLessThan(0.5);
    }
    const a = pose(0).eye;
    const b = pose(4).eye;
    expect(Math.hypot(a[0] - b[0], a[2] - b[2])).toBeGreaterThan(1);
  });

  it('stands further back for a longer car and for a tall screen', () => {
    const reach = (p: { eye: readonly number[] }): number => Math.hypot(p.eye[0]! - 10, p.eye[2]! + 400);
    const long = { ...carById('gt3').spec, halfLength: 2.7 };
    expect(reach(pose(0, long))).toBeGreaterThan(reach(pose(0)));
    expect(reach(pose(0, undefined, 0.6))).toBeGreaterThan(reach(pose(0)));
  });

  it('keeps the lens above the ground', () => {
    const { eye } = turntablePose({ x: 0, y: 0, z: 0 }, 0, carById('gt3').spec, 1, 1.6, 30, () => 4);
    expect(eye[1]).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the pad in a menu', () => {
  const pad = (pressed: number[] = [], axes: number[] = [0, 0]) => ({
    connected: true, mapping: 'standard', axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })),
  });

  it('turns the d-pad, A and B into one move per press', () => {
    const menu = createPadMenu();
    expect(menu.poll(pad([13]), 0)).toEqual(['down']);
    expect(menu.poll(pad([13]), 0.05)).toEqual([]);
    expect(menu.poll(pad(), 0.1)).toEqual([]);
    expect(menu.poll(pad([12, 15]), 0.2)).toEqual(['up', 'right']);
    expect(menu.poll(pad([0]), 0.3)).toEqual(['press']);
    expect(menu.poll(pad([1]), 0.4)).toEqual(['back']);
    expect(menu.poll(pad([14]), 0.5)).toEqual(['left']);
  });

  it('repeats a held stick after a pause, and forgets a pad that goes', () => {
    const menu = createPadMenu();
    expect(menu.poll(pad([], [0.9, 0]), 0)).toEqual(['right']);
    expect(menu.poll(pad([], [0.9, 0]), 0.3)).toEqual([]);
    expect(menu.poll(pad([], [0.9, 0]), 0.45)).toEqual(['right']);
    expect(menu.poll(pad([], [0.9, 0]), 0.55)).toEqual([]);
    expect(menu.poll(pad([], [0.9, 0]), 0.62)).toEqual(['right']);
    expect(menu.poll(pad([], [0, -0.8]), 0.7)).toEqual(['up']);
    expect(menu.poll(null, 0.8)).toEqual([]);
    expect(menu.poll(pad([], [0.3, 0.2]), 0.9)).toEqual([]);
  });

  it('takes no press from A still held as a sheet opens (pausing with A down)', () => {
    const menu = createPadMenu();
    menu.poll(null, 0);
    expect(menu.poll(pad([0, 9]), 0.016)).toEqual([]);
    expect(menu.poll(pad([0]), 0.1)).toEqual([]);
    expect(menu.poll(pad(), 0.2)).toEqual([]);
    expect(menu.poll(pad([0]), 0.3)).toEqual(['press']);
  });

  it('moves nothing for a stick still steering as a sheet opens, until it comes back to the middle', () => {
    const menu = createPadMenu();
    menu.poll(null, 0);
    expect(menu.poll(pad([9], [0.8, 0.6]), 0.016)).toEqual([]);
    expect(menu.poll(pad([], [0.8, 0.6]), 1)).toEqual([]);
    expect(menu.poll(pad([], [0, 0]), 1.1)).toEqual([]);
    expect(menu.poll(pad([], [0, 0.9]), 1.2)).toEqual(['down']);
  });
});

describe('the damage setting', () => {
  it('is on unless switched off, and rejects nonsense', () => {
    expect(DEFAULTS.damage).toBe('on');
    expect(parsePreferences({}).damage).toBe('on');
    expect(parsePreferences({ damage: 'off' }).damage).toBe('off');
    expect(parsePreferences({ damage: false }).damage).toBe('on');
  });
});
