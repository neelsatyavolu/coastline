import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import type { Mover } from '../src/police/people';
import { clearanceAt } from '../src/patrol/town/ground';
import { PROFILES, town } from '../src/patrol/town/layout';
import { sampleAt } from '../src/patrol/town/path';
import { beats, setOut, stepWalker, travelling, type Beat, type Walker } from '../src/patrol/town/walkers';

const DT = 1 / 60;
const all = beats(town());
const car = (w: Walker, ahead: number, speed: number, player = true): Mover => {
  // Coming straight down the sidewalk at them.
  const p = sampleAt(w.beat.road.path, w.s);
  return { x: w.x - p.tx * ahead, z: w.z - p.tz * ahead, heading: Math.atan2(p.tx, -p.tz), speed, halfLength: 2.5, halfWidth: 1, player };
};
const straight = all.find((b) => b.road.cls === 'arterial' && clearanceAt(b.x, b.z) > 4)!;

describe('people on the sidewalks', () => {
  it('has people out all over town, on the paving', () => {
    expect(all.length).toBeGreaterThan(300);
    const off = (b: Beat) => {
      const { kerb, walk } = PROFILES[b.road.cls];
      return b.out < kerb + 0.5 || b.out > walk - 0.3 || clearanceAt(b.x, b.z) < 0;
    };
    expect(all.filter(off).length / all.length).toBeLessThan(0.02);
  });

  it('sees a car coming backwards or sideways', () => {
    const w = setOut(straight);
    const away = { ...car(w, 9, 14), heading: car(w, 9, 14).heading + Math.PI };
    expect(stepWalker(w, [away], DT).walker.mode).toBe('walk');
    expect(stepWalker(w, [travelling(away, -14, 0)], DT).walker.mode).not.toBe('walk');
    const slide = travelling({ ...away, heading: away.heading + Math.PI / 2 }, 0, 14);
    expect(stepWalker(w, [slide], DT).walker.mode).not.toBe('walk');
    expect([slide.halfLength, slide.halfWidth].map((v) => +v.toFixed(2))).toEqual([1, 2.5]);
  });

  it('blames a sliding car only for spots under the car itself', () => {
    const w = setOut(straight);
    const blamed: Walker = { ...w, blame: 1, from: { ...w.from, x: 100, z: 100 } };
    // Sliding at 45 degrees, broadside to a spot this far from its middle.
    const beside = (gap: number) => travelling({ x: 100 - gap, z: 100, heading: 0, speed: 14, halfLength: 2.5, halfWidth: 1, player: true }, 10, 10);
    expect(stepWalker(blamed, [beside(2.6)], DT).forced).toBe(false);
    expect(stepWalker(blamed, [beside(0.5)], DT).forced).toBe(true);
  });

  it('walks up and down its own stretch', () => {
    let w = setOut(straight);
    const seen = new Set<number>();
    for (let t = 0; t < 240; t += DT) {
      w = stepWalker(w, [], DT).walker;
      seen.add(w.way);
      expect(w.s).toBeGreaterThanOrEqual(straight.low - 1e-6);
      expect(w.s).toBeLessThanOrEqual(straight.high + 1e-6);
    }
    expect(w.mode).toBe('walk');
    expect(seen.size).toBe(2);
  });

  it('is never touched by a car driven straight at them, and walks on after', () => {
    for (const speed of [6, 14, 30, 50]) {
      let w = setOut(straight);
      let mover = car(w, 60, speed);
      let scares = 0, closest = Infinity;
      for (let t = 0; t < 40; t += DT) {
        mover = { ...mover, x: mover.x + Math.sin(mover.heading) * speed * DT, z: mover.z - Math.cos(mover.heading) * speed * DT };
        const step = stepWalker(w, [mover], DT);
        w = step.walker;
        if (step.forced) scares++;
        const dx = w.x - mover.x, dz = w.z - mover.z;
        const ahead = dx * Math.sin(mover.heading) - dz * Math.cos(mover.heading);
        const right = dx * Math.cos(mover.heading) + dz * Math.sin(mover.heading);
        if (Math.abs(ahead) < mover.halfLength) closest = Math.min(closest, Math.abs(right) - mover.halfWidth);
      }
      expect(closest).toBeGreaterThan(0.2);
      expect(scares).toBe(1);
      expect(['walk', 'stare']).toContain(w.mode);
    }
  });

  it('counts nobody when the car stops short', () => {
    let w = setOut(straight);
    const start = car(w, 12, 14);
    let scares = 0;
    for (let t = 0; t < 6; t += DT) {
      const step = stepWalker(w, t < 0.4 ? [start] : [{ ...start, speed: 0 }], DT);
      w = step.walker;
      if (step.forced) scares++;
    }
    expect(scares).toBe(0);
  });

  it('stops to look at a car going by fast', () => {
    const w = setOut(straight);
    const beside = car(w, 0, 40);
    const p = sampleAt(straight.road.path, w.s);
    const passing = { ...beside, x: beside.x + p.tz * straight.side * 8, z: beside.z - p.tx * straight.side * 8 };
    expect(stepWalker(w, [passing], DT).walker.mode).toBe('stare');
    expect(stepWalker(w, [{ ...passing, speed: 12 }], DT).walker.mode).toBe('walk');
  });
});
