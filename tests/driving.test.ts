import { describe, expect, it } from 'vitest';
import { initialDrivetrain, stepDrivetrain, wheelRpm } from '../src/car/drivetrain';
import { GT3 } from '../src/car/catalog/gt3';
import { NO_CONTROLS, spawn, speedOf, stepCar, type CarState, type Controls, type Settings } from '../src/car/physics';
import { createSimulation } from '../src/game/simulation';
import { barrierSea } from '../src/world/lanes';
import { openLanes } from '../src/world/lanes';
import { BARRIER_SEA, roadHeading, toRoadCoords } from '../src/world/road';
import { wrapAngle } from '../src/core/math';

const DT = 1 / 120;
const full: Settings = { spec: GT3.spec, assist: 'full', transmission: 'auto' };

function run(
  start: CarState, seconds: number, controls: (car: CarState, t: number) => Partial<Controls>,
  settings: Settings = full, watch?: (car: CarState, t: number) => void,
): CarState {
  let car = start;
  for (let t = 0; t < seconds; t += DT) {
    car = stepCar(car, { ...NO_CONTROLS, ...controls(car, t) }, settings, DT).car;
    watch?.(car, t);
  }
  return car;
}

const bodySlip = (car: CarState): number => (speedOf(car) < 2 ? 0 : Math.abs(Math.atan2(car.vr, car.vf)));
const moving = (s: number, vf: number, gear = 2): CarState =>
  ({ ...spawn(s, 0), vf, drivetrain: { ...initialDrivetrain, gear } });

describe('reversing', () => {
  it('does not spin when steering at speed, with or without help', () => {
    for (const assist of ['full', 'sport', 'off'] as const) {
      for (const s of [8000, 2180]) {
        for (const steer of [1, -1]) {
          let worst = 0;
          run(moving(s, -9, -1), 1, () => ({ steer, brake: 0.5 }), { spec: GT3.spec, assist, transmission: 'auto' }, (car) => {
            worst = Math.max(worst, Math.abs(car.yawRate));
          });
          expect(worst, `${assist} ${s} ${steer}`).toBeLessThan(1.8);
        }
      }
    }
  });

  it('turns the tail towards the side steered, like a real car', () => {
    const car = run(moving(100, -4, -1), 0.8, () => ({ steer: 1, brake: 0.4 }));
    expect(wrapAngle(car.heading - roadHeading(100))).toBeLessThan(-0.15);
  });
});

describe('handbrake with help on', () => {
  for (const assist of ['full', 'sport'] as const) {
    it(`never spins in ${assist}, however long it is held`, () => {
      // One lane each way: the barriers are near enough to catch a long slide.
      for (const s of [200, 8000]) {
        for (const hold of [0.4, 1, 2.5]) {
          for (const steer of [1, -1]) {
            for (const throttle of [0, 1]) {
              let worst = 0;
              run(moving(s, 25, 3), 4, (_, t) => (t < hold
                ? { steer, handbrake: true, throttle }
                : { steer: t < hold + 0.4 ? -steer : 0, throttle: 1 }), { spec: GT3.spec, assist, transmission: 'auto' }, (car) => {
                worst = Math.max(worst, bodySlip(car));
              });
              expect(worst, `${s} hold ${hold} steer ${steer} throttle ${throttle}`).toBeLessThan(0.75);
            }
          }
        }
      }
    });
  }

  it('slides further with room to, on a wide stretch, and still comes back', () => {
    expect(openLanes(2180)).toBe(2);
    for (const assist of ['full', 'sport'] as const) {
      for (const hold of [0.4, 1, 2.5]) {
        for (const steer of [1, -1]) {
          let worst = 0;
          const end = run(moving(2180, 25, 3), 4, (_, t) => (t < hold
            ? { steer, handbrake: true }
            : { steer: t < hold + 0.4 ? -steer : 0, throttle: 1 }), { spec: GT3.spec, assist, transmission: 'auto' }, (car) => {
            worst = Math.max(worst, bodySlip(car));
          });
          expect(worst, `${assist} hold ${hold} steer ${steer}`).toBeLessThan(0.9);
          expect(bodySlip(end), `${assist} hold ${hold} steer ${steer}`).toBeLessThan(0.1);
        }
      }
    }
  });

  it('lets throttle sustain the slide', () => {
    const coast = run(moving(8000, 25, 3), 0.9, () => ({ steer: 0.4, handbrake: true }));
    const powered = run(moving(8000, 25, 3), 0.9, () => ({ steer: 0.4, handbrake: true, throttle: 1 }));
    expect(speedOf(powered)).toBeGreaterThan(speedOf(coast) + 1);
  });

  it('never spins on Full from mashed keys', () => {
    let seed = 7;
    const next = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let keys: Partial<Controls> = {};
    let until = 0;
    let worst = 0;
    let previous = moving(500, 20, 2);
    // A hard hit on a rail may turn the car round; only the keys are on trial here.
    let hitAt = -10;
    run(previous, 90, (_, t) => {
      if (t >= until) {
        until = t + 0.08 + next() * 0.9;
        keys = {
          steer: Math.floor(next() * 3) - 1, throttle: next() < 0.7 ? 1 : 0,
          brake: next() < 0.15 ? 1 : 0, handbrake: next() < 0.15,
        };
      }
      return keys;
    }, full, (car, t) => {
      if (speedOf(previous) - speedOf(car) > 1) hitAt = t;
      if (car.drivetrain.gear > 0 && t > hitAt + 2) worst = Math.max(worst, bodySlip(car));
      previous = car;
    });
    expect(worst).toBeLessThan(0.8);
  });
});

describe('leaning on a barrier', () => {
  it('keeps gathering speed from rest with throttle and steering into the rail', () => {
    for (const s of [2400, 3140]) {
      const start = spawn(s, barrierSea(s) - 1.05);
      const car = run(start, 3, () => ({ steer: 1, throttle: 1 }));
      expect(speedOf(car), `s=${s}`).toBeGreaterThan(8);
    }
  });

  it('scrubs only moderately when scraping at speed on the throttle', () => {
    const start = { ...spawn(2400, BARRIER_SEA - 1.1), vf: 38, drivetrain: { ...initialDrivetrain, gear: 4 } };
    let touched = false;
    const car = run(start, 2.5, () => ({ steer: 0.5, throttle: 1 }), full, (c) => {
      touched ||= toRoadCoords(c.x, c.z).u > BARRIER_SEA - 1.3;
    });
    expect(touched).toBe(true);
    expect(speedOf(car)).toBeGreaterThan(31);
  });
});

describe('automatic gearbox', () => {
  const off = { throttle: 0, brake: 0, shiftUp: false, shiftDown: false };

  it('holds the gear when the throttle is lifted', () => {
    let d = { ...initialDrivetrain, gear: 4, rpm: 6500 };
    const speed = 50;
    for (let t = 0; t < 2; t += DT) d = stepDrivetrain(GT3.spec, d, off, speed, speed, 'auto', false, DT).drivetrain;
    expect(d.gear).toBe(4);
  });

  it('still changes up off the throttle just under the redline', () => {
    const d = { ...initialDrivetrain, gear: 2, rpm: 7400 };
    const speed = (7300 / (2.12 * 3.55)) * ((Math.PI * 2) / 60) * 0.35;
    expect(stepDrivetrain(GT3.spec, d, off, speed, speed, 'auto', false, DT).drivetrain.gear).toBe(3);
  });

  it('kicks down straight to a pulling gear', () => {
    const d = { ...initialDrivetrain, gear: 6, rpm: 3200 };
    const step = stepDrivetrain(GT3.spec, d, { ...off, throttle: 1 }, 30, 30, 'auto', false, DT);
    expect(step.drivetrain.gear).toBeLessThanOrEqual(3);
    expect(step.shift).toBe('down');
  });
});

describe('what the driver hears about', () => {
  it('reports which side is on the rumble strip', () => {
    const feel = (u: number): number =>
      stepCar({ ...moving(100, 20), x: spawn(100, u).x }, NO_CONTROLS, full, DT).telemetry.rumble;
    expect(feel(1.9)).toBe(0);
    expect(feel(3.4)).toBe(1);
    expect(feel(-3.4)).toBe(-1);
  });

  it('does not hiss the tyres for ordinary hard braking in a straight line', () => {
    let car = moving(60, 30, 3);
    let worst = 0;
    for (let i = 0; i < 120; i++) {
      const step = stepCar(car, { ...NO_CONTROLS, brake: 1 }, full, DT);
      car = step.car;
      worst = Math.max(worst, step.telemetry.slip);
    }
    expect(worst).toBeLessThan(0.15);
  });

  it('leaves vehicle collisions to the traffic, not the guardrail clang', () => {
    const bump = createSimulation(100, [{ collide: (car) => ({ car, impact: 9 }) }]);
    expect(bump.advance(0.05, NO_CONTROLS, full, false).impact).toBe(0);
  });
});

describe('lifting off after a pull', () => {
  it('stays in the gear it was in the moment the key was released', () => {
    for (const release of [3, 4.2, 5, 5.6, 6.3, 7.1]) {
      let car = spawn(300);
      for (let t = 0; t < release; t += DT) car = stepCar(car, { ...NO_CONTROLS, throttle: 1 }, full, DT).car;
      const { gear } = car.drivetrain;
      // Right at the limiter a change up is still due.
      if (wheelRpm(GT3.spec, car.vf + car.wheelSpin, gear) >= GT3.spec.redlineRpm - 300) continue;
      for (let t = 0; t < 1.5; t += DT) {
        car = stepCar(car, NO_CONTROLS, full, DT).car;
        expect(car.drivetrain.gear, `released at ${release}s`).toBeLessThanOrEqual(gear);
      }
    }
  });
});
