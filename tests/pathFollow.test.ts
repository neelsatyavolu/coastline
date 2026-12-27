import { describe, expect, it } from 'vitest';
import { GT3 } from '../src/car/catalog/gt3';
import { NEVERA } from '../src/car/catalog/nevera';
import { onLine } from '../src/car/pathFollow';
import { spawn, speedOf, stepCar } from '../src/car/physics';
import { STEP } from '../src/game/simulation';
import { drive } from '../src/traffic/sim/driver';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { cornerSpeed } from '../src/world/bendSpeed';
import { laneCount } from '../src/world/lanes';
import { toRoadCoords } from '../src/world/road';

describe('following a line', () => {
  it.each([['GT3', GT3.spec], ['Nevera', NEVERA.spec]] as const)('the %s holds a weaving line to within 30 cm at speed', (_, spec) => {
    const line = (s: number) => 1.9 + 1.75 * Math.sin((s * 2 * Math.PI) / 350);
    let car = spawn(3000), worst = 0, top = 0;
    for (let i = 0; i < 60 / STEP; i++) {
      const { s, u } = toRoadCoords(car.x, car.z);
      const spare = Math.min(60, cornerSpeed(s, 1, 7, 10)) - speedOf(car);
      const controls = onLine(spec, car, line, Math.min(1, Math.max(0, spare * 0.5)), Math.min(1, Math.max(0, -spare * 0.35)));
      car = stepCar(car, controls, { spec, assist: 'full', transmission: 'auto' }, STEP).car;
      if (i < 5 / STEP) continue;
      worst = Math.max(worst, Math.abs(u - line(s)));
      top = Math.max(top, speedOf(car));
    }
    expect(top).toBeGreaterThan(35);
    expect(worst).toBeLessThan(0.3);
  });
});

describe('a driver about to move over', () => {
  // A stretch with a second lane for a good way either side.
  const s = Array.from({ length: 4000 }, (_, i) => 3000 + i * 10)
    .find((at) => [-300, 0, 300, 600, 900].every((d) => laneCount(at + d) >= 2))!;
  /** Someone in the inside lane whose lane is really the next one out, with the player `behind` metres back. */
  const movesOut = (behind: number, vs: number): number => {
    let car = { ...createVehicle(1, 1, s, createRandom(1), [], 0), lane: 1 as const, u: 1.9, v: 20, cruise: 20, bias: 0 };
    const player = { s: s - behind, u: 5.4, vs, halfLength: 2.3, halfWidth: 1 };
    for (let i = 0; i < 0.8 / STEP; i++) car = drive(car, [], { ...player, s: player.s + vs * i * STEP }, STEP) as typeof car;
    return car.u - 1.9;
  };

  it('lets a car coming up fast on that side go by first', () => {
    expect(movesOut(200, 20)).toBeGreaterThan(0.2);
    expect(movesOut(45, 50)).toBeLessThan(0.05);
  });
});
