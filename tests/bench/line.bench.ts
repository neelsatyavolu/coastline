import { it } from 'vitest';
import { GT3 } from '../../src/car/catalog/gt3';
import { driveStyle } from '../../src/car/driveStyle';
import { speedOf } from '../../src/car/physics';
import { createSimulation } from '../../src/game/simulation';
import { createSelfDriver } from '../../src/traffic/sim/selfDriver';
import { createTraffic } from '../../src/traffic/sim/traffic';
import { toRoadCoords } from '../../src/world/road';
const NO = { steer: 0, throttle: 0, brake: 0, handbrake: false, shiftUp: false, shiftDown: false };
it('line', () => {
  const d = createSelfDriver(); let last: any;
  const T = createTraffic(() => true, 1, 'busy');
  const sim = createSimulation(10919, [{ autopilotPass: (c, s, dt) => last = d.plan(c, GT3.spec, T.vehicles, [], s, dt), collide: (c, dt) => T.step(c, dt, GT3.spec, 3) }]);
  for (let i = 0; i < 60 * 40; i++) {
    sim.advance(1 / 60, NO, { spec: GT3.spec, assist: 'full', transmission: 'auto' }, true, driveStyle('madmax'));
    const { s, u } = toRoadCoords(sim.view.x, sim.view.z);
    if (i % 6 === 0) console.log(`t${(i / 60).toFixed(2)} s${s.toFixed(0)} u${u.toFixed(2)} v${speedOf(sim.view).toFixed(1)} steer${sim.view.steerPosition.toFixed(2)} thr${last.drive.throttle.toFixed(2)} br${last.drive.brake.toFixed(2)} line ${[0, 5, 10, 20, 40, 80, 120].map((d) => last.drive.line(s + d).toFixed(2)).join(' ')} | ${T.vehicles.filter((o) => Math.abs(o.s - s) < 90).map((o) => `${(o.s - s).toFixed(0)}:${o.u.toFixed(1)}${o.dir > 0 ? '+' : '-'}${o.v.toFixed(0)}`).join(' ')}`);
  }
});
