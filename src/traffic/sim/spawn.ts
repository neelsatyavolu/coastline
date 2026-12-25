/** Where new traffic appears: always out of sight, never on top of anyone. */
import { randomStream } from '../../core/noise';
import { VEHICLES, specOf } from '../specs';
import { bendSpeed } from './driver';
import { laneForNew, laneU, type Lane } from './lanes';
import { type Direction, type Player, type TrafficLevel, type Vehicle } from './state';

/** Vehicles per kilometre of each lane. */
export const DENSITY: Record<TrafficLevel, Record<Direction, number>> = {
  off: { 1: 0, [-1]: 0 },
  light: { 1: 4.2, [-1]: 4.6 },
  busy: { 1: 8.5, [-1]: 10 },
};

/** The stretch around the player that is kept populated. */
export const BEHIND = 280;
export const AHEAD = 820;
export const DROP_BEHIND = 340;
export const DROP_AHEAD = 980;
/** Nothing is placed this close to the player when the road is first filled. */
export const CLEAR_BEHIND = 45;
export const CLEAR_AHEAD = 75;
/** Closer than this, a new vehicle might be noticed appearing. */
export const ALWAYS_HIDDEN = 430;

export type Hidden = (s: number, u: number) => boolean;
export type Random = () => number;
export const createRandom = (seed: number): Random => randomStream(seed);

export const targetCount = (level: TrafficLevel, dir: Direction): number =>
  Math.round((DENSITY[level][dir] * (BEHIND + AHEAD)) / 1000);

function pickKind(random: Random, cars: readonly Vehicle[]): number {
  // Avoid two of the same model close together on the list.
  const recent = new Set(cars.slice(-3).map((c) => c.kind));
  const weights = VEHICLES.map((v, i) => (recent.has(i) ? v.weight * 0.15 : v.weight));
  let at = random() * weights.reduce((n, w) => n + w, 0);
  for (let i = 0; i < weights.length; i++) {
    at -= weights[i]!;
    if (at <= 0) return i;
  }
  return 0;
}

export function createVehicle(
  id: number, dir: Direction, s: number, random: Random, cars: readonly Vehicle[], kind = pickKind(random, cars),
): Vehicle {
  const spec = specOf(kind);
  const [slow, fast] = spec.cruise;
  const cruise = slow + random() * (fast - slow);
  const bias = (random() - 0.5) * 0.36;
  return {
    id, kind, dir, s, cruise, bias,
    paint: Math.floor(random() * spec.paints.length),
    plate: Math.floor(random() * 8),
    u: laneU(0, dir) + dir * bias, v: cruise, vu: 0, yaw: 0, yawRate: 0, accel: 0, stun: 0, held: 0,
    wheel: random() * 6, lane: 0, since: 0,
  };
}

/** A new vehicle in `lane`, already going no faster than the road ahead allows. */
const settled = (car: Vehicle, lane: Lane): Vehicle => {
  const placed = { ...car, lane, u: laneU(lane, car.dir) + car.dir * car.bias };
  return { ...placed, v: Math.min(car.v, bendSpeed(placed)) };
};

/** True if a vehicle at `s` keeps a safe distance from everything in that lane. */
export function hasRoom(cars: readonly Vehicle[], dir: Direction, s: number, room: number, lane: Lane = 0): boolean {
  return cars.every((c) => Math.abs(c.u - laneU(lane, dir)) > 2.4 || Math.abs(c.s - s) > room);
}

/** Fills the whole stretch at once, e.g. after the player is moved. */
export function populate(
  level: TrafficLevel, player: Player, random: Random, firstId: number,
): Vehicle[] {
  let cars: Vehicle[] = [];
  let id = firstId;
  for (const dir of [1, -1] as const) {
    const count = targetCount(level, dir);
    if (count === 0) continue;
    const spacing = (BEHIND + AHEAD) / count;
    // One car a little way ahead, so traffic is visible from the first moment.
    const first = player.s + (dir > 0 ? CLEAR_AHEAD + 8 + random() * 25 : CLEAR_AHEAD + 40 + random() * 60);
    for (let i = 0; i < count; i++) {
      let s = first + i * spacing + (random() - 0.5) * spacing * 0.55;
      if (s > player.s + AHEAD) s -= BEHIND + AHEAD;
      const offset = s - player.s;
      if (offset > -CLEAR_BEHIND && offset < CLEAR_AHEAD) continue;
      // Nobody starts behind a standing player: they would only queue up.
      if (dir > 0 && offset < 0 && player.vs < 8) continue;
      const lane = laneForNew(s, dir, random());
      if (!hasRoom(cars, dir, s, 32, lane)) continue;
      cars = [...cars, settled(createVehicle(id++, dir, s, random, cars), lane)];
    }
  }
  return cars;
}

/** At most one new vehicle for a lane that has run short, or null. */
export function replenish(
  cars: readonly Vehicle[], level: TrafficLevel, dir: Direction, player: Player, random: Random,
  id: number, hidden: Hidden, watching = false,
): Vehicle | null {
  const present = cars.filter((c) => c.dir === dir).length;
  if (present >= targetCount(level, dir)) return null;
  const fresh = createVehicle(id, dir, 0, random, cars);
  // A parked roadside patrol only sees its own side's traffic if it comes from behind.
  const overtaking = dir > 0 && (watching || (player.vs > 5 && fresh.cruise > player.vs + 3 && random() < 0.7));
  for (let attempt = 0; attempt < 4; attempt++) {
    const offset = overtaking ? -(150 + random() * 150) : ALWAYS_HIDDEN + random() * (AHEAD - ALWAYS_HIDDEN);
    const s = player.s + offset;
    const lane = laneForNew(s, dir, random());
    if (Math.abs(offset) < ALWAYS_HIDDEN && !hidden(s, laneU(lane, dir))) continue;
    if (!hasRoom(cars, dir, s, 55, lane)) continue;
    return settled({ ...fresh, s }, lane);
  }
  return null;
}
