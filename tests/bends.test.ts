import { describe, expect, it } from 'vitest';
import { autopilot } from '../src/car/autopilot';
import { GT3 } from '../src/car/catalog/gt3';
import { spawn, stepCar, type CarState } from '../src/car/physics';
import { createSimulation } from '../src/game/simulation';
import { reachAcross } from '../src/traffic/sim/state';
import { createTraffic } from '../src/traffic/sim/traffic';
import { onBridge } from '../src/world/bridges';
import {
  BEND_GRADES, LANE_MARGIN, bendOffset, bendsBetween, nextBend, warningDistance, type Bend,
} from '../src/world/bends';
import { bendLimit } from '../src/world/bendSpeed';
import { barrierLand, barrierSea, laneCount } from '../src/world/lanes';
import { baseRoadX, lateralX, roadCurvature, roadHeading, roadX, toRoadCoords } from '../src/world/road';

const LENGTH = 200_000;
const bends = bendsBetween(0, LENGTH);
const inBend = (s: number): Bend | undefined => bends.find((b) => s >= b.start && s <= b.end);

describe('sharp bend schedule', () => {
  it('has at least 40 sections over 200 km, of both grades, none before 1200 m', () => {
    expect(bends.length).toBeGreaterThanOrEqual(40);
    expect(bends.some((b) => b.grade === 'tight')).toBe(true);
    expect(bends.some((b) => b.grade === 'severe')).toBe(true);
    expect(bends[0]!.start).toBeGreaterThanOrEqual(1200);
    for (const bend of bends) {
      const { L } = BEND_GRADES[bend.grade];
      expect(bend.end - bend.start).toBeCloseTo(4 * L, 6);
    }
  });

  it('spaces sections 1,500 m apart or more', () => {
    for (let i = 1; i < bends.length; i++) expect(bends[i]!.start - bends[i - 1]!.start).toBeGreaterThanOrEqual(1500);
  });

  it('is the same however the road is cut', () => {
    const pieces = Array.from({ length: 40 }, (_, i) => bendsBetween(i * 5000, (i + 1) * 5000)).flat();
    expect(pieces.map((b) => b.start)).toEqual(bends.map((b) => b.start));
  });

  it('keeps every section and its margins clear of the bridges', () => {
    for (const bend of bends) {
      for (let s = bend.start - 150; s <= bend.end + 150; s += 2) expect(onBridge(s)).toBe(false);
    }
  });

  it('narrows to one lane each way from 150 m before to 150 m after', () => {
    expect(LANE_MARGIN).toBe(150);
    for (const bend of bends) {
      for (let s = bend.start - 150; s <= bend.end + 150; s += 3) expect(laneCount(s)).toBe(1);
    }
  });

  it('turns first towards x = 0 and adds nothing outside a section', () => {
    for (const bend of bends) {
      const mid = (bend.start + bend.end) / 2;
      expect(bend.entry).toBe(baseRoadX(mid) > 0 ? -1 : 1);
      expect(Math.sign(bendOffset(mid))).toBe(bend.entry);
      expect(bendOffset(bend.start - 1)).toBe(0);
      expect(bendOffset(bend.end + 1)).toBe(0);
    }
    expect(bendOffset(600)).toBe(0);
  });

  it('advises a believable speed, slower for severe bends', () => {
    for (const bend of bends) {
      expect(bend.mph).toBeGreaterThanOrEqual(20);
      expect(bend.mph).toBeLessThanOrEqual(45);
    }
    const mean = (grade: Bend['grade']): number => {
      const list = bends.filter((b) => b.grade === grade);
      return list.reduce((sum, b) => sum + b.mph, 0) / list.length;
    };
    expect(mean('severe')).toBeLessThan(mean('tight'));
  });

  it('finds the next section ahead, or the one the car is in', () => {
    const first = bends[0]!;
    expect(nextBend(0)).toEqual(first);
    expect(nextBend((first.start + first.end) / 2)).toEqual(first);
    expect(nextBend(first.end + 1)).toEqual(bends[1]);
  });
});

describe('road shape with sharp bends', () => {
  it('stays drivable over 200 km', () => {
    let tightest = 0;
    let tightestOutside = 0;
    let swing = 0;
    let wide = 0;
    for (let s = 0; s < LENGTH; s += 4) {
      const k = Math.abs(roadCurvature(s));
      tightest = Math.max(tightest, k);
      if (!inBend(s)) tightestOutside = Math.max(tightestOutside, k);
      swing = Math.max(swing, Math.abs(roadHeading(s)));
      wide = Math.max(wide, Math.abs(roadX(s)));
    }
    expect(1 / tightest).toBeGreaterThanOrEqual(38);
    expect(1 / tightestOutside).toBeGreaterThan(55);
    expect(swing).toBeLessThanOrEqual(1.05);
    expect(wide).toBeLessThan(200);
  });

  it('really is sharp: severe sections go under 55 m radius', () => {
    for (const bend of bends.filter((b) => b.grade === 'severe')) {
      let k = 0;
      for (let s = bend.start; s <= bend.end; s += 2) k = Math.max(k, Math.abs(roadCurvature(s)));
      expect(1 / k).toBeLessThan(55);
    }
  });

  it('keeps the barriers their nominal distance from the road', () => {
    for (const bend of bends.slice(0, 20)) {
      for (let s = bend.start; s <= bend.end; s += 4) {
        for (const offset of [barrierSea(s), barrierLand(s)]) {
          const x = lateralX(s, offset);
          let nearest = Infinity;
          for (let t = s - 25; t <= s + 25; t += 0.1) nearest = Math.min(nearest, Math.hypot(x - roadX(t), s - t));
          expect(Math.abs(nearest - Math.abs(offset)) / Math.abs(offset)).toBeLessThan(0.05);
        }
      }
    }
  });
});

describe('warnings', () => {
  it('warns far enough ahead to brake from any speed', () => {
    expect(warningDistance(130, 20)).toBeGreaterThan(1000);
    expect(warningDistance(5, 45)).toBe(250);
    const v = 25 * 0.44704;
    expect(warningDistance(60, 25)).toBeCloseTo((60 * 60 - v * v) / 16 + 150, 6);
  });

  it('gives a safe speed that falls towards a bend and allows braking into it', () => {
    const bend = bends.find((b) => b.grade === 'severe')!;
    const safeSpeed = (s: number, dir: 1 | -1, decel: number): number => bendLimit(s, dir, 9.5, decel);
    const far = safeSpeed(bend.start - 900, 1, 3);
    const near = safeSpeed(bend.start - 50, 1, 3);
    const middle = (bend.start + bend.end) / 2;
    expect(near).toBeLessThan(far);
    expect(safeSpeed(middle, 1, 3)).toBeLessThan(25);
    // Approaching from the other end, braking room is counted too.
    expect(safeSpeed(bend.end + 50, -1, 3)).toBeLessThan(safeSpeed(bend.end + 900, -1, 3));
    expect(safeSpeed(middle - 200, 1, 8)).toBeGreaterThan(safeSpeed(middle - 200, 1, 3));
    // Braking at the planned rate from the limit always arrives at the next limit.
    for (let s = bend.start - 600; s < bend.end; s += 2) {
      const v = safeSpeed(s, 1, 3);
      expect(v * v - 2 * 3 * 2.01).toBeLessThanOrEqual(safeSpeed(s + 2, 1, 3) ** 2);
    }
  });
});

describe('driving a severe bend', () => {
  const bend = bends.find((b) => b.grade === 'severe')!;

  it('the self-driving car never touches a barrier', () => {
    const settings = { spec: GT3.spec, assist: 'full', transmission: 'auto' } as const;
    let car: CarState = { ...spawn(bend.start - 600), vf: 31 };
    let touches = 0;
    for (let i = 0; i < 120 * 60 && toRoadCoords(car.x, car.z).s < bend.end + 100; i++) {
      const result = stepCar(car, autopilot(GT3.spec, car, 31), settings, 1 / 120);
      car = result.car;
      if (result.telemetry.impact > 0 || result.telemetry.scrape > 0) touches++;
    }
    expect(toRoadCoords(car.x, car.z).s).toBeGreaterThan(bend.end + 100);
    expect(touches).toBe(0);
  });

  it('busy traffic passes through without touching a barrier', () => {
    const traffic = createTraffic(() => true, 7, 'busy');
    let hits = 0;
    const feature = {
      autopilotLimit: (c: CarState) => traffic.limit(c),
      collide: (c: CarState, dt: number) => {
        const hit = traffic.step(c, dt, GT3.spec);
        if (hit) hits++;
        return hit;
      },
    };
    const simulation = createSimulation(bend.start - 900, [feature]);
    const controls = autopilot(GT3.spec, spawn(0));
    let inside = 0;
    for (let frame = 0; frame < 90 * 60; frame++) {
      simulation.advance(1 / 60, controls, { spec: GT3.spec, assist: 'full', transmission: 'auto' }, true);
      for (const c of traffic.vehicles) {
        if (c.s < bend.start || c.s > bend.end) continue;
        inside++;
        // The rail holds anything that reaches it exactly there, so being clear of it means some room left.
        expect(Math.abs(c.u) + reachAcross(c)).toBeLessThan((c.u > 0 ? barrierSea(c.s) : -barrierLand(c.s)) - 0.25);
      }
    }
    expect(inside).toBeGreaterThan(0);
    expect(hits).toBe(0);
  }, 60_000);
});
