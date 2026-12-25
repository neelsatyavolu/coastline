/**
 * The suspect in a town chase keeps up a high speed through traffic, without stopping
 * or crashing. A smaller run of tests/bench/townChase.bench.ts, which has the full picture.
 */
import { describe, expect, it, vi } from 'vitest';
import { PATROL } from '../src/car/catalog/patrol';
import { SUPRA } from '../src/car/catalog/supra';
import { speedOf } from '../src/car/physics';
import { STEP } from '../src/game/simulation';
import { createPursuit, rolling } from '../src/patrol/pursuit';
import { asTraffic } from '../src/patrol/roadside';
import { createTownTraffic } from '../src/patrol/town/traffic';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

const MPH = 0.44704;
const SEEDS = [1, 2, 3, 4];
const SECONDS = 40;

function chase(seed: number) {
  const traffic = createTownTraffic(seed, 'busy');
  let damaging = 0;
  const contact = traffic.contact.bind(traffic);
  traffic.contact = (car, spec, pit) => {
    const hit = contact(car, spec, pit);
    if (hit && spec === SUPRA.spec && hit.impact > 10) damaging++;
    return hit;
  };
  const pursuit = createPursuit(traffic, { ...rolling(SUPRA.spec, 144, 44), x: 1.9 }, seed);
  let distance = 0, still = 0, stops = 0;
  for (let i = 0; i < SECONDS / STEP; i++) {
    const car = pursuit.suspect;
    // The cruiser follows 60 m behind, as close as a player in hot pursuit.
    const cop = { ...rolling(PATROL.spec, 0, speedOf(car)), x: car.x - Math.sin(car.heading) * 60,
      z: car.z + Math.cos(car.heading) * 60, heading: car.heading };
    if (i % 3 === 0) traffic.others = [asTraffic(car)];
    traffic.step(cop, STEP, PATROL.spec);
    pursuit.step(cop, PATROL.spec, STEP, false);
    const speed = speedOf(pursuit.suspect);
    distance += speed * STEP;
    still = speed < 3 ? still + STEP : 0;
    if (Math.abs(still - 0.5) < STEP / 2) stops++;
  }
  return { mph: distance / SECONDS / MPH, stops, damaging, wreckage: pursuit.wreckage };
}

describe('town chase pace', () => {
  const runs = SEEDS.map(chase);

  it('runs fast through busy traffic', () => {
    const mean = runs.reduce((a, r) => a + r.mph, 0) / runs.length;
    // Before the chase reworking, busy traffic held the suspect to about 33 mph.
    expect(mean).toBeGreaterThan(55);
    for (const run of runs) expect(run.mph).toBeGreaterThan(40);
  });

  it('rarely comes to a stop', () => {
    // It used to stop about seven times a minute in busy traffic.
    expect(runs.reduce((a, r) => a + r.stops, 0)).toBeLessThanOrEqual(4);
  });

  it('does not crash into traffic or wreck itself', () => {
    for (const run of runs) {
      expect(run.damaging).toBe(0);
      expect(run.wreckage).toBeLessThan(1);
    }
  });
});
