import { describe, expect, it } from 'vitest';
import { autopilot } from '../src/car/autopilot';
import { collideWithBarriers } from '../src/car/barriers';
import { CARS, carById } from '../src/car/catalog';
import type { CarSpec } from '../src/car/catalog/types';
import { initialDrivetrain, stepDrivetrain, wheelRpm } from '../src/car/drivetrain';
import { NO_CONTROLS, spawn, speedOf, stepCar, type CarState, type Controls, type Settings } from '../src/car/physics';
import { contactOffset } from '../src/car/sparks';
import { engineTorque } from '../src/car/spec';
import { createSimulation } from '../src/game/simulation';
import { collide, playerBox } from '../src/traffic/sim/collision';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { barrierSea } from '../src/world/lanes';
import { BARRIER_SEA, roadHeading, toRoadCoords } from '../src/world/road';

const DT = 1 / 120;
const gt3 = carById('gt3').spec;
const full: Settings = { spec: gt3, assist: 'full', transmission: 'auto' };

function run(
  start: CarState, seconds: number, controls: (car: CarState, t: number) => Partial<Controls>,
  settings: Settings = full, watch?: (car: CarState) => void,
): CarState {
  let car = start;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    car = stepCar(car, { ...NO_CONTROLS, ...controls(car, i * DT) }, settings, DT).car;
    watch?.(car);
  }
  return car;
}

describe('catalog', () => {
  it('falls back to the GT3 for an unknown id', () => {
    expect(carById('nope').spec.id).toBe('gt3');
    expect(carById('').spec.id).toBe('gt3');
    expect(carById('gt3').spec.name).toBe('Mercedes-AMG GT3');
  });

  it('lists each car once, with figures that agree with each other', () => {
    expect(new Set(CARS.map((c) => c.spec.id)).size).toBe(CARS.length);
    for (const { spec, look } of CARS) {
      expect(spec.toFront + spec.toRear, spec.id).toBeCloseTo(spec.wheelbase, 2);
      expect(spec.frontDrive, spec.id).toBeGreaterThanOrEqual(0);
      expect(spec.frontDrive, spec.id).toBeLessThanOrEqual(0.5);
      expect(look.model, spec.id).toMatch(/\.glb$/);
    }
  });

  describe.each(CARS.map((car) => [car.spec.id, car.spec] as const))('%s', (_id, spec) => {
    const rising = (list: readonly number[]): boolean => list.every((v, i) => i === 0 || v > list[i - 1]!);

    it('has forward gears in falling order', () => {
      expect(spec.gears.length).toBeGreaterThan(0);
      expect(rising(spec.gears.map((ratio) => -ratio))).toBe(true);
      expect(spec.gears[spec.gears.length - 1]).toBeGreaterThan(0);
    });

    it('has a torque curve in rising order of engine speed', () => {
      expect(spec.torque.length).toBeGreaterThan(1);
      expect(rising(spec.torque.map(([rpm]) => rpm))).toBe(true);
    });

    it('idles at or below its launch speed, short of the redline', () => {
      expect(spec.idleRpm).toBeLessThanOrEqual(spec.launchRpm);
      expect(spec.launchRpm).toBeLessThan(spec.redlineRpm);
    });

    it('can reach its top speed in top gear without passing the redline', () => {
      expect(wheelRpm(spec, spec.topSpeed, spec.gears.length)).toBeLessThanOrEqual(spec.redlineRpm);
    });
  });

  it('reads torque from the car it is given', () => {
    expect(engineTorque(gt3, 5000)).toBe(655);
    expect(engineTorque(gt3, -100)).toBe(330);
    expect(engineTorque(gt3, 99999)).toBe(330);
    expect(engineTorque({ ...gt3, torque: [[0, 100], [10000, 200]] }, 5000)).toBe(150);
  });
});

/**
 * Recorded from the hard-coded GT3 before cars became data, the first again once the aids
 * began holding the tail under braking. All stay in the first 900 m.
 */
describe('the GT3 drives as it did before', () => {
  const matches = (car: CarState, x: number, z: number, heading: number): void => {
    expect(Math.hypot(car.x - x, car.z - z)).toBeLessThan(0.01);
    expect(Math.abs(car.heading - heading)).toBeLessThan(0.001);
  };

  it('through throttle, steering into the rail, and braking into reverse', () => {
    const car = run(spawn(0), 20, (_, t) => ({
      throttle: t < 15 ? 1 : 0, steer: t >= 5 ? 0.4 : 0, brake: t >= 15 ? 1 : 0,
    }));
    matches(car, -11.555118275517696, -644.4420262877949, -0.255811664075527);
  });

  it('with the help off, through a handbrake slide', () => {
    const car = run(spawn(0), 12, (_, t) => ({
      throttle: t < 8 ? 1 : 0, steer: t > 3 && t < 5 ? 0.5 : t > 5 && t < 6 ? -0.5 : 0,
      handbrake: t > 4 && t < 4.6, brake: t >= 8 ? 1 : 0,
    }), { spec: gt3, assist: 'off', transmission: 'auto' });
    // Re-recorded on 2026-12-01: wheelspin on the limiter no longer holds first after the slide
    // (was -4.133920980433213, -176.28598678766093, 0.01501196923179915).
    // Again on 2026-12-13: the box changes up off the limiter whatever the road speed and does
    // not change down while the wheels spin (was -3.8837172435687197, -181.92887291214106, -0.023147880365941287).
    matches(car, -3.883403806136081, -182.03382738217732, -0.023181052549118064);
  });

  it('under the autopilot', () => {
    const car = run(spawn(0), 20, (c) => autopilot(gt3, c));
    // Re-recorded on 2026-11-28: a light pedal now changes up early, so the cruise is
    // no longer held in second (was 6.0541076123492354, -554.4664595775154, -0.1988949300554923).
    // Again on 2026-11-28: the autopilot pulls back to the lane centre harder
    // (was 6.468186691454974, -552.2223121866414, -0.19286540719900547).
    matches(car, 6.1863781845508345, -552.1875931734168, -0.19302248418575507);
  });
});

describe('a very fast car', () => {
  const fast: CarSpec = { ...gt3, topSpeed: 133 };

  it('is held by the sea barrier at 133 m/s and 30 degrees', () => {
    for (const s of [200, 2400, 5150, 8000]) {
      const start = {
        ...spawn(s), heading: roadHeading(s) + Math.PI / 6, vf: 133, drivetrain: { ...initialDrivetrain, gear: 6 },
      };
      /** How far past the barrier, wherever the road has it, the car's centre is; negative inside. */
      const past = (car: CarState): number => {
        const at = toRoadCoords(car.x, car.z);
        return at.u - barrierSea(at.s);
      };
      let furthest = -Infinity;
      const end = run(start, 2, () => ({ throttle: 1 }), { spec: fast, assist: 'full', transmission: 'auto' }, (car) => {
        furthest = Math.max(furthest, past(car));
      });
      expect(furthest, `s=${s}`).toBeLessThan(0);
      expect(furthest, `s=${s}`).toBeGreaterThan(-2.6);
      expect(past(end), `s=${s}`).toBeLessThan(0);
    }
  });

  it('is held to its limiter', () => {
    const limited: CarSpec = { ...gt3, topSpeed: 40 };
    let fastest = 0;
    run(spawn(0), 30, (car) => ({ steer: autopilot(limited, car, 200).steer, throttle: 1 }),
      { spec: limited, assist: 'full', transmission: 'auto' }, (car) => {
        fastest = Math.max(fastest, speedOf(car));
      });
    expect(fastest).toBeGreaterThan(39.5);
    expect(fastest).toBeLessThan(40.5);
  });
});

describe('front drive', () => {
  /** Enough torque to overwhelm one axle in the low gears. */
  const strong: CarSpec = { ...gt3, torque: gt3.torque.map(([rpm, nm]) => [rpm, nm * 2.2] as const) };
  const awd: CarSpec = { ...strong, frontDrive: 0.45 };
  const loose = (spec: CarSpec): Settings => ({ spec, assist: 'off', transmission: 'auto' });

  const timeTo = (spec: CarSpec, settings: Settings): number => {
    let car = spawn(0);
    for (let t = 0; t < 20; t += DT) {
      car = stepCar(car, { ...NO_CONTROLS, steer: autopilot(spec, car, 200).steer, throttle: 1 }, settings, DT).car;
      if (speedOf(car) >= 27.8) return t;
    }
    return Infinity;
  };

  it('puts more of a big engine on the road', () => {
    for (const assist of ['full', 'off'] as const) {
      const rear = timeTo(strong, { spec: strong, assist, transmission: 'auto' });
      const all = timeTo(awd, { spec: awd, assist, transmission: 'auto' });
      expect(all, assist).toBeLessThan(rear - 0.15);
    }
  });

  it('pulls the car through a powered turn instead of letting the tail go', () => {
    const worstSlip = (spec: CarSpec): number => {
      let worst = 0;
      run({ ...spawn(0), vf: 14 }, 0.8, () => ({ steer: 0.5, throttle: 1 }), loose(spec), (car) => {
        worst = Math.max(worst, Math.abs(Math.atan2(car.vr, Math.abs(car.vf))));
      });
      return worst;
    };
    expect(worstSlip(awd)).toBeLessThan(worstSlip(strong));
  });

  it('stays finite while the keys are mashed, and reverses', () => {
    for (const assist of ['full', 'sport', 'off'] as const) {
      run(spawn(500), 20, (_, t) => ({
        steer: Math.sin(t * 2.3) > 0 ? 1 : -1, throttle: Math.sin(t * 0.7) > -0.5 ? 1 : 0,
        brake: Math.sin(t * 1.1) > 0.85 ? 1 : 0, handbrake: Math.sin(t * 0.9) > 0.92,
      }), { spec: awd, assist, transmission: 'auto' }, (car) => {
        expect(Number.isFinite(car.x + car.z + car.vf + car.vr + car.yawRate)).toBe(true);
        expect(Math.abs(car.yawRate)).toBeLessThan(5);
      });
    }
    expect(run(spawn(100), 3, () => ({ brake: 1 }), { spec: awd, assist: 'full', transmission: 'auto' }).vf).toBeLessThan(-1.5);
  });
});

describe('every system reads the car it is given', () => {
  const wide: CarSpec = { ...gt3, halfWidth: 1.4, halfLength: 2.9 };
  const off = { throttle: 0, brake: 0, shiftUp: false, shiftDown: false };

  it('in the gearbox', () => {
    const short = { ...gt3, finalDrive: gt3.finalDrive * 2 };
    expect(wheelRpm(short, 30, 3)).toBeCloseTo(wheelRpm(gt3, 30, 3) * 2, 6);
    const idling = stepDrivetrain({ ...gt3, idleRpm: 900 }, initialDrivetrain, off, 0, 0, 'auto', false, DT);
    expect(idling.drivetrain.rpm).toBeCloseTo(900, 6);
  });

  it('kicking down only as far as the engine can pull', () => {
    const lazy: CarSpec = { ...gt3, redlineRpm: 6800 };
    for (let speed = 20; speed < 60; speed += 0.5) {
      const d = { ...initialDrivetrain, gear: 6, rpm: wheelRpm(lazy, speed, 6) };
      const step = stepDrivetrain(lazy, d, { ...off, throttle: 1 }, speed, speed, 'auto', false, DT);
      if (step.shift === 'down') expect(wheelRpm(lazy, speed, step.drivetrain.gear), `${speed}`).toBeLessThan(6100);
    }
  });

  it('never changing gear in a single speed car', () => {
    const single: CarSpec = { ...gt3, gears: [1], idleRpm: 0, redlineRpm: 20000, torque: [[0, 600], [20000, 600]] };
    let d = initialDrivetrain;
    for (let speed = 0; speed < 80; speed += 0.2) {
      const step = stepDrivetrain(single, d, { ...off, throttle: 1 }, speed, speed, 'auto', false, DT);
      expect(step.shift).toBeNull();
      d = step.drivetrain;
    }
  });

  it('at the barriers', () => {
    const pose = { ...spawn(0, BARRIER_SEA - 1.2), vf: 20 };
    expect(collideWithBarriers(gt3, pose).pose).toEqual(pose);
    expect(toRoadCoords(collideWithBarriers(wide, pose).pose.x, pose.z).u).toBeLessThan(BARRIER_SEA - 1.35);
  });

  it('in its collision box and the sparks it throws', () => {
    expect(playerBox(wide, spawn(0))).toMatchObject({ halfWidth: 1.4, halfLength: 2.9 });
    const shoved = { ...spawn(0), vf: 12 };
    const tail = contactOffset(wide, shoved, 8);
    expect(Math.hypot(tail.x, tail.z)).toBeCloseTo(2.9, 6);
  });

  it('when traffic hits it', () => {
    const van = createVehicle(1, 1, 4.6, createRandom(3), [], 4);
    const player = { ...spawn(0), vf: 30 };
    const light = collide(gt3, player, van)!;
    const heavy = collide({ ...gt3, mass: 4000, yawInertia: 5000 }, player, van)!;
    expect(heavy.player.vf).toBeGreaterThan(light.player.vf + 2);
  });

  it('idling at its own speed before the first physics step', () => {
    const simulation = createSimulation(100);
    simulation.advance(0.001, NO_CONTROLS, { ...full, spec: { ...gt3, idleRpm: 900 } }, false);
    expect(simulation.view.drivetrain.rpm).toBe(900);
  });

  it('idling still as soon as the car is put back on the road', () => {
    const simulation = createSimulation(100);
    simulation.advance(0.05, NO_CONTROLS, { ...full, spec: { ...gt3, idleRpm: 900 } }, false);
    simulation.reset(300);
    expect(simulation.view.drivetrain.rpm).toBe(900);
  });

  it('idling in the frame that recovers a stuck car', () => {
    const simulation = createSimulation(100, [{ autopilotLimit: () => 0 }]);
    let recovered = false;
    for (let t = 0; t < 40 && !recovered; t += 0.05) {
      recovered = simulation.advance(0.05, NO_CONTROLS, full, true).recovered === true;
    }
    expect(recovered).toBe(true);
    expect(simulation.view.drivetrain.rpm).toBe(gt3.idleRpm);
  });

  it('through the simulation, self-driving included', () => {
    const seen: string[] = [];
    const simulation = createSimulation(100, [{ collide: (_car, _dt, spec) => { seen.push(spec.name); return null; } }]);
    const other: Settings = { spec: { ...gt3, name: 'Other' }, assist: 'off', transmission: 'manual' };
    simulation.advance(0.05, NO_CONTROLS, other, false);
    simulation.advance(0.05, NO_CONTROLS, other, true);
    expect(seen.length).toBeGreaterThan(8);
    expect(new Set(seen)).toEqual(new Set(['Other']));
  });
});
