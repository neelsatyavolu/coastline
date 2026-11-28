/** Traffic and the police: drivers see police cars and roadblocks through `Traffic.others`. */
import { describe, expect, it } from 'vitest';
import { GT3 } from '../src/car/catalog/gt3';
import { spawn } from '../src/car/physics';
import { STEP } from '../src/game/simulation';
import { asTraffic } from '../src/police/asTraffic';
import { createUnit, unitBox } from '../src/police/driver';
import { planRoadblock, roadblockSite } from '../src/police/roadblock';
import { overlap, vehicleBox } from '../src/traffic/sim/collision';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { createTraffic } from '../src/traffic/sim/traffic';

describe('traffic and the police', () => {
  it('never drives into a roadblock, whichever lane it comes in', () => {
    const site = roadblockSite(6000, 1);
    const plan = planRoadblock(site, 4, 1);
    // Parked facing the way the player comes, as the response sets them up.
    const units = plan.parked.map((car, i) => createUnit(1_000_000 + i, car.kind, car.s, car.u, car.yaw + Math.PI, 0, -1, 4, 'parked'));
    for (const u of [1.9, -1.9]) {
      const dir = u > 0 ? 1 : -1;
      const traffic = createTraffic(() => true);
      const start = site - dir * 180;
      const base = createVehicle(1, dir, start, createRandom(3), []);
      traffic.place([{ ...base, u, v: 22, cruise: 24, bias: 0 }]);
      traffic.others = units.map((unit) => asTraffic(unit, plan.gapU));
      const far = spawn(site - 2000);
      for (let i = 0; i < 40 / STEP; i++) {
        traffic.step(far, STEP, GT3.spec);
        const car = traffic.vehicles[0]!;
        for (const unit of units) expect(overlap(vehicleBox(car), unitBox(unit))).toBeNull();
      }
    }
  });

  it('drives through the gap when its lane runs through it, rather than stopping in it', () => {
    // Seen in the browser: the gap (middle 1.3 m) takes in most of the up-road lane (1.9 m),
    // and a camper stopped in it, closing the road to the player too.
    const plan = planRoadblock(4222.57, 3, 1);
    expect(plan.gapU).toBeCloseTo(1.3, 1);
    const units = plan.parked.map((car, i) => createUnit(1_000_000 + i, car.kind, car.s, car.u, car.yaw + Math.PI, 0, -1, 3, 'parked'));
    const traffic = createTraffic(() => true);
    const base = createVehicle(1, 1, plan.s - 150, createRandom(3), [], 5);
    traffic.place([{ ...base, u: 1.9, v: 18, cruise: 20, bias: 0 }]);
    traffic.others = units.map((unit) => asTraffic(unit, plan.gapU));
    const far = spawn(plan.s - 2000);
    for (let i = 0; i < 30 / STEP; i++) traffic.step(far, STEP, GT3.spec);
    expect(traffic.vehicles[0]!.s).toBeGreaterThan(plan.s + 20);
  });

  it('gives a police car its own id range and the right way round', () => {
    const up = asTraffic(createUnit(1_000_001, 'cruiser', 500, 1.9, 0.1, 30, 0, 1));
    expect(up.dir).toBe(1);
    expect(up.yaw).toBeCloseTo(0.1);
    const down = asTraffic(createUnit(1_000_002, 'suv', 500, -1.9, Math.PI - 0.1, 30, 0, 1));
    expect(down.dir).toBe(-1);
    expect(down.yaw).toBeCloseTo(-0.1);
    expect(down.v).toBeGreaterThan(29);
  });
});
