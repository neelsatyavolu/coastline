import { describe, expect, it } from 'vitest';
import { autopilot } from '../src/car/autopilot';
import { GT3 } from '../src/car/catalog/gt3';
import { spawn, type CarState } from '../src/car/physics';
import { createSimulation } from '../src/game/simulation';
import { overlap, vehicleBox } from '../src/traffic/sim/collision';
import { GAP_BRAKE, MERGE_AHEAD, chooseLane, laneLeft, laneU, nearestLane, type Lane } from '../src/traffic/sim/lanes';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { halfWidth, type Vehicle } from '../src/traffic/sim/state';
import { createTraffic } from '../src/traffic/sim/traffic';
import { halfWidth as roadHalfWidth, laneCount, openLanes } from '../src/world/lanes';

const random = createRandom(21);

/** The first stretch at least `length` long with three lanes each way, after `from`. */
function threeLanes(from: number, length: number): number {
  for (let s = from; s < 400_000; s += 20) {
    let ok = true;
    for (let d = 0; d <= length && ok; d += 20) ok = openLanes(s + d) === 3;
    if (ok) return s;
  }
  throw new Error('no three-lane stretch');
}

/** Where lane `lane` (1 or 2) starts to close for traffic going up the road, after `from`. */
function closing(from: number, lane: Lane): number {
  for (let s = from; s < 400_000; s += 8) {
    const left = laneLeft(s, 1, lane, 400);
    if (laneCount(s) > lane + 0.999 && Number.isFinite(left)) return s + left;
  }
  throw new Error('no closing lane');
}

const vehicle = (id: number, s: number, lane: Lane, patch: Partial<Vehicle> = {}): Vehicle => {
  const base = createVehicle(id, patch.dir ?? 1, s, random, [], patch.kind ?? 0);
  return { ...base, bias: 0, lane, u: laneU(lane, patch.dir ?? 1), since: 30, v: 25, cruise: 25, ...patch };
};

describe('choosing a lane', () => {
  const wide = threeLanes(2000, 900);

  it('leaves a lane that closes ahead, into a gap', () => {
    const end = closing(wide, 1);
    const car = vehicle(1, end - MERGE_AHEAD + 20, 1);
    expect(chooseLane(car, [car], null, 25)).toBe(0);
  });

  it('waits for a gap that nobody has to brake hard for', () => {
    const end = closing(wide, 1);
    const car = vehicle(1, end - MERGE_AHEAD - 40, 1);
    // Right alongside and a little behind, at the same speed: braking would be severe.
    const beside = vehicle(2, car.s - 6, 0);
    expect(chooseLane(car, [car, beside], null, 25)).toBe(1);
    // Far enough behind, it is fine.
    const later = vehicle(2, car.s - 70, 0);
    expect(chooseLane(car, [car, later], null, 25)).toBe(0);
    expect(GAP_BRAKE).toBe(3);
  });

  it('pulls out to pass something slow, and only into a lane that stays open', () => {
    const s = wide + 100;
    const car = vehicle(1, s, 0, { cruise: 30, v: 28 });
    const slow = vehicle(2, s + 30, 0, { v: 14, cruise: 14 });
    expect(chooseLane(car, [car, slow], null, 30)).toBe(1);
    // Moving back towards the middle to pass is fine too.
    const outside = vehicle(3, s, 1, { cruise: 30, v: 28 });
    const slowOutside = vehicle(4, s + 30, 1, { v: 14, cruise: 14 });
    expect(chooseLane(outside, [outside, slowOutside], null, 30)).not.toBe(1);
  });

  it('keeps its lane while settling into it', () => {
    const s = wide + 100;
    const car = vehicle(1, s, 0, { cruise: 30, v: 28, since: 1 });
    const slow = vehicle(2, s + 30, 0, { v: 14, cruise: 14 });
    expect(chooseLane(car, [car, slow], null, 30)).toBe(0);
  });

  it('names the lane under an offset', () => {
    expect(nearestLane(1.9, 1)).toBe(0);
    expect(nearestLane(-5.4, -1)).toBe(1);
    expect(nearestLane(8.9, 1)).toBe(2);
  });
});

describe('ten minutes of busy traffic on the wide road', () => {
  it('merges, overtakes and never overlaps', () => {
    const start = threeLanes(2000, 600) - 1500;
    const traffic = createTraffic(() => true, 41, 'busy');
    const touched = new Set<number>();
    const problems: string[] = [];
    const used: Record<string, number> = {};
    let changes = 0;
    let lanesBefore = new Map<number, Lane>();
    let hits = 0;
    let step = 0;
    const check = (): void => {
      const cars = traffic.vehicles;
      for (const c of cars) {
        if (touched.has(c.id) || c.stun > 0) continue;
        if (Math.abs(c.u) > roadHalfWidth(c.s)) problems.push(`off the road ${c.id} at ${c.s.toFixed(0)}`);
        const physical = nearestLane(c.u, c.dir);
        // Anyone left in a lane after it has closed would be off the asphalt. (On one lane a driver
        // waving someone past may put a wheel on the verge; that is a turnout, not a lane.)
        if (Math.abs(c.u) + halfWidth(c) > roadHalfWidth(c.s) + 0.15 && laneCount(c.s) > 1.001) {
          problems.push(`off the asphalt ${c.id} at ${c.s.toFixed(0)}`);
        }
        // A lane closes completely at the end of its taper: nobody is still in it, or heading for it.
        if (c.lane > 0 && laneCount(c.s) < c.lane + 0.001) problems.push(`left in a closed lane ${c.id} at ${c.s.toFixed(0)}`);
        if (openLanes(c.s) === 3 && laneCount(c.s) > 2.999) used[`${c.dir}:${physical}`] = (used[`${c.dir}:${physical}`] ?? 0) + 1;
        if ((lanesBefore.get(c.id) ?? c.lane) !== c.lane) changes++;
      }
      lanesBefore = new Map(cars.map((c) => [c.id, c.lane]));
      for (let i = 0; i < cars.length; i++) {
        for (let j = i + 1; j < cars.length; j++) {
          const a = cars[i]!;
          const b = cars[j]!;
          if (touched.has(a.id) || touched.has(b.id)) continue;
          if (overlap(vehicleBox(a), vehicleBox(b))) problems.push(`overlap ${a.id} ${b.id} at ${a.s.toFixed(0)}`);
        }
      }
    };
    const feature = {
      autopilotLimit: (c: CarState) => traffic.limit(c),
      collide: (c: CarState, dt: number) => {
        const hit = traffic.step(c, dt, GT3.spec);
        if (hit) {
          hits++;
          for (const t of hit.contacts) touched.add(t.id);
        }
        if (step++ % 3 === 0) check();
        return hit;
      },
    };
    const simulation = createSimulation(start, [feature]);
    const controls = autopilot(GT3.spec, spawn(start));
    for (let frame = 0; frame < 600 * 60; frame++) {
      simulation.advance(1 / 60, controls, { spec: GT3.spec, assist: 'full', transmission: 'auto' }, true);
    }
    expect(problems.slice(0, 10)).toEqual([]);
    expect(hits).toBe(0);
    expect(changes).toBeGreaterThan(20);
    for (const dir of [1, -1]) {
      const total = [0, 1, 2].reduce((n, lane) => n + (used[`${dir}:${lane}`] ?? 0), 0);
      for (const lane of [0, 1, 2]) {
        expect((used[`${dir}:${lane}`] ?? 0) / total, `direction ${dir}, lane ${lane}`).toBeGreaterThan(0.04);
      }
    }
  }, 300_000);
});
