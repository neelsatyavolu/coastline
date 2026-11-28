/** The population of the road: stepping, spawning, collisions and the self-drive limit. */
import type { CarSpec } from '../../car/catalog/types';
import { speedOf, type CarState } from '../../car/physics';
import { toRoadCoords, roadHeading } from '../../world/road';
import { collide } from './collision';
import { drive, keepInside, separate } from './driver';
import type { Touch } from './encounters';
import {
  ALWAYS_HIDDEN, CLEAR_AHEAD, CLEAR_BEHIND, DROP_AHEAD, DROP_BEHIND, createRandom, populate, replenish, type Hidden,
} from './spawn';
import { LANE, halfLength, halfWidth, type Player, type TrafficLevel, type Vehicle } from './state';

const SPAWN_EVERY = 0.3;
const PLAYER_HALF_LENGTH = 2.32;
/** A jump this large in one step means the player was moved, not driven. */
const TELEPORT = 25;

export interface Hit {
  readonly car: CarState;
  /** Closing speed of a fresh hit, m/s. */
  readonly impact: number;
  /** The vehicle hit hardest in this step. */
  readonly id: number;
  /** Every vehicle touched in this step. */
  readonly contacts: readonly Touch[];
}

export interface Traffic {
  readonly vehicles: readonly Vehicle[];
  level: TrafficLevel;
  /**
   * Vehicles driven by something else (the rival): these drivers see them and
   * keep clear, but never move them or touch them. Ids must not clash with traffic.
   */
  others: readonly Vehicle[];
  /** Advances one fixed step; returns the pushed player, a `spec` car, if anything touched. */
  step(player: CarState, dt: number, spec: CarSpec): Hit | null;
  /** Takes away whatever is around a car that has just been put on the road. */
  clearAround(car: CarState): void;
  /** Speed the self-driving car should hold for what is ahead, or null. */
  limit(car: CarState): number | null;
  /**
   * Replaces everything, for inspection and tests, and stops further spawning.
   * With `parked`, nothing drives itself; collisions still move things.
   */
  place(vehicles: readonly Vehicle[], parked?: boolean): void;
}

export const playerOn = (car: CarState): Player => {
  const { s, u } = toRoadCoords(car.x, car.z);
  const road = roadHeading(s);
  const vx = Math.sin(car.heading) * car.vf + Math.cos(car.heading) * car.vr;
  const vz = -Math.cos(car.heading) * car.vf + Math.sin(car.heading) * car.vr;
  return { s, u, vs: vx * Math.sin(road) - vz * Math.cos(road) };
};

export function createTraffic(hidden: Hidden, seed = 20261127, initial: TrafficLevel = 'light'): Traffic {
  const random = createRandom(seed);
  let level = initial;
  let vehicles: readonly Vehicle[] = [];
  let nextId = 1;
  let last: { s: number; speed: number } | null = null;
  let wait = 0;
  let turn: 1 | -1 = 1;
  let frozen = false;
  let still = false;
  let others: readonly Vehicle[] = [];

  const clear = (player: Player): void => {
    vehicles = vehicles.filter((c) => c.s - player.s < -CLEAR_BEHIND || c.s - player.s > CLEAR_AHEAD);
  };

  const refill = (player: Player): void => {
    vehicles = populate(level, player, random, nextId);
    nextId = vehicles.reduce((n, c) => Math.max(n, c.id + 1), nextId);
  };

  return {
    get vehicles() { return vehicles; },
    get others() { return others; },
    set others(next) { others = next; },
    get level() { return level; },
    set level(next) {
      if (next === level) return;
      const was = level;
      level = next;
      if (next === 'off') vehicles = [];
      else if (was === 'off') last = null;
    },
    place(list, parked = false) {
      still = parked;
      vehicles = list;
      nextId = list.reduce((n, c) => Math.max(n, c.id + 1), nextId);
      frozen = true;
    },
    step(car, dt, spec) {
      const player = playerOn(car);
      const speed = speedOf(car);
      const moved = last === null || Math.abs(player.s - last.s) > TELEPORT;
      if (moved && !frozen) refill(player);
      last = { s: player.s, speed };
      if (level === 'off' && !frozen) return null;

      const before = vehicles;
      const seen = others.length > 0 ? before.concat(others) : before;
      let cars = still
        ? before.map((c) => (c.stun > 0 ? drive(c, seen, player, dt) : c))
        : separate(before.map((c) => drive(c, seen, player, dt)));
      let pushed = car;
      let impact = 0;
      const contacts: Touch[] = [];
      let hardest: Touch | null = null;
      for (let i = 0; i < cars.length; i++) {
        const other = cars[i]!;
        if (Math.abs(other.s + pushed.z) > 9) continue;
        const contact = collide(spec, pushed, other);
        if (!contact) continue;
        const touch = { id: other.id, closing: contact.closing };
        contacts.push(touch);
        if (!hardest || touch.closing > hardest.closing) hardest = touch;
        pushed = contact.player;
        const struck = keepInside(contact.vehicle);
        // A vehicle against the rail cannot give way, so the player takes its share too.
        const held = struck.u - contact.vehicle.u;
        if (held !== 0) {
          const road = roadHeading(struck.s);
          pushed = { ...pushed, x: pushed.x + Math.cos(road) * held, z: pushed.z + Math.sin(road) * held };
        }
        cars = cars.map((c, j) => (j === i ? struck : c));
        if (contact.closing > 1.2) impact = Math.max(impact, contact.closing);
      }

      wait -= dt;
      if (wait <= 0 && !frozen) {
        wait = SPAWN_EVERY;
        // Left far behind, a vehicle goes once nobody can be looking at it.
        cars = cars.filter((c) => {
          const offset = c.s - player.s;
          if (offset >= DROP_AHEAD) return false;
          return offset > -DROP_BEHIND || (offset > -ALWAYS_HIDDEN * 1.5 && !hidden(c.s, c.u));
        });
        const fresh = replenish(cars, level, turn, player, random, nextId, hidden);
        if (fresh) {
          cars = [...cars, fresh];
          nextId++;
        }
        turn = turn > 0 ? -1 : 1;
      }
      vehicles = cars;
      return hardest ? { car: pushed, impact, id: hardest.id, contacts } : null;
    },
    clearAround(car) {
      if (!frozen) clear(playerOn(car));
    },
    limit(car) {
      const player = playerOn(car);
      const speed = speedOf(car);
      let best: number | null = null;
      for (const other of vehicles) {
        const ahead = other.s - player.s;
        if (ahead <= 0 || ahead > 160) continue;
        // Whatever is in, or drifting into, the lane the car drives in.
        const reach = halfWidth(other) + 1.2;
        if (Math.abs(other.u - LANE) > reach && Math.abs(other.u - player.u) > reach) continue;
        const gap = ahead - halfLength(other) - PLAYER_HALF_LENGTH;
        const their = other.v * other.dir;
        const room = Math.max(0, gap - 6 - speed * (their < -1 ? 1.1 : 0.45));
        let safe = Math.sqrt(Math.max(0, their) ** 2 + 2 * 3.8 * room);
        if (gap < 7) safe = Math.max(0, Math.min(safe, their - 1.5));
        best = best === null ? safe : Math.min(best, safe);
      }
      return best;
    },
  };
}
