/**
 * What the police add at higher levels: a roadblock ahead from level 3 (with a
 * spike strip from level 4) and the helicopter at level 5.
 */
import type { CarSpec } from '../car/catalog/types';
import type { CarState } from '../car/physics';
import type { Box } from '../traffic/sim/collision';
import type { Player } from '../traffic/sim/state';
import { inTunnel } from '../world/tunnels';
import { createUnit } from './driver';
import { launchHeli, heliRange, stepHeli, type Heli, type Target } from './helicopter';
import { responseFor, type Pursuit } from './pursuit';
import { planRoadblock, roadblockSite, type RoadblockPlan } from './roadblock';
import { onSpikes, spikeTyres } from './spikes';
import type { Squad } from './units';

/** How far ahead a roadblock is set up, metres: far enough to see it coming. */
const ROADBLOCK_AHEAD = 800;
const ROADBLOCK_REST = 35;
const HELI_GONE = 1200;

export interface Response {
  readonly roadblock: RoadblockPlan | null;
  /** The spike strip while it can still catch the player. */
  readonly spikes: Box | null;
  readonly heli: Heli | null;
  /** Where the searchlight falls (world, z = -s), or null. */
  readonly light: { x: number; z: number } | null;
  update(pursuit: Pursuit, quarry: Player, target: Target, dt: number): void;
  /** Tears the tyres of a car that drives onto the strip; null if it did not. */
  spike(car: CarState, spec: CarSpec): CarState | null;
  /** The chase is over: the helicopter flies off, no new roadblocks. */
  standDown(): void;
  clear(): void;
}

export function createResponse(squad: Squad): Response {
  let roadblock: RoadblockPlan | null = null;
  let way: 1 | -1 = 1;
  let armed = false;
  let rest = 0;
  let heli: Heli | null = null;
  let light: { x: number; z: number } | null = null;
  let lastSeen: { x: number; z: number } | null = null;

  const setUp = (pursuit: Pursuit, quarry: Player): void => {
    way = quarry.vs >= 0 ? 1 : -1;
    const s = roadblockSite(quarry.s + way * ROADBLOCK_AHEAD, way);
    if ((s - quarry.s) * way < ROADBLOCK_AHEAD - 50 || (s - quarry.s) * way > ROADBLOCK_AHEAD + 1500) return;
    roadblock = planRoadblock(s, pursuit.level, way);
    armed = roadblock.spikes !== null;
    for (const car of roadblock.parked) {
      // Parked facing the way the player comes, lights on.
      squad.add(createUnit(0, car.kind, car.s, car.u, car.yaw + (way > 0 ? Math.PI : 0), 0, -1, pursuit.level, 'parked'));
    }
  };

  return {
    get roadblock() { return roadblock; },
    get spikes() { return armed && roadblock ? roadblock.spikes : null; },
    get heli() { return heli; },
    get light() { return light; },
    update(pursuit, quarry, target, dt) {
      const on = pursuit.level > 0 && pursuit.state !== 'busted';
      const wants = responseFor(pursuit.level);
      rest = Math.max(0, rest - dt);
      if (roadblock && ((quarry.s - roadblock.s) * way > 60 || Math.abs(quarry.s - roadblock.s) > 2500)) {
        roadblock = null;
        armed = false;
        rest = ROADBLOCK_REST;
      }
      if (on && wants.roadblocks && !roadblock && rest <= 0 && Math.abs(quarry.vs) > 8) setUp(pursuit, quarry);

      if (on && wants.helicopter && (!heli || heli.leaving)) heli = heli && heli.leaving ? { ...heli, leaving: false } : launchHeli(target, Math.atan2(target.vx, -target.vz));
      if (heli && !(on && wants.helicopter) && !heli.leaving) heli = { ...heli, leaving: true };
      if (heli) {
        heli = stepHeli(heli, { ...target, hidden: target.hidden || inTunnel(quarry.s) }, dt);
        if (heli.leaving && heliRange(heli, target) > HELI_GONE) heli = null;
      }
      if (heli?.sees) lastSeen = { x: target.x, z: target.z };
      // Seen: on the player. Searching: sweeping round where they were last seen.
      light = !heli || heli.leaving ? null : heli.sees ? { x: target.x, z: target.z }
        : lastSeen && heli.age > 0 ? { x: lastSeen.x + Math.sin(heli.age * 0.9) * 22, z: lastSeen.z + Math.cos(heli.age * 0.7) * 22 } : null;
    },
    spike(car, spec) {
      const strip = armed && roadblock ? roadblock.spikes : null;
      if (!strip || (car.flat ?? 0) > 0 || !onSpikes(spec, car, strip)) return null;
      armed = false;
      return spikeTyres(car);
    },
    standDown() {
      if (heli) heli = { ...heli, leaving: true };
      roadblock = null;
      armed = false;
    },
    clear() {
      roadblock = null;
      armed = false;
      heli = null;
      light = null;
      lastSeen = null;
      rest = 0;
    },
  };
}
