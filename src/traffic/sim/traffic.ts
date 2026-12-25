/** The population of the road: stepping, spawning, collisions and the self-drive limit. */
import type { CarSpec } from '../../car/catalog/types';
import { STANDARD, type DriveStyle } from '../../car/driveStyle';
import { PIT_CLEAR, PIT_KNOCK } from '../../car/pit';
import { speedOf, type CarState } from '../../car/physics';
import { toRoadCoords, roadHeading } from '../../world/road';
import { collide, pit } from './collision';
import { drive, keepInside, separate } from './driver';
import type { Touch } from './encounters';
import {
  ALWAYS_HIDDEN, CLEAR_AHEAD, CLEAR_BEHIND, DROP_AHEAD, DROP_BEHIND, createRandom, populate, replenish, type Hidden,
} from './spawn';
import { laneU } from './lanes';
import { inPath, lookRange, speedBehind } from './overtake';
import { halfLength, halfWidth, type Player, type TrafficLevel, type Vehicle } from './state';
import { isPolice } from '../../car/catalog';

const SPAWN_EVERY = 0.3;
/** A jump this large in one step means the player was moved, not driven. */
const TELEPORT = 25;
/** Either side of a closed spot, vehicles nobody can see leave the road, metres. */
export const CLOSED_REACH = 90;
/** Traffic coming up to a closed spot waits this far short of it, metres. */
export const CLOSED_HOLD = 45;
/** How fast a stopped car backs out of a closed spot, m/s, and how far past the spot it may be and still do so. */
const BACKING = 3;
const PASSED = 4;
const BACK_GAP = 1.5;

/** Whether `behind` is stopped close behind `front`, in its way if it reverses. */
const queued = (front: Vehicle, behind: Vehicle): boolean => {
  const apart = (front.s - behind.s) * front.dir;
  return behind.dir === front.dir && apart > 0 && apart < halfLength(front) + halfLength(behind) + BACK_GAP
    && Math.abs(behind.u - front.u) < halfWidth(front) + halfWidth(behind);
};

/**
 * A car stopped inside a closed spot, or queued behind one that is backing out,
 * reverses towards the holding line while there is room behind it; null if this
 * car has no need to.
 */
function backedOut(car: Vehicle, spot: number, cars: readonly Vehicle[], dt: number): Vehicle | null {
  const needs = (c: Vehicle): boolean => {
    const short = (spot - c.s) * c.dir;
    return c.stun === 0 && c.v <= 1 && short >= -PASSED
      && (short <= CLOSED_HOLD + PASSED || cars.some((front) => queued(front, c) && needs(front)));
  };
  if (!needs(car)) return null;
  const step = cars.some((other) => queued(car, other)) ? 0 : BACKING * dt;
  return { ...car, s: car.s - car.dir * step, v: 0, vu: 0, accel: 0, wheel: car.wheel - step };
}

/** Something standing in each lane either side of a closed spot, which drivers stop behind. */
const barriersAt = (spot: number): Vehicle[] => ([1, -1] as const).flatMap((dir) => ([0, 1] as const).map((lane) => {
  const s = spot - dir * CLOSED_HOLD;
  return {
    // Ids below the rival's, so nothing mistakes them for a car.
    id: -100 - lane - (dir > 0 ? 0 : 2), kind: 0, paint: 0, plate: 0, dir, s, u: laneU(lane, dir),
    v: 0, vu: 0, yaw: 0, yawRate: 0, cruise: 0.01, bias: 0, accel: 0, stun: 0, held: 0, wheel: 0, lane, since: 0,
  };
}));

export interface Hit {
  readonly car: CarState;
  /** Closing speed of a fresh hit, m/s. */
  readonly impact: number;
  /** The vehicle hit hardest in this step. */
  readonly id: number;
  /** Every vehicle touched in this step. */
  readonly contacts: readonly Touch[];
  /** The vehicle PITted in this step, if one was. */
  readonly pitted?: number;
}

export interface Traffic {
  readonly vehicles: readonly Vehicle[];
  level: TrafficLevel;
  /** Feed passing vehicles to a stationary roadside patrol. */
  watching: boolean;
  /** Pose of a traffic car now driven by the pursuit, for the fleet renderer. */
  pursued: Vehicle | null;
  /** A car running from the police with sirens behind it, or null: drivers move over for the chase. */
  fleeing: CarState | null;
  /** Transfer the actual vehicle to the pursuit simulation. */
  take(id: number): Vehicle | undefined;
  /**
   * Vehicles driven by something else (the rival): these drivers see them and
   * keep clear, but never move them or touch them. Ids must not clash with traffic.
   */
  others: readonly Vehicle[];
  /** A spot the police have closed, as a distance down the road, or null. */
  closed: number | null;
  /** Advances one fixed step; returns the pushed player, a `spec` car, if anything touched. */
  /** `push`: how hard the player presses traffic ahead to move over (see `Player.push`). */
  step(player: CarState, dt: number, spec: CarSpec, push?: number): Hit | null;
  /** Resolve a second simulated car against the live traffic without advancing time again. */
  contact(car: CarState, spec: CarSpec, allowPit?: boolean): Hit | null;
  /** Takes away whatever is around a car that has just been put on the road. */
  clearAround(car: CarState): void;
  /**
   * Speed the self-driving car should hold for what is ahead, or null. `lane`
   * is the offset it is holding or moving to, its own lane unless given.
   */
  limit(car: CarState, style?: DriveStyle, lane?: number): number | null;
  /**
   * Replaces everything, for inspection and tests, and stops further spawning.
   * With `parked`, nothing drives itself; collisions still move things.
   */
  place(vehicles: readonly Vehicle[], parked?: boolean): void;
}

/** The size of a body, from a car's spec. */
export type Body = Pick<CarSpec, 'halfLength' | 'halfWidth' | 'bodyAhead'>;

/** Used only until the first step says which car is being driven. */
const SOME_CAR: Body = { halfLength: 2.3, halfWidth: 1, bodyAhead: 0 };

/** The player's car as traffic sees it: where its body is, and how big. */
export const playerOn = (car: CarState, body: Body = SOME_CAR): Player => {
  const ahead = body.bodyAhead ?? 0;
  const { s, u } = toRoadCoords(car.x + Math.sin(car.heading) * ahead, car.z - Math.cos(car.heading) * ahead);
  const road = roadHeading(s);
  const vx = Math.sin(car.heading) * car.vf + Math.cos(car.heading) * car.vr;
  const vz = -Math.cos(car.heading) * car.vf + Math.sin(car.heading) * car.vr;
  return { s, u, vs: vx * Math.sin(road) - vz * Math.cos(road), halfLength: body.halfLength, halfWidth: body.halfWidth };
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
  let body = SOME_CAR;
  let clock = 0;
  let closed: number | null = null;
  /** When each vehicle was last PITted. */
  const spunAt = new Map<number, number>();

  const clear = (player: Player): void => {
    vehicles = vehicles.filter((c) => c.s - player.s < -CLEAR_BEHIND || c.s - player.s > CLEAR_AHEAD);
  };

  let watching = false;
  // A roadside patrol watches busy traffic whatever the setting, as in the town.
  const density = (): TrafficLevel => (watching ? 'busy' : level);

  const refill = (player: Player): void => {
    vehicles = populate(density(), player, random, nextId);
    nextId = vehicles.reduce((n, c) => Math.max(n, c.id + 1), nextId);
  };

  return {
    get vehicles() { return vehicles; },
    get watching() { return watching; },
    set watching(next) { watching = next; },
    pursued: null,
    fleeing: null,
    take(id) {
      const car = vehicles.find((v) => v.id === id);
      if (car) vehicles = vehicles.filter((v) => v !== car);
      return car;
    },
    get others() { return others; },
    set others(next) { others = next; },
    get closed() { return closed; },
    set closed(next) { closed = next; },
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
    step(car, dt, spec, push = 1) {
      body = spec;
      clock += dt;
      const player = { ...playerOn(car, body), push };
      const chase = this.fleeing && !watching ? playerOn(this.fleeing) : null;
      const speed = speedOf(car);
      const moved = last === null || Math.abs(player.s - last.s) > TELEPORT;
      if (moved && !frozen) refill(player);
      last = { s: player.s, speed };
      if (density() === 'off' && !frozen) return null;

      const before = vehicles;
      const blocked = closed === null ? others : others.concat(barriersAt(closed));
      const seen = blocked.length > 0 ? before.concat(blocked) : before;
      vehicles = still
        ? before.map((c) => (c.stun > 0 ? drive(c, seen, player, dt, chase) : c))
        : separate(before.map((c) => (closed === null ? null : backedOut(c, closed, before, dt)) ?? drive(c, seen, player, dt, chase)));
      const hit = this.contact(car, spec, !isPolice(spec.id));
      let cars = vehicles;
      wait -= dt;
      if (wait <= 0 && !frozen) {
        wait = SPAWN_EVERY;
        // Left far behind, a vehicle goes once nobody can be looking at it.
        cars = cars.filter((c) => {
          if (closed !== null && Math.abs(c.s - closed) < CLOSED_REACH && hidden(c.s, c.u)) return false;
          const offset = c.s - player.s;
          if (offset >= DROP_AHEAD) return false;
          // Cars that have passed a parked patrol make room for more coming up from behind.
          if (watching && c.dir > 0 && offset > ALWAYS_HIDDEN) return false;
          return offset > -DROP_BEHIND || (offset > -ALWAYS_HIDDEN * 1.5 && !hidden(c.s, c.u));
        });
        const fresh = replenish(cars, density(), turn, player, random, nextId, hidden, watching);
        if (fresh && !(closed !== null && Math.abs(fresh.s - closed) < CLOSED_REACH)) {
          cars = [...cars, fresh];
          nextId++;
        }
        turn = turn > 0 ? -1 : 1;
      }
      vehicles = cars;
      return hit;
    },
    contact(car, spec, allowPit = false) {
      let cars = vehicles;
      let pushed = car;
      let impact = 0;
      const contacts: Touch[] = [];
      let hardest: Touch | null = null;
      let pitted: number | undefined;
      for (let i = 0; i < cars.length; i++) {
        const other = cars[i]!;
        if (Math.abs(other.s + pushed.z) > halfLength(other) + 6) continue;
        if (clock - (spunAt.get(other.id) ?? -Infinity) < PIT_CLEAR) continue;
        // Scripted spins belong to free drive only. Patrol and suspect use impulses.
        const spun = allowPit ? pit(spec, pushed, other) : null;
        if (spun) {
          pushed = spun.player;
          cars = cars.map((c, j) => (j === i ? spun.vehicle : c));
          spunAt.set(other.id, clock);
          pitted = other.id;
          impact = Math.max(impact, PIT_KNOCK);
          continue;
        }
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

      vehicles = cars;
      if (pitted !== undefined) return { car: pushed, impact, id: hardest?.id ?? pitted, contacts, pitted };
      return hardest ? { car: pushed, impact, id: hardest.id, contacts } : null;
    },
    clearAround(car) {
      if (!frozen) clear(playerOn(car, body));
    },
    limit(car, style = STANDARD, lane = laneU(0, 1)) {
      const player = playerOn(car, body);
      const speed = speedOf(car);
      const range = lookRange(speed);
      let best: number | null = null;
      for (const other of vehicles) {
        const ahead = other.s - player.s;
        if (ahead <= 0 || ahead > range) continue;
        // Out passing across the line, braking for what comes the other way only leaves the car
        // out there longer: the planner finishes the pass or drops back instead.
        if (lane < 0 && other.dir < 0) continue;
        // Whatever is in, or coming across into, the lane the car drives in.
        const inLane = inPath(other, lane);
        if (!inLane && Math.abs(other.u - player.u) > halfWidth(other) + 1.2) continue;
        const gap = ahead - halfLength(other) - player.halfLength;
        let safe = speedBehind(gap, other.v * other.dir, speed, style);
        // Steering out from behind something stopped needs the car to roll.
        if (!inLane && other.dir > 0 && gap > 4) safe = Math.max(safe, 2.5);
        best = best === null ? safe : Math.min(best, safe);
      }
      return best;
    },
  };
}
