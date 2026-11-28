import { describe, expect, it } from 'vitest';
import { CARS } from '../src/car/catalog';
import { GT3 } from '../src/car/catalog/gt3';
import { spawn, stepCar, type Controls } from '../src/car/physics';
import { landLimit } from '../src/car/barriers';
import { planRoadblock, roadblockSite } from '../src/police/roadblock';
import { SPIKE_GRIP, SPIKE_SECONDS, spikeTyres } from '../src/police/spikes';
import { bridgeInCell, BRIDGE_SPACING } from '../src/world/bridges';
import { barrierSea, openLanes } from '../src/world/lanes';
import { lateralX, roadHeading, roadSlopeX } from '../src/world/road';
import type { Box } from '../src/traffic/sim/collision';

const widest = Math.max(...CARS.map((c) => c.spec.halfWidth));
const NEEDED = widest * 2 + 0.6;

/** Lateral span [lo, hi] of a box across the road at its own distance. */
function span(box: Box): [number, number] {
  const s = -box.z;
  const u = (box.x - lateralX(s, 0)) / Math.hypot(1, roadSlopeX(s));
  const turn = box.heading - roadHeading(s);
  const across = box.halfWidth * Math.abs(Math.cos(turn)) + box.halfLength * Math.abs(Math.sin(turn));
  return [u - across, u + across];
}

/** The widest stretch across the road at `s` that no car covers. */
function openings(s: number, cars: readonly Box[]): Array<[number, number]> {
  const taken = cars.map(span).sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  let edge = landLimit(s);
  for (const [lo, hi] of taken) {
    if (lo > edge) out.push([edge, lo]);
    edge = Math.max(edge, hi);
  }
  if (barrierSea(s) > edge) out.push([edge, barrierSea(s)]);
  return out;
}

/** Sites spread over a long road, at every lane count. */
function sites(): number[] {
  const out: number[] = [];
  for (let from = 2000; from < 160000; from += 1370) out.push(roadblockSite(from, from % 2 ? 1 : -1));
  return out;
}

describe('planRoadblock', () => {
  it('always leaves a gap a car can get through, at every lane count', () => {
    const counts = new Set<number>();
    for (const s of sites()) {
      for (const level of [3, 4, 5]) {
        const plan = planRoadblock(s, level, 1);
        counts.add(openLanes(s));
        const gaps = openings(s, plan.cars);
        const gap = gaps.find(([lo, hi]) => plan.gapU > lo && plan.gapU < hi);
        expect(gap, `s=${s}`).toBeDefined();
        expect(gap![1] - gap![0]).toBeGreaterThanOrEqual(NEEDED);
        expect(plan.cars.length).toBeGreaterThanOrEqual(1);
      }
    }
    expect([...counts].sort()).toEqual([1, 2, 3]);
  });

  it('closes the rest of the road to anything as wide as a car', () => {
    for (const s of sites().slice(0, 40)) {
      const plan = planRoadblock(s, 3, 1);
      const others = openings(s, plan.cars).filter(([lo, hi]) => !(plan.gapU > lo && plan.gapU < hi));
      for (const [lo, hi] of others) expect(hi - lo).toBeLessThan(1.8);
    }
  });

  it('lays spikes only from level 4, and only on the gap side, before the cars', () => {
    for (const s of sites().slice(0, 40)) {
      for (const dir of [1, -1] as const) {
        expect(planRoadblock(s, 3, dir).spikes).toBeNull();
        const plan = planRoadblock(s, 4, dir);
        expect(plan.spikes).not.toBeNull();
        const [lo, hi] = span(plan.spikes!);
        const gap = openings(s, plan.cars).find(([a, b]) => plan.gapU > a && plan.gapU < b)!;
        // Across the gap, and no further than a metre beyond either side of it.
        expect(lo).toBeLessThanOrEqual(gap[0] + 0.05);
        expect(hi).toBeGreaterThanOrEqual(gap[1] - 0.05);
        expect(lo).toBeGreaterThan(gap[0] - 1.01);
        expect(hi).toBeLessThan(gap[1] + 1.01);
        // Met before the cars by someone driving `dir`.
        expect((-plan.spikes!.z - s) * dir).toBeLessThan(-10);
      }
    }
  });

  it('is the same every time for the same place', () => {
    expect(planRoadblock(43210, 4, 1)).toEqual(planRoadblock(43210, 4, 1));
  });
});

describe('roadblockSite', () => {
  it('is never within 100 m of a bridge end', () => {
    for (const s of sites()) {
      for (let cell = Math.floor(s / BRIDGE_SPACING) - 1; cell <= Math.floor(s / BRIDGE_SPACING) + 1; cell++) {
        const bridge = bridgeInCell(cell);
        expect(Math.abs(s - bridge.centre), `s=${s}`).toBeGreaterThanOrEqual(bridge.halfSpan + 100);
      }
    }
  });

  it('lies ahead of where the search starts, in the direction given', () => {
    expect(roadblockSite(30000, 1)).toBeGreaterThanOrEqual(30000);
    expect(roadblockSite(30000, -1)).toBeLessThanOrEqual(30000);
  });
});

describe('spikes', () => {
  it('flatten the tyres for 12 s, with 0.55 of the grip', () => {
    expect(SPIKE_SECONDS).toBe(12);
    expect(SPIKE_GRIP).toBe(0.55);
    const car = spikeTyres({ ...spawn(5000), vf: 30 });
    expect(car.flat).toBe(12);
  });

  it('a car on flat tyres corners on less grip, and they recover', () => {
    const steer: Controls = { throttle: 0.3, brake: 0, steer: 1, handbrake: false, shiftUp: false, shiftDown: false };
    const settings = { spec: GT3.spec, assist: 'full' as const, transmission: 'auto' as const };
    const turn = (flat: boolean): number => {
      let car = { ...spawn(5000), vf: 25, ...(flat ? { flat: 12 } : {}) };
      const start = car.heading;
      for (let i = 0; i < 120; i++) car = stepCar(car, steer, settings, 1 / 120).car;
      return Math.abs(car.heading - start);
    };
    expect(turn(true)).toBeLessThan(turn(false) * 0.9);
    let car = spikeTyres(spawn(5000));
    for (let i = 0; i < 13 * 120; i++) car = stepCar(car, { ...steer, steer: 0, throttle: 0 }, settings, 1 / 120).car;
    expect(car.flat ?? 0).toBe(0);
  });
});
