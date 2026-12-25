import { afterEach, describe, expect, it, vi } from 'vitest';
import { autopilot } from '../src/car/autopilot';
import { CARS, carById } from '../src/car/catalog';
import type { CarSpec } from '../src/car/catalog/types';
import { initialDrivetrain, stepDrivetrain, wheelRpm } from '../src/car/drivetrain';
import { NO_CONTROLS, spawn, stepCar, type Controls } from '../src/car/physics';
import { activePad, createGamepadDriver, deadzone, type PadLike } from '../src/core/gamepad';
import { controlsFrom, createInput, type Action } from '../src/core/input';
import { randomStream } from '../src/core/noise';

const DT = 1 / 120;
const gt3 = carById('gt3').spec;
const IDLE_KEYS = controlsFrom(new Set(), false, false);

interface Held {
  readonly stick?: number;
  /** Right and left triggers, 0..1. */
  readonly rt?: number;
  readonly lt?: number;
  /** Indices of the buttons held down. */
  readonly down?: readonly number[];
}

/** A pad in the browser's standard mapping. */
const pad = ({ stick = 0, rt = 0, lt = 0, down = [] }: Held = {}): PadLike => ({
  connected: true,
  mapping: 'standard',
  axes: [stick, 0, 0, 0],
  buttons: Array.from({ length: 17 }, (_, i) => {
    const value = i === 7 ? rt : i === 6 ? lt : down.includes(i) ? 1 : 0;
    return { pressed: value > 0.5, value };
  }),
});

/** One frame: poll the pad, then ask what to drive with. */
function frame(driver: ReturnType<typeof createGamepadDriver>, held: PadLike | null, keys: Controls = IDLE_KEYS): Controls {
  driver.poll(held);
  return driver.drive(keys);
}

describe('the dead zone', () => {
  it('ignores the first 0.12 either way', () => {
    for (const value of [0, 0.05, 0.12, -0.1, -0.12]) expect(deadzone(value)).toBe(0);
  });

  it('rescales the rest to the whole range', () => {
    expect(deadzone(1)).toBe(1);
    expect(deadzone(-1)).toBe(-1);
    expect(deadzone(0.56)).toBeCloseTo(0.5, 6);
    expect(deadzone(-0.56)).toBeCloseTo(-0.5, 6);
  });

  it('treats a broken reading as nothing, and never passes full', () => {
    expect(deadzone(NaN)).toBe(0);
    expect(deadzone(1.4)).toBe(1);
  });
});

describe('the standard mapping', () => {
  it('steers with the left stick and drives with the triggers, as analogue values', () => {
    const controls = frame(createGamepadDriver(), pad({ stick: -0.56, rt: 0.56, lt: 0.34 }));
    expect(controls.steer).toBeCloseTo(-0.5, 6);
    expect(controls.throttle).toBeGreaterThan(0.45);
    expect(controls.throttle).toBeLessThan(0.55);
    expect(controls.brake).toBeGreaterThan(0.2);
    expect(controls.brake).toBeLessThan(0.3);
    expect(controls.analogue).toBe(true);
    expect(controls.handbrake).toBe(false);
  });

  it('holds the handbrake with A', () => {
    expect(frame(createGamepadDriver(), pad({ down: [0] })).handbrake).toBe(true);
  });

  it('shifts once per bumper press', () => {
    const driver = createGamepadDriver();
    const first = frame(driver, pad({ down: [5] }));
    expect([first.shiftUp, first.shiftDown]).toEqual([true, false]);
    expect(frame(driver, pad({ down: [5] })).shiftUp).toBe(false);
    frame(driver, pad());
    expect(frame(driver, pad({ down: [4] })).shiftDown).toBe(true);
  });

  it('keeps a shift press until the controls are read', () => {
    const driver = createGamepadDriver();
    driver.poll(pad({ down: [5] }));
    driver.poll(pad());
    expect(driver.drive(IDLE_KEYS).shiftUp).toBe(true);
    expect(driver.drive(IDLE_KEYS).shiftUp).toBe(false);
  });

  it('gives Y, X, B and Start as one action per press', () => {
    const driver = createGamepadDriver();
    expect(driver.poll(pad({ down: [3] }))).toEqual(['camera']);
    expect(driver.poll(pad({ down: [3] }))).toEqual([]);
    expect(driver.poll(pad({ down: [2] }))).toEqual(['reset']);
    expect(driver.poll(pad({ down: [9] }))).toEqual(['menu']);
    // B starts a race beside a rival, as Enter does.
    expect(driver.poll(pad({ down: [1] }))).toEqual(['race']);
    // Up and down on the D-pad call for help on patrol.
    expect(driver.poll(pad({ down: [8, 12] }))).toEqual(['roadblock']);
    expect(driver.poll(pad({ down: [13] }))).toEqual(['spikes']);
  });

  it('pulls all the way to full and lets go to nothing', () => {
    const driver = createGamepadDriver();
    for (const rt of [0.3, 0.6, 0.9]) frame(driver, pad({ rt }));
    expect(frame(driver, pad({ rt: 1, lt: 1 }))).toMatchObject({ throttle: 1, brake: 1 });
    // Some triggers stop a hair short of 1.
    expect(frame(driver, pad({ rt: 0.99 })).throttle).toBe(1);
    expect(frame(driver, pad({ rt: 0.05 })).throttle).toBe(0);
  });

  it('holds the pedal still under a trembling finger', () => {
    const driver = createGamepadDriver();
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const value = frame(driver, pad({ rt: 0.5 + (i % 2 ? 0.02 : -0.02) })).throttle;
      if (i > 2) seen.add(value);
    }
    expect(seen.size).toBe(1);
  });
});

describe('keyboard and pad together', () => {
  const keys = controlsFrom(new Set(['KeyW', 'KeyA']), false, false);

  it('leaves the keyboard exactly as it was with no pad', () => {
    const driver = createGamepadDriver();
    expect(frame(driver, null, keys)).toBe(keys);
    expect(frame(driver, null)).toBe(IDLE_KEYS);
  });

  it('leaves the keyboard alone beside a resting pad that drifts', () => {
    const driver = createGamepadDriver();
    const resting = pad({ stick: 0.09, rt: 0.04 });
    expect(frame(driver, resting, keys)).toBe(keys);
    expect(frame(driver, resting)).toBe(IDLE_KEYS);
  });

  it('gives the wheel to whichever was used last', () => {
    const driver = createGamepadDriver();
    expect(frame(driver, pad({ stick: 1 })).analogue).toBe(true);
    // Both at once: a held key wins.
    expect(frame(driver, pad({ stick: 1 }), keys)).toBe(keys);
    // The key let go and the stick still over.
    expect(frame(driver, pad({ stick: 1 }))).toMatchObject({ steer: 1, analogue: true });
  });

  it('stays analogue as the stick comes back to the middle', () => {
    const driver = createGamepadDriver();
    frame(driver, pad({ stick: 1, rt: 1 }));
    expect(frame(driver, pad())).toMatchObject({ steer: 0, throttle: 0, analogue: true });
  });

  it('goes back to the keyboard when the pad is unplugged', () => {
    const driver = createGamepadDriver();
    frame(driver, pad({ rt: 1 }));
    expect(frame(driver, null)).toBe(IDLE_KEYS);
  });

  it('adds a bumper press to the keyboard controls', () => {
    const driver = createGamepadDriver();
    expect(frame(driver, pad({ down: [5] }), keys)).toMatchObject({ throttle: 1, steer: -1, shiftUp: true });
  });

  it('picks a connected pad with the standard mapping', () => {
    const other = { ...pad(), mapping: '' };
    const gone = { ...pad(), connected: false };
    const good = pad();
    expect(activePad([null, other, gone, good])).toBe(good);
    expect(activePad([null, other, gone])).toBeNull();
  });
});

describe('the pad through the game input', () => {
  afterEach(() => vi.unstubAllGlobals());

  const wired = (held: () => PadLike | null) => {
    vi.stubGlobal('addEventListener', () => {});
    vi.stubGlobal('navigator', { getGamepads: () => [held()] });
    const actions: Action[] = [];
    const surface = { addEventListener: () => {} } as unknown as HTMLElement;
    const input = createInput(surface, { action: (a) => actions.push(a), look: () => {}, zoom: () => {} });
    return { input, actions };
  };

  it('drives and presses buttons while the game has the controls', () => {
    const { input, actions } = wired(() => pad({ rt: 1, down: [3] }));
    input.driving = true;
    expect(input.read()).toMatchObject({ throttle: 1, analogue: true });
    expect(actions).toEqual(['camera']);
  });

  it('steps through targets once per d-pad press, leaving menus alone', () => {
    let held = pad({ down: [14] });
    const { input, actions } = wired(() => held);
    input.read();
    expect(actions).toEqual([]);
    input.driving = true;
    held = pad({ down: [15] });
    input.read();
    input.read();
    held = pad({ down: [14] });
    input.read();
    expect(actions).toEqual(['targetNext', 'targetPrev']);
  });

  it('only opens and closes the menu from a menu', () => {
    let held = pad({ rt: 1, down: [2, 3, 5] });
    const { input, actions } = wired(() => held);
    expect(input.read()).toMatchObject({ throttle: 0, shiftUp: false });
    expect(actions).toEqual([]);
    held = pad({ down: [9] });
    input.read();
    expect(actions).toEqual(['menu']);
  });

  it('does not save a bumper press from a menu for later', () => {
    let held = pad({ down: [5] });
    const { input } = wired(() => held);
    input.read();
    held = pad();
    input.driving = true;
    expect(input.read().shiftUp).toBe(false);
  });

  it('carries on without a pad where the browser refuses to list them', () => {
    const { input } = wired(() => null);
    vi.stubGlobal('navigator', { getGamepads: () => { throw new Error('SecurityError'); } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    input.driving = true;
    expect(input.read()).toMatchObject({ throttle: 0, steer: 0 });
    input.read();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('roadside target controls', () => {
  afterEach(() => vi.unstubAllGlobals());

  function controls() {
    const keys = new EventTarget();
    vi.stubGlobal('addEventListener', keys.addEventListener.bind(keys));
    const surface = Object.assign(new EventTarget(), { setPointerCapture: vi.fn() }) as unknown as HTMLElement;
    const commit = vi.fn(), pick = vi.fn(() => commit), look = vi.fn(), zoom = vi.fn();
    const actions: Action[] = [];
    const input = createInput(surface, { action: (a) => actions.push(a), look, zoom, pick });
    const press = (code: string, repeat = false) =>
      keys.dispatchEvent(Object.assign(new Event('keydown'), { code, repeat }));
    const pointer = (type: string, x = 40, button = 0) =>
      surface.dispatchEvent(Object.assign(new Event(type), { isPrimary: true, pointerId: 1, button, clientX: x, clientY: 50 }));
    return { input, actions, press, pointer, pick, commit, look };
  }

  it('cycles with Z and X only while driving, ignoring repeats', () => {
    const { input, actions, press } = controls();
    press('KeyZ');
    input.driving = true;
    press('KeyX');
    press('KeyX', true);
    press('KeyZ');
    expect(actions).toEqual(['targetNext', 'targetPrev']);
  });

  it('picks at the original press location after a primary tap', () => {
    const { input, pointer, pick, commit } = controls();
    input.driving = true;
    pointer('pointerdown');
    expect(pick).toHaveBeenCalledWith(40, 50);
    expect(commit).not.toHaveBeenCalled();
    pointer('pointerup', 42);
    expect(pick).toHaveBeenCalledOnce();
    expect(commit).toHaveBeenCalledOnce();
  });

  it('keeps camera drags, cancellations, secondary clicks and paused taps from picking', () => {
    const { input, pointer, commit, look } = controls();
    input.driving = true;
    pointer('pointerdown');
    pointer('pointermove', 60);
    pointer('pointerup');
    expect(look).toHaveBeenCalledOnce();
    pointer('pointerdown');
    pointer('pointercancel');
    pointer('pointerup');
    pointer('pointerdown', 40, 2);
    pointer('pointerup', 40, 2);
    input.driving = false;
    pointer('pointerdown');
    pointer('pointerup');
    expect(commit).not.toHaveBeenCalled();
  });
});

describe('analogue controls reach the car without keyboard smoothing', () => {
  const settings = { spec: gt3, assist: 'full', transmission: 'auto' } as const;
  const run = (controls: Controls, seconds: number, from = spawn(0)) => {
    let car = from;
    for (let t = 0; t < seconds - DT / 2; t += DT) car = stepCar(car, controls, settings, DT).car;
    return car;
  };
  const half: Controls = { ...NO_CONTROLS, steer: 0.5, throttle: 0.5, analogue: true };

  it('puts the wheel and pedals where the hands are within a tenth of a second', () => {
    const car = run(half, 0.1);
    expect(car.steerPosition).toBeCloseTo(0.5, 6);
    expect(car.throttle).toBeGreaterThan(0.47);
    const braking = run({ ...NO_CONTROLS, brake: 0.6, analogue: true }, 0.1);
    expect(braking.brake).toBeGreaterThan(0.56);
  });

  it('follows the stick back just as fast', () => {
    const turned = run({ ...NO_CONTROLS, steer: 1, analogue: true }, 0.2);
    const back = run({ ...NO_CONTROLS, steer: 0.2, analogue: true }, 0.1, turned);
    expect(back.steerPosition).toBeCloseTo(0.2, 6);
  });

  it('keeps the keyboard wheel at its own rate', () => {
    expect(run({ ...NO_CONTROLS, steer: 1 }, 0.1).steerPosition).toBeCloseTo(0.31, 6);
  });
});

/** A trigger held at `at` by a finger that trembles by up to 0.022 either way. */
function trembling(at: number, seed: number): () => number {
  const driver = createGamepadDriver();
  const random = randomStream(seed);
  return () => frame(driver, pad({ rt: at + (random() - 0.5) * 0.044 })).throttle;
}

const electric: CarSpec = {
  ...gt3, name: 'two speeds, 16,000 rpm', idleRpm: 0, launchRpm: 0, redlineRpm: 16000,
  torque: [[0, 650], [16000, 400]], gears: [1.93, 1], finalDrive: 8, topSpeed: 69.4,
};
const SPECS: readonly CarSpec[] = [...CARS.map((car) => car.spec), electric];

describe('the automatic box does not hunt under an analogue trigger', () => {
  // Around the dead zone and the lift-off point, the light-pedal change points and the kickdown.
  const TRIGGERS = [0.15, 0.16, 0.2, 0.28, 0.34, 0.4, 0.46, 0.52, 0.56, 0.7, 0.85, 0.91, 0.93, 1];

  for (const spec of SPECS) {
    it(`at a held speed: ${spec.name}`, () => {
      const hunting: string[] = [];
      for (const at of TRIGGERS) {
        for (let speed = 4; speed <= spec.topSpeed; speed += 1.5) {
          const throttle = trembling(at, 11);
          let d = { ...initialDrivetrain, gear: 1, rpm: wheelRpm(spec, speed, 1) };
          let last: 'up' | 'down' | null = null;
          for (let i = 0; i < 600; i++) {
            const pedal = throttle();
            const step = stepDrivetrain(spec, d, { throttle: pedal, pedal, brake: 0, shiftUp: false, shiftDown: false }, speed, speed, 'auto', false, DT);
            d = step.drivetrain;
            if (!step.shift) continue;
            if (last && last !== step.shift) {
              hunting.push(`${speed} m/s, trigger ${at}`);
              break;
            }
            last = step.shift;
          }
        }
      }
      expect(hunting.slice(0, 5)).toEqual([]);
    });

    it(`while the car pulls away: ${spec.name}`, () => {
      for (const at of [0.16, 0.34, 0.46, 0.56, 0.93]) {
        const throttle = trembling(at, 23);
        let car = spawn(0);
        let last: { shift: 'up' | 'down'; at: number } | null = null;
        let hitAt = -Infinity;
        for (let t = 0; t < 25; t += DT) {
          const steer = autopilot(spec, car, 200).steer;
          const step = stepCar(car, { ...NO_CONTROLS, steer, throttle: throttle(), analogue: true }, { spec, assist: 'full', transmission: 'auto' }, DT);
          car = step.car;
          const { shift, impact, scrape } = step.telemetry;
          // A change forced by a rail hit, and the change back from it, are no hunt.
          if (impact > 0 || scrape > 0) {
            last = null;
            hitAt = t;
          }
          if (!shift || t - hitAt < 0.5) continue;
          if (last && last.shift !== shift) expect(t - last.at, `trigger ${at} at ${t.toFixed(2)} s`).toBeGreaterThan(2);
          last = { shift, at: t };
        }
      }
    });
  }
});
