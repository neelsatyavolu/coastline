import { it } from 'vitest';
import { CARS } from '../../src/car/catalog';
import { spawn, speedOf, stepCar, steeringLimit } from '../../src/car/physics';
const flat = { corridor: { coords: (x: number, z: number) => ({ s: -z, u: x }), heading: () => 0, right: () => 1e6, left: () => -1e6 }, offroad: () => 0, grade: () => 0, strip: () => 1e5 } as never;
it('turn', () => {
  for (const { spec } of CARS) {
    const row: string[] = [];
    for (const v of [20, 35, 50, 65]) for (const a of [3, 7, 11]) {
      let car = { ...spawn(0), vf: v, heading: 0 };
      const want = a / v / v;
      const steer = Math.min(1, Math.atan(spec.wheelbase * want * (1 + 0.0006 * v * v)) / steeringLimit(spec, v));
      for (let i = 0; i < 360; i++) car = stepCar(car, { steer, throttle: Math.max(0, Math.min(1, (v - speedOf(car)) * 0.5)), brake: 0, handbrake: false, shiftUp: false, shiftDown: false, analogue: true }, { spec, assist: 'full', transmission: 'auto', ground: flat }, 1 / 120).car;
      row.push(`${(car.yawRate / speedOf(car) / want).toFixed(2)}${steer === 1 ? '*' : ''}`);
    }
    console.log(spec.id.padEnd(10), row.join(' '));
  }
});
