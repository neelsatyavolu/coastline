import { describe, expect, it } from 'vitest';
import { PATROL } from '../src/car/catalog/patrol';
import { SUPRA } from '../src/car/catalog/supra';
import { autopilot } from '../src/car/autopilot';
import { speedOf, stepCar } from '../src/car/physics';
import { wrapAngle } from '../src/core/math';
import { STEP } from '../src/game/simulation';
import { createPursuit, OPENING, PATROL_START, rolling } from '../src/patrol/pursuit';
import { asTraffic, lightUp, park, radarCars } from '../src/patrol/roadside';
import { createTraffic } from '../src/traffic/sim/traffic';
import { worldX } from '../src/traffic/sim/state';
import { barrierLand, barrierSea } from '../src/world/lanes';
import { roadHeading, toRoadCoords } from '../src/world/road';

// Without a page the patrol world is the coast highway: road coordinates, not the town's grid.
const { spec } = PATROL;
// Anywhere a new car may appear is out of sight.
const hidden = () => true;

describe('highway patrol', () => {
  it('parks on the shoulder, clear of passing traffic, and clocks cars going its way', () => {
    const parker = park();
    const { s, u } = toRoadCoords(parker.x, parker.z);
    expect(s).toBeCloseTo(PATROL_START, 3);
    expect(u + spec.halfWidth).toBeLessThan(barrierSea(s));
    const traffic = createTraffic(hidden, 42, 'busy');
    traffic.watching = true;
    const seen = new Set<number>();
    for (let i = 0; i < 40 / STEP; i++) {
      if (traffic.step(parker, STEP, spec)) throw new Error('Traffic touched the parked cruiser');
      for (const car of radarCars(traffic.vehicles, parker)) {
        expect(car.dir).toBe(1);
        seen.add(car.id);
      }
    }
    expect(seen.size).toBeGreaterThan(3);
  });

  it('hands a traffic car to the pursuit where it was drawn', () => {
    const traffic = createTraffic(hidden, 7, 'busy');
    traffic.watching = true;
    const parker = park();
    let target;
    for (let i = 0; i < 40 / STEP && !target; i++) {
      traffic.step(parker, STEP, spec);
      target = radarCars(traffic.vehicles, parker)[0];
    }
    if (!target) throw new Error('No car passed the radar');
    const { start } = lightUp(target, 3);
    expect(start.x).toBeCloseTo(worldX(target), 6);
    expect(start.z).toBeCloseTo(-target.s, 6);
    expect(start.heading).toBeCloseTo(roadHeading(target.s) + target.yaw, 6);
    const back = asTraffic(start);
    expect(back.s).toBeCloseTo(target.s, 6);
    expect(back.u).toBeCloseTo(target.u, 6);
  });

  it('flees up the highway through traffic without leaving the road', () => {
    const traffic = createTraffic(hidden, 11, 'light');
    let cop = rolling(spec, PATROL_START, OPENING.cruiser);
    const pursuit = createPursuit(traffic, rolling(SUPRA.spec, PATROL_START + OPENING.lead, OPENING.suspect), 5);
    let lowest = Infinity;
    for (let i = 0; i < 25 / STEP; i++) {
      // A cruiser that holds its lane well behind: it never touches the suspect.
      cop = stepCar(cop, autopilot(spec, cop, 30), { spec, assist: 'full', transmission: 'auto' }, STEP).car;
      pursuit.step(cop, spec, STEP, false);
      traffic.others = [asTraffic(pursuit.suspect)];
      cop = traffic.step(cop, STEP, spec)?.car ?? cop;
      const { s, u } = toRoadCoords(pursuit.suspect.x, pursuit.suspect.z);
      expect(u).toBeLessThan(barrierSea(s));
      expect(u).toBeGreaterThan(barrierLand(s));
      if (i * STEP > 3) lowest = Math.min(lowest, speedOf(pursuit.suspect));
    }
    expect(toRoadCoords(pursuit.suspect.x, pursuit.suspect.z).s).toBeGreaterThan(PATROL_START + 800);
    expect(lowest).toBeGreaterThan(15);
  });

  it('keeps lit-up road cars out of the oncoming lanes when a lane ends', () => {
    let headOn = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const traffic = createTraffic(hidden, seed, 'busy');
      const parker = park();
      traffic.watching = true;
      let picked;
      for (let i = 0; i < 60 / STEP && !picked; i++) {
        traffic.step(parker, STEP, spec);
        picked = radarCars(traffic.vehicles, parker)[0];
      }
      if (!picked) throw new Error('No car passed the radar');
      const source = traffic.take(picked.id)!;
      const lit = lightUp(source, seed);
      traffic.watching = false;
      const contact = traffic.contact.bind(traffic);
      traffic.contact = (car, body, pit) => {
        const hit = contact(car, body, pit);
        const gap = (v: { s: number; u: number }) => Math.hypot(worldX(v) - car.x, -v.s - car.z);
        const nearest = [...traffic.vehicles].sort((a, b) => gap(a) - gap(b))[0];
        if (hit && body === lit.spec && hit.impact > 2 && nearest && nearest.dir < 0) headOn++;
        return hit;
      };
      let cop = parker;
      const pursuit = createPursuit(traffic, lit.start, seed, lit.spec, lit.cruise);
      for (let i = 0; i < 45 / STEP; i++) {
        const gap = toRoadCoords(pursuit.suspect.x, pursuit.suspect.z).s - toRoadCoords(cop.x, cop.z).s;
        const pace = Math.max(20, speedOf(pursuit.suspect) + (gap - 50) * 0.3);
        cop = stepCar(cop, autopilot(spec, cop, pace), { spec, assist: 'full', transmission: 'auto' }, STEP).car;
        pursuit.step(cop, spec, STEP, false);
        traffic.others = [asTraffic(pursuit.suspect)];
        cop = traffic.step(cop, STEP, spec)?.car ?? cop;
      }
    }
    // Lane changes at speed with no stability control used to swing across the centre line.
    expect(headOn).toBeLessThanOrEqual(1);
  });

  it('still spins under a firm PIT, though it drives with stability control', () => {
    const chase = createPursuit(createTraffic(hidden, 1, 'off'), rolling(SUPRA.spec, PATROL_START, 30), 1);
    for (let i = 0; i < 10; i++) {
      const s = chase.suspect;
      const sin = Math.sin(s.heading), cos = Math.cos(s.heading);
      // Nose into the left rear quarter, pushing sideways.
      chase.step({ ...rolling(spec, PATROL_START, 30), heading: s.heading,
        x: s.x - sin * 2.6 - cos * 1.9, z: s.z + cos * 2.6 - sin * 1.9, vr: 10 }, spec, STEP);
    }
    const far = rolling(spec, PATROL_START - 200, 0);
    let worst = 0;
    for (let i = 0; i < 4 / STEP; i++) {
      chase.step(far, spec, STEP);
      const { s } = toRoadCoords(chase.suspect.x, chase.suspect.z);
      worst = Math.max(worst, Math.abs(wrapAngle(chase.suspect.heading - roadHeading(s))));
    }
    expect(worst).toBeGreaterThan(2);
  });
});
