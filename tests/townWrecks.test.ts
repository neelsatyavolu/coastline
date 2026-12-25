import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import { PATROL } from '../src/car/catalog/patrol';
import type { CarState } from '../src/car/physics';
import { STEP } from '../src/game/simulation';
import { nearestRoad } from '../src/patrol/town/ground';
import { signalClock } from '../src/patrol/town/signals';
import { PROFILES, town } from '../src/patrol/town/layout';
import { carAt, onRoad } from '../src/patrol/town/spots';
import { createTownTraffic } from '../src/patrol/town/traffic';
import { specOf } from '../src/traffic/specs';
import type { Vehicle } from '../src/traffic/sim/state';

const { spec } = PATROL;

/** Runs a cruiser into the back of a car on a divided road, leaves it off to the side, and watches the traffic. */
function bumpOnTheHighway(seed: number, closing: number, seconds: number) {
  signalClock.time = 0;
  const road = town().roads.filter((r) => r.cls === 'highway').sort((a, b) => b.path.length - a.path.length)[0]!;
  const s = road.path.length * 0.6;
  // Well off the road, out of everyone's way.
  const away: CarState = carAt(spec, onRoad(road, s, 1, PROFILES.highway.walk + 60));
  const traffic = createTownTraffic(seed);
  traffic.level = 'busy';
  for (let t = 0; t < 8; t += STEP) traffic.step(away, STEP, spec);
  const on = (v: Vehicle) => nearestRoad(v.u, -v.s, 14)?.road === road.id;
  const target = traffic.vehicles.filter((v) => on(v) && v.v > 10 && v.yawRate < 0.02)
    .sort((a, b) => Math.hypot(a.u - away.x, -a.s - away.z) - Math.hypot(b.u - away.x, -b.s - away.z))[0]!;
  const back = spec.halfLength + specOf(target.kind).length / 2 - 0.4;
  const hit = traffic.contact({
    ...away, x: target.u - Math.sin(target.yaw) * back, z: -target.s + Math.cos(target.yaw) * back, heading: target.yaw, vf: target.v + closing,
  }, spec);
  // The shortest queue over the last light cycle, so that cars waiting at a red light do not count.
  let still = Infinity;
  for (let t = 0; t < seconds; t += STEP) {
    traffic.step(away, STEP, spec);
    if (t < seconds - 40) continue;
    const place = traffic.vehicles.find((v) => v.id === target.id) ?? target;
    still = Math.min(still, traffic.vehicles.filter((v) => v.id !== target.id && v.v < 0.5 && on(v)
      && Math.hypot(v.u - place.u, v.s - place.s) < 90).length);
  }
  const after = traffic.vehicles.find((v) => v.id === target.id);
  return { hit: !!hit, after, still };
}

describe('traffic after a knock', () => {
  it.each([1, 2, 3, 4, 5, 6])('lets a driver who was only nudged carry on (seed %i)', (seed) => {
    const { hit, after } = bumpOnTheHighway(seed, 4, 20);
    expect(hit).toBe(true);
    expect(!after || after.v > 5).toBe(true);
  });

  it.each([1, 2, 3, 4, 5, 6])('goes round a car wrecked in its lane instead of queueing behind it for good (seed %i)', (seed) => {
    const { hit, after, still } = bumpOnTheHighway(seed, 16, 80);
    expect(hit).toBe(true);
    expect(after?.v).toBe(0);
    // Without going round there are 10 to 15.
    expect(still).toBeLessThanOrEqual(3);
  });
});
