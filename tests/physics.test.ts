import { describe, expect, it } from 'vitest';
import { autopilot } from '../src/car/autopilot';
import { collideWithBarriers, landLimit } from '../src/car/barriers';
import { initialDrivetrain, stepDrivetrain, wheelRpm } from '../src/car/drivetrain';
import { NO_CONTROLS, spawn, speedOf, steeringLimit, stepCar, type CarState, type Controls, type Settings } from '../src/car/physics';
import { GT3 } from '../src/car/catalog/gt3';
import { engineTorque } from '../src/car/spec';
import { BARRIER_SEA, LANE_CENTRE, roadHeading, toRoadCoords } from '../src/world/road';

const DT = 1 / 120;
const full: Settings = { spec: GT3.spec, assist: 'full', transmission: 'auto' };

function run(
  start: CarState, seconds: number, controls: (car: CarState, t: number) => Partial<Controls>,
  settings: Settings = full, watch?: (car: CarState) => void,
): CarState {
  let car = start;
  for (let t = 0; t < seconds; t += DT) {
    car = stepCar(car, { ...NO_CONTROLS, ...controls(car, t) }, settings, DT).car;
    watch?.(car);
  }
  return car;
}

const timeTo = (target: number, settings: Settings): number => {
  let car = spawn(0);
  for (let t = 0; t < 30; t += DT) {
    car = stepCar(car, { ...autopilot(GT3.spec, car, 200), throttle: 1, brake: 0 }, settings, DT).car;
    if (speedOf(car) >= target) return t;
  }
  return Infinity;
};

describe('engine', () => {
  it('peaks near 650 Nm and about 550 hp', () => {
    expect(engineTorque(GT3.spec, 5000)).toBeCloseTo(655, 0);
    const powers = Array.from({ length: 65 }, (_, i) => 1100 + i * 100)
      .map((rpm) => (engineTorque(GT3.spec, rpm) * rpm * Math.PI) / 30 / 745.7);
    expect(Math.max(...powers)).toBeGreaterThan(520);
    expect(Math.max(...powers)).toBeLessThan(600);
  });
});

describe('drivetrain', () => {
  const demand = { throttle: 0, brake: 1, shiftUp: false, shiftDown: false };

  it('selects reverse after the brake is held at a standstill, then returns to first', () => {
    let d = initialDrivetrain;
    for (let t = 0; t < 0.5; t += DT) d = stepDrivetrain(GT3.spec, d, demand, 0, 0, 'auto', false, DT).drivetrain;
    expect(d.gear).toBe(-1);
    const forward = stepDrivetrain(GT3.spec, d, { ...demand, brake: 0, throttle: 1 }, 0, 0, 'auto', false, DT);
    expect(forward.drivetrain.gear).toBe(1);
  });

  it('refuses a manual downshift that would over-rev', () => {
    const fast = { ...initialDrivetrain, gear: 4 };
    const step = stepDrivetrain(GT3.spec, fast, { ...demand, brake: 0, shiftDown: true }, 55, 55, 'manual', false, DT);
    expect(step.drivetrain.gear).toBe(4);
    expect(wheelRpm(GT3.spec, 55, 3)).toBeGreaterThan(GT3.spec.redlineRpm - 250);
  });

  it('shifts manually on request', () => {
    const step = stepDrivetrain(GT3.spec, initialDrivetrain, { ...demand, brake: 0, shiftUp: true }, 20, 20, 'manual', false, DT);
    expect(step.drivetrain.gear).toBe(2);
    expect(step.shift).toBe('up');
  });
});

describe('car', () => {
  it('stays put with no input', () => {
    const car = run(spawn(0), 3, () => ({}));
    expect(speedOf(car)).toBeLessThan(0.3);
  });

  it('reaches 100 km/h in a GT3-like time', () => {
    const seconds = timeTo(27.8, full);
    expect(seconds).toBeGreaterThan(2.4);
    expect(seconds).toBeLessThan(4.6);
  });

  it('keeps pulling hard past 200 km/h', () => {
    expect(timeTo(60, full)).toBeLessThan(17);
  });

  it('recovers quickly from a glancing hit on the rail', () => {
    let after = 0;
    let hitAt = -1;
    run({ ...spawn(0), vf: 28 }, 2.4, (_, t) => ({ steer: t < 0.8 ? 1 : 0, throttle: 0.4 }), full, (car) => {
      after += DT;
      const slide = Math.abs(Math.atan2(car.vr, Math.abs(car.vf)));
      if (hitAt < 0 && toRoadCoords(car.x, car.z).u > BARRIER_SEA - 1.9) hitAt = after;
      if (hitAt > 0 && after > hitAt + 0.8) expect(slide).toBeLessThan(0.15);
    });
    expect(hitAt).toBeGreaterThan(0);
  });

  it('brakes from 100 km/h in under 45 m without reversing through zero', () => {
    const moving = { ...spawn(0), vf: 27.8, drivetrain: { ...initialDrivetrain, gear: 3 } };
    let car = moving;
    let t = 0;
    while (speedOf(car) > 0.5 && t < 6) {
      car = stepCar(car, { ...NO_CONTROLS, brake: 1 }, full, DT).car;
      t += DT;
    }
    expect(Math.hypot(car.x - moving.x, car.z - moving.z)).toBeLessThan(45);
    expect(car.vf).toBeGreaterThanOrEqual(-0.5);
  });

  it('turns right when steering right', () => {
    const car = run({ ...spawn(0), vf: 15 }, 0.8, () => ({ steer: 1, throttle: 0.3 }));
    expect(car.heading - roadHeading(0)).toBeGreaterThan(0.15);
  });

  it('stays finite and controllable while the keys are mashed', () => {
    for (const assist of ['full', 'sport', 'off'] as const) {
      run(spawn(500), 40, (_, t) => ({
        steer: Math.sin(t * 2.3) > 0 ? 1 : -1,
        throttle: Math.sin(t * 0.7) > -0.5 ? 1 : 0,
        brake: Math.sin(t * 1.1) > 0.85 ? 1 : 0,
        handbrake: Math.sin(t * 0.9) > 0.92,
      }), { spec: GT3.spec, assist, transmission: 'auto' }, (car) => {
        expect(Number.isFinite(car.x + car.z + car.vf + car.vr + car.yawRate)).toBe(true);
        expect(speedOf(car)).toBeLessThan(95);
        expect(Math.abs(car.yawRate)).toBeLessThan(5);
      });
    }
  });

  it('does not spin with full assists under full throttle and full lock', () => {
    let worst = 0;
    // Measured up to the moment the car runs out of road.
    run({ ...spawn(0), vf: 25 }, 0.75, () => ({ steer: 1, throttle: 1 }), full, (car) => {
      worst = Math.max(worst, Math.abs(Math.atan2(car.vr, Math.abs(car.vf))));
    });
    expect(worst).toBeLessThan(0.3);
  });

  it('can be provoked into a drift with the handbrake', () => {
    let worst = 0;
    run({ ...spawn(0), vf: 24 }, 1.4, () => ({ steer: 1, throttle: 0.5, handbrake: true }),
      { spec: GT3.spec, assist: 'sport', transmission: 'auto' }, (car) => {
        worst = Math.max(worst, Math.abs(Math.atan2(car.vr, Math.abs(car.vf))));
      });
    expect(worst).toBeGreaterThan(0.2);
  });

  it('can reverse', () => {
    const car = run(spawn(100), 3, () => ({ brake: 1 }));
    expect(car.vf).toBeLessThan(-1.5);
  });

  it('offers less steering lock the faster it goes', () => {
    expect(steeringLimit(GT3.spec, 5)).toBeGreaterThan(steeringLimit(GT3.spec, 30));
    expect(steeringLimit(GT3.spec, 30)).toBeGreaterThan(steeringLimit(GT3.spec, 75));
  });
});

describe('autopilot', () => {
  it('follows the lane for several kilometres without touching a barrier', () => {
    let furthest = 0;
    let worst = 0;
    run(spawn(0), 150, (car) => autopilot(GT3.spec, car), full, (car) => {
      const { s, u } = toRoadCoords(car.x, car.z);
      furthest = Math.max(furthest, s);
      worst = Math.max(worst, Math.abs(u - LANE_CENTRE));
    });
    expect(furthest).toBeGreaterThan(3200);
    expect(worst).toBeLessThan(2.6);
  });
});

describe('barriers', () => {
  const pose = { ...spawn(0), x: BARRIER_SEA, heading: 0.5, vf: 20 };

  it('pushes the car back inside and reports the hit', () => {
    const result = collideWithBarriers(GT3.spec, pose);
    expect(result.impact).toBeGreaterThan(1);
    expect(toRoadCoords(result.pose.x, result.pose.z).u).toBeLessThan(BARRIER_SEA - 1);
    expect(Math.hypot(result.pose.vf, result.pose.vr)).toBeLessThan(20);
  });

  it('does the same on the inland side', () => {
    const result = collideWithBarriers(GT3.spec, { ...pose, x: landLimit(0), heading: -0.5 });
    expect(result.impact).toBeGreaterThan(1);
    expect(toRoadCoords(result.pose.x, result.pose.z).u).toBeGreaterThan(landLimit(0) + 1);
  });

  it('leaves a car in its lane alone', () => {
    const free = spawn(0);
    expect(collideWithBarriers(GT3.spec, free)).toEqual({ pose: free, impact: 0, scrape: 0 });
  });
});
