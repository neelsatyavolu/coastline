/**
 * A highway suspect going by a car that is pulling over for the sirens gives it room for the
 * speed it passes at. Seed 24 is a chase where the suspect, 31 m/s faster, clipped one at the
 * fixed berth. A smaller run of tests/bench/highwayChase.bench.ts.
 */
import { expect, it } from 'vitest';
import { autopilot } from '../src/car/autopilot';
import { PATROL } from '../src/car/catalog/patrol';
import { driveStyle } from '../src/car/driveStyle';
import { speedOf, stepCar } from '../src/car/physics';
import { STEP } from '../src/game/simulation';
import { createPursuit } from '../src/patrol/pursuit';
import { asTraffic, lightUp, park, radarCars } from '../src/patrol/roadside';
import { createTraffic } from '../src/traffic/sim/traffic';
import { LANE_CENTRE, toRoadCoords } from '../src/world/road';

const { spec } = PATROL;
const SEED = 24;
const SECONDS = 45;

it('passes cars pulling over for the chase without clipping them', () => {
  const traffic = createTraffic(() => true, SEED, 'light');
  const parker = park();
  traffic.watching = true;
  let picked;
  for (let i = 0; i < 60 / STEP && !picked; i++) {
    traffic.step(parker, STEP, spec);
    picked = radarCars(traffic.vehicles, parker)[0];
  }
  expect(picked).toBeDefined();
  const target = lightUp(traffic.take(picked!.id)!, SEED);
  traffic.watching = false;
  let damaging = 0;
  const contact = traffic.contact.bind(traffic);
  traffic.contact = (car, body, pit) => {
    const hit = contact(car, body, pit);
    if (hit && body === target.spec && hit.impact > 10) damaging++;
    return hit;
  };
  const pursuit = createPursuit(traffic, target.start, SEED, target.spec, target.cruise);
  let cop = parker;
  for (let i = 0; i < SECONDS / STEP; i++) {
    const gap = toRoadCoords(pursuit.suspect.x, pursuit.suspect.z).s - toRoadCoords(cop.x, cop.z).s;
    // A committed cruiser: closes to 40 m and holds it.
    const pace = Math.min(Math.max(25, speedOf(pursuit.suspect) + (gap - 40) * 0.5),
      Math.sqrt(speedOf(pursuit.suspect) ** 2 + 2 * 6 * Math.max(0, gap - 14)));
    cop = stepCar(cop, autopilot(spec, cop, pace, LANE_CENTRE, driveStyle('madmax')),
      { spec, assist: 'full', transmission: 'auto' }, STEP).car;
    pursuit.step(cop, spec, STEP, false);
    traffic.others = [asTraffic(pursuit.suspect)];
    cop = traffic.step(cop, STEP, spec)?.car ?? cop;
  }
  expect(damaging).toBe(0);
  expect(pursuit.wreckage).toBeLessThan(0.5);
});
