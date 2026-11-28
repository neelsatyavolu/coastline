import { describe, expect, it } from 'vitest';
import { autopilot } from '../src/car/autopilot';
import { CARS } from '../src/car/catalog';
import type { CarSpec } from '../src/car/catalog/types';
import { initialDrivetrain, stepDrivetrain, wheelRpm } from '../src/car/drivetrain';
import { NO_CONTROLS, spawn, speedOf, stepCar } from '../src/car/physics';

const FIFTY_MPH = 22.35;
const DT = 1 / 120;

/** Gear and engine speed the automatic box settles on at a held speed and pedal. */
function settle(spec: CarSpec, speed: number, pedal: number): { gear: number; rpm: number } {
  const demand = { throttle: pedal, pedal, brake: 0, shiftUp: false, shiftDown: false };
  let d = { ...initialDrivetrain, gear: 1, rpm: wheelRpm(spec, speed, 1) };
  for (let i = 0; i < 40; i++) d = stepDrivetrain(spec, d, demand, speed, speed, 'auto', false, 0.35).drivetrain;
  return { gear: d.gear, rpm: d.rpm };
}

/** Under this share of the redline, or already in top gear. */
const relaxed = (spec: CarSpec, { gear, rpm }: { gear: number; rpm: number }): boolean =>
  gear === spec.gears.length || rpm < spec.redlineRpm * 0.6;

describe.each(CARS.map((car) => [car.spec.id, car.spec] as const))('%s cruising at 50 mph', (_id, spec) => {
  it('changes up out of the low gears on a light pedal', () => {
    for (const pedal of [0.05, 0.1, 0.25]) {
      const held = settle(spec, FIFTY_MPH, pedal);
      expect(relaxed(spec, held), `pedal ${pedal}: gear ${held.gear} at ${Math.round(held.rpm)} rpm`).toBe(true);
    }
  });

  it('under self-drive', () => {
    let car = spawn(0);
    for (let t = 0; t < 40; t += DT) {
      const { steer, throttle, brake } = autopilot(spec, car, FIFTY_MPH);
      car = stepCar(car, { ...NO_CONTROLS, steer, throttle, brake }, { spec, assist: 'full', transmission: 'auto' }, DT).car;
    }
    expect(speedOf(car)).toBeGreaterThan(FIFTY_MPH - 3);
    const held = { gear: car.drivetrain.gear, rpm: car.drivetrain.rpm };
    expect(relaxed(spec, held), `gear ${held.gear} at ${Math.round(held.rpm)} rpm`).toBe(true);
  });

  it('still holds the gear when the pedal is lifted right off', () => {
    const speed = FIFTY_MPH;
    const demand = { throttle: 0, pedal: 0, brake: 0, shiftUp: false, shiftDown: false };
    const start = { ...initialDrivetrain, gear: 2, rpm: wheelRpm(spec, speed, 2) };
    if (wheelRpm(spec, speed, 2) > spec.redlineRpm - 300 || spec.gears.length < 3) return;
    const step = stepDrivetrain(spec, start, demand, speed, speed, 'auto', false, 0.35);
    expect(step.drivetrain.gear).toBe(2);
  });
});
