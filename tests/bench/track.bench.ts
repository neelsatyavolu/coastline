/** How closely every car holds a line, straight and weaving: npx vitest run --config tests/bench/vitest.config.mts track */
import { it } from 'vitest';
import { CARS } from '../../src/car/catalog';
import { followLine, onLine } from '../../src/car/pathFollow';
import { spawn, speedOf, stepCar } from '../../src/car/physics';
import { cornerSpeed } from '../../src/world/bendSpeed';
import { toRoadCoords } from '../../src/world/road';

const STEP = 1 / 120;
it.each([[10, 0, 72], [10, 1.75, 72], [10, 1.75, 40], [12, 0, 72]])('grip %d weave %d top %d', (grip, size, top) => {
  const out: string[] = [];
  for (const { spec } of CARS) {
    let car = spawn(3000), worst = 0, sum = 0, n = 0, at = 0, top2 = 0;
    let limit = 0;
    // A lane change each way every 7 s of driving at this speed.
    const line = (s: number) => 1.9 + size * Math.sin((s * 2 * Math.PI) / (Math.max(top, 1) * 5));
    for (let i = 0; i < 150 / STEP; i++) {
      const { s, u } = toRoadCoords(car.x, car.z);
      const v = speedOf(car);
      if (i % 10 === 0) limit = Math.min(top, cornerSpeed(s, 1, 7, grip));
      const gap = limit - v;
      car = stepCar(car, onLine(spec, car, line, Math.max(0, Math.min(1, gap * 0.5)), Math.max(0, Math.min(1, -gap * 0.35))), { spec, assist: 'full', transmission: 'auto' }, STEP).car;
      if (i < 5 / STEP) continue;
      const e = Math.abs(u - line(s));
      if (e > worst) { worst = e; at = s; top2 = v; }
      sum += e * e; n++;
    }
    out.push(`${spec.id} rms ${(Math.sqrt(sum / n) * 100).toFixed(0)} worst ${(worst * 100).toFixed(0)}cm @${at.toFixed(0)} v${top2.toFixed(0)}`);
  }
  console.log(`grip ${grip} weave ${size} top ${top}\n  ` + out.join('\n  '));
});
void followLine;
