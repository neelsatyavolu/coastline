/**
 * A whole chase without a screen: the player's car on its own physics, driven by
 * a bot that holds a speed and keeps switching to whichever lane has the most
 * free road (traffic and police alike), against the squad, among traffic, under
 * the wanted rules. Roadblocks, spikes and the helicopter are left out.
 */
import { autopilot } from '../src/car/autopilot';
import { GT3 as ENTRY } from '../src/car/catalog/gt3';
import { spawn, speedOf, stepCar, type CarState } from '../src/car/physics';
import { createEventBus, type GameEvent } from '../src/game/events';
import { asTraffic } from '../src/police/asTraffic';
import { boxedIn, closedSides, hemmedIn, type Sides } from '../src/police/box';
import type { Unit } from '../src/police/driver';
import { NO_PURSUIT, stepPursuit, type Pursuit } from '../src/police/pursuit';
import { createSquad, nearestUnit } from '../src/police/units';
import { createRandom } from '../src/traffic/sim/spawn';
import { createTraffic, playerOn } from '../src/traffic/sim/traffic';
import type { Player, TrafficLevel, Vehicle } from '../src/traffic/sim/state';
import { roadHeading } from '../src/world/road';

const DT = 1 / 120;
/** The wanted rules and the squad's joining run once a frame, every this many physics steps. */
const FRAME = 4;
const GT3 = ENTRY.spec;
const SETTINGS = { assist: 'full', transmission: 'auto', spec: GT3 } as const;
const LANES = [-5.4, -1.9, 1.9, 5.4];

/** The lane with the most free road ahead of the player, sticking to the one it is in unless another is clearly better. */
function bestLane(p: Player, around: readonly Vehicle[], current: number): number {
  let best = current;
  let room = -Infinity;
  for (const lane of LANES) {
    let free = 120;
    for (const car of around) {
      const ahead = car.s - p.s;
      if (ahead < -3 || Math.abs(car.u - lane) > 2.2) continue;
      free = Math.min(free, ahead - (car.dir < 0 ? 60 : 0));
    }
    const value = free - Math.abs(lane - current) * 3;
    if (value > room) {
      room = value;
      best = lane;
    }
  }
  return best;
}

export interface ChaseOptions {
  readonly level: Pursuit['level'];
  /** The speed the player holds, m/s. */
  readonly cruise: number;
  readonly seconds: number;
  readonly seed: number;
  readonly traffic?: TrafficLevel;
  readonly start?: number;
  /** Sees each frame, for looking into a run. */
  readonly watch?: (t: number, quarry: Player, units: readonly Unit[], sides: Sides, speed: number, events: readonly GameEvent[]) => void;
}

/** Seconds until the player is busted, or Infinity if they never are. */
export function bustedAfter({ level, cruise, seconds, seed, traffic: density = 'busy', start = 4000, watch }: ChaseOptions): number {
  const bus = createEventBus();
  const squad = createSquad(bus);
  let quarry: Player = { s: start, u: 1.9, vs: cruise, halfLength: 2.3, halfWidth: 1 };
  // The player sees 300 m ahead and 120 m behind in the mirror.
  const hidden = (s: number): boolean => s - quarry.s > 300 || s - quarry.s < -120;
  const traffic = createTraffic(hidden, seed, density);
  const random = createRandom(seed);
  let car: CarState = { ...spawn(start, 1.9), vf: cruise };
  let pursuit: Pursuit = { ...NO_PURSUIT, level, state: 'chased' };
  let lane = 1.9;
  squad.alert();
  for (let i = 0; i < seconds / DT; i++) {
    quarry = playerOn(car, GT3);
    const police = squad.units.map((u) => asTraffic(u, null));
    if (i % 24 === 0) lane = bestLane(quarry, [...traffic.vehicles, ...police], lane);
    car = stepCar(car, autopilot(GT3, car, cruise, lane), SETTINGS, DT).car;
    traffic.others = police;
    car = traffic.step(car, DT, GT3)?.car ?? car;
    car = squad.step(car, DT, GT3, traffic.vehicles)?.car ?? car;
    if (i % FRAME !== 0) continue;
    const facing = Math.cos(car.heading - roadHeading(quarry.s)) >= 0 ? 1 : -1;
    const sides = closedSides(quarry, squad.units, facing, traffic.vehicles);
    watch?.(i * DT, quarry, squad.units, sides, speedOf(car), bus.drain());
    const seen = { nearest: nearestUnit(squad.units, quarry), speed: speedOf(car), boxed: boxedIn(sides), hemmed: hemmedIn(sides) };
    const step = stepPursuit(pursuit, [], seen, DT * FRAME);
    if (step.pursuit.state === 'busted') return i * DT;
    if (step.pursuit.level === 0) return Infinity;
    // The level stays put, so each run measures one level.
    pursuit = { ...step.pursuit, level, since: 0 };
    squad.manage(pursuit, quarry, hidden, traffic.vehicles, random, DT * FRAME);
  }
  return Infinity;
}
