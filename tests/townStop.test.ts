/** The town's traffic round a suspect who has been stopped: it goes by or waits, and drives into nobody. */
import { describe, expect, it, vi } from 'vitest';
import { PATROL } from '../src/car/catalog/patrol';
import { SUPRA } from '../src/car/catalog/supra';
import { STEP } from '../src/game/simulation';
import { asTraffic } from '../src/patrol/roadside';
import { PROFILES, town, type RoadClass } from '../src/patrol/town/layout';
import { signalClock } from '../src/patrol/town/signals';
import { carAt, onRoad } from '../src/patrol/town/spots';
import { createTownTraffic } from '../src/patrol/town/traffic';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

const { spec } = PATROL;

/** A chase that comes to rest over 3 s and stands there for 30: what was hit, and who got by. */
function stop(seed: number, cls: RoadClass, { askew, fromEnd, lane = 0, alone = false, wait = 30 }: { askew: number; fromEnd?: number; lane?: number; alone?: boolean; wait?: number }) {
  signalClock.time = 0;
  const road = town().roads.filter((r) => r.cls === cls && r.path.length > 200
    && Math.hypot(r.path.points[0]!, r.path.points[1]!) < 1500)[seed]!;
  const s = road.path.length - (fromEnd ?? road.path.length / 2);
  const offset = PROFILES[cls].lanes[lane]!;
  const traffic = createTownTraffic(seed, 'busy');
  const hits = new Set<number>(), behind = new Set<number>(), past = new Set<number>();
  for (let i = 0; i < (3 + wait) / STEP; i++) {
    const left = Math.max(0, 3 - i * STEP), v = 28 * left / 3, back = 28 * left * left / 6;
    const at = (d: number, side: number, turned: number) => {
      const car = carAt(spec, onRoad(road, Math.max(2, s - d), 1, side));
      return { ...car, vf: v, heading: car.heading + turned * Math.max(0, 1 - left) };
    };
    const suspect = at(back, offset, askew), beside = at(back + 9 + left * 6, offset - 1, 0);
    // Left on its own, the police are streets away: traffic is only kept near them.
    const cop = alone ? { ...beside, x: beside.x + 200 } : beside;
    traffic.fleeing = left > 0 ? suspect : null;
    traffic.others = [asTraffic(suspect)];
    const touched = [...traffic.step(cop, STEP, spec)?.contacts ?? [], ...traffic.contact(suspect, SUPRA.spec)?.contacts ?? []];
    if (left > 0) continue;
    for (const c of touched) hits.add(c.id);
    const sin = Math.sin(cop.heading), cos = Math.cos(cop.heading);
    for (const c of traffic.vehicles) {
      const dx = c.u - suspect.x, dz = -c.s - suspect.z, ahead = dx * sin - dz * cos;
      if (Math.hypot(dx, dz) > 60 || Math.cos(c.yaw - cop.heading) < 0.7) continue;
      if (ahead < -8) behind.add(c.id);
      else if (ahead > 8 && behind.has(c.id)) past.add(c.id);
    }
  }
  return { hits: hits.size, past: past.size };
}

describe('town traffic at a stop', () => {
  it('goes round a suspect stopped across a highway lane', () => {
    const scenes = [0, 1, 2].map((seed) => stop(seed, 'highway', { askew: 1.05, lane: 2 }));
    expect(scenes.map((r) => r.hits)).toEqual([0, 0, 0]);
    expect(scenes.reduce((n, r) => n + r.past, 0)).toBeGreaterThan(6);
  });

  it('gets by a car left standing in the only lane of a street', () => {
    const scenes = [0, 1, 2, 3, 4, 5].map((seed) => stop(seed, 'local', { askew: 0, alone: true, wait: 90 }));
    expect(scenes.map((r) => r.hits)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(scenes.reduce((n, r) => n + r.past, 0)).toBeGreaterThan(3);
  });

  it('does not turn into a suspect stopped just short of a junction', () => {
    expect([0, 1, 2, 3].map((seed) => stop(seed, 'arterial', { askew: 0.6, fromEnd: 8 }).hits)).toEqual([0, 0, 0, 0]);
  });
});
