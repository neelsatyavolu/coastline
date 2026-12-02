import { describe, expect, it } from 'vitest';
import { autopilot } from '../src/car/autopilot';
import { CARS, carById } from '../src/car/catalog';
import type { CarSpec } from '../src/car/catalog/types';
import { initialDrivetrain, stepDrivetrain, wheelRpm } from '../src/car/drivetrain';
import { NO_CONTROLS, spawn, stepCar } from '../src/car/physics';

const DT = 1 / 120;
const gt3 = carById('gt3').spec;

/** Gearboxes unlike the GT3's, standing in for the cars still to come. */
const lazy: CarSpec = {
  ...gt3, name: 'wide ratios, low redline', redlineRpm: 6800, gears: [4.6, 2.3, 1.25, 0.75], topSpeed: 90,
};
const electric: CarSpec = {
  ...gt3, name: 'two speeds, 16,000 rpm', idleRpm: 0, launchRpm: 0, redlineRpm: 16000,
  torque: [[0, 650], [16000, 400]], gears: [1.93, 1], finalDrive: 8, topSpeed: 69.4,
};
const stretched: CarSpec = { ...electric, name: 'two speeds far apart', gears: [2.6, 1] };
const single: CarSpec = {
  ...gt3, name: 'one speed, 20,000 rpm', idleRpm: 0, launchRpm: 0, redlineRpm: 20000,
  torque: [[0, 900], [20000, 500]], gears: [1], finalDrive: 6, topSpeed: 114,
};
const nine: CarSpec = {
  ...gt3, name: 'nine speeds, 8,500 rpm', redlineRpm: 8500, torque: [[0, 900], [6000, 1500], [8500, 1100]],
  gears: [3.8, 2.8, 2.2, 1.8, 1.5, 1.28, 1.1, 0.96, 0.84], finalDrive: 3.3, topSpeed: 110,
};
const SPECS: readonly CarSpec[] = [...CARS.map((car) => car.spec), lazy, electric, stretched, single, nine];

/** True if a list of gears ever changes direction. */
const reverses = (path: readonly number[]): boolean =>
  path.some((gear, i) => i > 1 && Math.sign(gear - path[i - 1]!) !== Math.sign(path[i - 1]! - path[i - 2]!));

/** The gears the automatic box passes through at a held speed and throttle. */
function gearsHeld(spec: CarSpec, speed: number, throttle: number, pedal: number, from: number): number[] {
  // Long enough for every change, each followed by its cooldown.
  const demand = { throttle, pedal, brake: 0, shiftUp: false, shiftDown: false };
  let d = { ...initialDrivetrain, gear: from, rpm: wheelRpm(spec, speed, from) };
  const path = [from];
  for (let i = 0; i < 30; i++) {
    d = stepDrivetrain(spec, d, demand, speed, speed, 'auto', false, 0.35).drivetrain;
    if (d.gear !== path[path.length - 1]) path.push(d.gear);
  }
  return path;
}

describe('the automatic box does not hunt', () => {
  it('between two gears of a high revving car just past the kickdown throttle', () => {
    for (const throttle of [0.91, 0.93]) {
      let d = { ...initialDrivetrain, gear: 2, rpm: wheelRpm(electric, 35.6, 2) };
      let shifts = 0;
      for (let t = 0; t < 5; t += DT) {
        const demand = { throttle, brake: 0, shiftUp: false, shiftDown: false };
        const step = stepDrivetrain(electric, d, demand, 35.6, 35.6, 'auto', false, DT);
        d = step.drivetrain;
        if (step.shift) shifts++;
      }
      expect(shifts, `throttle ${throttle}`).toBeLessThanOrEqual(1);
    }
  });

  for (const spec of SPECS) {
    it(`at any held speed and throttle: ${spec.name}`, () => {
      const hunting: string[] = [];
      for (let percent = 0; percent <= 100; percent++) {
        const throttle = percent / 100;
        // The pedal agrees with the throttle, or has just been let go.
        const pedals = percent % 10 === 0 ? [throttle, 0] : [throttle];
        for (const pedal of pedals) {
          for (let speed = 0; speed <= spec.topSpeed; speed += 0.5) {
            for (let from = 1; from <= spec.gears.length; from++) {
              const path = gearsHeld(spec, speed, throttle, pedal, from);
              if (reverses(path)) hunting.push(`${speed} m/s, throttle ${throttle}, pedal ${pedal}: ${path.slice(0, 5)}`);
            }
          }
        }
      }
      expect(hunting.slice(0, 5)).toEqual([]);
    });

    it(`while the car pulls away on a held pedal: ${spec.name}`, () => {
      for (const pedal of [0.2, 0.35, 0.5, 0.7, 0.91, 0.93, 1]) {
        let car = spawn(0);
        let last: { shift: 'up' | 'down'; at: number } | null = null;
        let hitAt = -Infinity;
        for (let t = 0; t < 30; t += DT) {
          const steer = autopilot(spec, car, 200).steer;
          const step = stepCar(car, { ...NO_CONTROLS, steer, throttle: pedal }, { spec, assist: 'full', transmission: 'auto' }, DT);
          car = step.car;
          const { shift, impact, scrape } = step.telemetry;
          // Hitting a rail changes the speed, so a change just after it, and the change
          // back from that, are no hunt.
          if (impact > 0 || scrape > 0) {
            last = null;
            hitAt = t;
          }
          if (!shift) continue;
          if (t - hitAt < 0.5) continue;
          if (last && last.shift !== shift) expect(t - last.at, `pedal ${pedal} at ${t.toFixed(2)} s`).toBeGreaterThan(2);
          last = { shift, at: t };
        }
      }
    });
  }
});

describe('the automatic box with the help off', () => {
  // These sat in first, tyres alight, until the run ended. The Vanquish, One:1 and Huayra still
  // spin too hard in second for the box to keep it, so they wait in first as before.
  for (const spec of ['laferrari', 'jesko', 'p1', '765lt'].map((id) => carById(id).spec)) {
    it(`does not sit on the limiter while the wheels spin: ${spec.name}`, () => {
      let car = spawn(500);
      let gear = 1;
      // Seconds in the current gear, and the most of them that ended on the limiter.
      let inGear = 0;
      let longest = 0;
      for (let t = 0; t < 8; t += DT) {
        car = stepCar(car, { ...NO_CONTROLS, throttle: 1 }, { spec, assist: 'off', transmission: 'auto' }, DT).car;
        inGear = car.drivetrain.gear === gear ? inGear + DT : 0;
        gear = car.drivetrain.gear;
        if (car.drivetrain.limiter > 0) longest = Math.max(longest, inGear);
      }
      expect(longest, `${spec.id}`).toBeLessThan(4);
    });
  }
});
