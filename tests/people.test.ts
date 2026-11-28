import { describe, expect, it } from 'vitest';
import { LEAP_WARNING, leapPose, peopleInCell, stepPeople, type Mover, type Walker } from '../src/police/people';
import { lateralX, roadHeading } from '../src/world/road';
import { CELL } from '../src/police/people';
import { townNear } from '../src/world/towns';

const DT = 1 / 60;

const hiker = (s: number, u: number): Walker => ({
  id: 1, s, u, way: 1, mode: 'walk', t: 0, until: 0, from: { s, u }, to: { s, u }, blame: 0, crosser: false, home: s, look: 0,
});

/** A car driving up the road at `u`, its middle at `s`. */
const car = (s: number, u: number, speed: number, player: boolean): Mover => ({
  x: lateralX(s, u), z: -s, heading: roadHeading(s), speed, halfLength: 2.32, halfWidth: 1.02, player,
});

/** Runs a car at `speed` along `u` through someone standing at (s0, u). */
function drive(speed: number, offset: number, player: boolean, swerve = 0) {
  // Wherever the shoulder is here: the hiker settles on it in one step.
  let walkers: readonly Walker[] = stepPeople([hiker(5000, -6.3)], [], 0.001).walkers;
  const u = walkers[0]!.u + offset;
  let carS = 5000 - speed * 4;
  let leaptAt: number | null = null;
  const forced: number[] = [];
  let worst = Infinity;
  for (let i = 0; i < 8 / DT; i++) {
    carS += speed * DT;
    const lane = carS > 5000 - speed * 0.6 ? u + swerve : u;
    const mover = car(carS, lane, speed, player);
    const step = stepPeople(walkers, [mover], DT);
    walkers = step.walkers;
    forced.push(...step.forced);
    const w = walkers[0]!;
    if (w.mode === 'leap' && leaptAt === null) leaptAt = (5000 - carS) / speed;
    const pose = leapPose(w);
    const dx = Math.abs(lateralX(pose.s, pose.u) - mover.x);
    const ds = Math.abs(pose.s - carS);
    if (ds < 2.32) worst = Math.min(worst, dx - 1.02);
  }
  return { leaptAt, forced, worst };
}

describe('people on foot', () => {
  it('leap clear of a car within 1.5 s of it reaching them, and never earlier', () => {
    for (const speed of [15, 40, 90]) {
      const { leaptAt, worst } = drive(speed, 0, false);
      expect(leaptAt).not.toBeNull();
      expect(leaptAt!).toBeLessThanOrEqual(LEAP_WARNING + 0.05);
      expect(leaptAt!).toBeGreaterThan(0.5);
      // Never under the car.
      expect(worst).toBeGreaterThan(0.1);
    }
  });

  it('count against the player who drives through where they stood, once', () => {
    expect(drive(30, 0, true).forced).toEqual([1]);
  });

  it('do not count against traffic, or a player who swerved away in time', () => {
    expect(drive(30, 0, false).forced).toEqual([]);
    expect(drive(30, 0, true, 4).forced).toEqual([]);
  });

  it('ignore cars passing in another lane', () => {
    expect(drive(30, 8, true).leaptAt).toBeNull();
  });

  it('walk the shoulder outside towns and cross the street in them', () => {
    let crossers = 0;
    let hikers = 0;
    for (let cell = 0; cell < 2000; cell++) {
      for (const w of peopleInCell(cell)) {
        if (w.crosser) {
          crossers++;
          expect(townNear(w.s)).not.toBeNull();
        } else hikers++;
        expect(Math.floor(w.home / CELL)).toBe(cell);
      }
    }
    expect(crossers).toBeGreaterThan(10);
    expect(hikers).toBeGreaterThan(300);
  });
});
