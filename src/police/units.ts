/**
 * The police on the road: where units join the chase (always out of sight and
 * at least SPAWN_MIN away), how many there are for the level, stepping them
 * with the physics, and contact with the player's car.
 */
import type { CarSpec } from '../car/catalog/types';
import { PIT_CLEAR, PIT_KNOCK } from '../car/pit';
import type { CarState } from '../car/physics';
import { createContactLog, HARD_HIT, type EventBus } from '../game/events';
import { playerOn } from '../traffic/sim/traffic';
import type { Player, Vehicle } from '../traffic/sim/state';
import { landLimit } from '../car/barriers';
import { clamp } from '../core/math';
import { barrierSea, openLanes, laneCentre } from '../world/lanes';
import { lateralX } from '../world/road';
import { bump, pit } from './contact';
import { chaseStep, createUnit, type Unit } from './driver';
import { assignPlaces } from './places';
import type { Pursuit } from './pursuit';
import { KIND_TIER, fleetFor, kindFor, type UnitKind } from './tiers';

export const SPAWN_MIN = 150;
/** Units this far away have lost the player for good and are taken off the road. */
const DROP = 900;
/** Roadblock cars are kept this far off, metres (the response gives up on a roadblock at 2,500 m). */
const PARKED_DROP = 2600;
/** Seconds between sharing out the places round the player again. */
const SHARE_EVERY = 0.5;
/** Seconds after a level rises in which units join even while the player is out of sight. */
const REINFORCE = 8;
/** A unit joining from behind comes in this share faster than the player per level. */
const JOIN_EXTRA = 0.05;
/** Extra yaw a landed police PIT gives the player, rad/s, by wanted level; none below 3. */
const PIT_KICK: readonly number[] = [0, 0, 0, 0.8, 1.2, 1.6];
/** Slowest sideways closing that counts as a PIT landing, m/s. */
const PIT_CLOSING = 1;
const PIT_YAW_MAX = 2.6;

export type Random = () => number;
export type Hidden = (s: number, u: number) => boolean;

export interface Spot {
  readonly s: number;
  readonly u: number;
  readonly yaw: number;
  /** Ahead of the player, coming the other way. */
  readonly oncoming: boolean;
}

/** A place on the road out of sight of the player, clear of traffic, or null. */
export function spawnSpot(
  quarry: Player, random: Random, hidden: Hidden, around: readonly Vehicle[], taken: ReadonlyArray<{ readonly s: number; readonly u: number }> = [],
): Spot | null {
  const way: 1 | -1 = quarry.vs < -1 ? -1 : 1;
  for (let attempt = 0; attempt < 14; attempt++) {
    const oncoming = random() < 0.4;
    const distance = oncoming ? 260 + random() * 220 : SPAWN_MIN + 20 + random() * (180 + attempt * 30);
    const s = quarry.s + way * (oncoming ? distance : -distance);
    const dir: 1 | -1 = oncoming ? (-way as 1 | -1) : way;
    const lane = Math.floor(random() * openLanes(s)) as 0 | 1 | 2;
    const u = dir * laneCentre(lane);
    if (u < landLimit(s) + 1.3 || u > barrierSea(s) - 1.3) continue;
    if (Math.abs(s - quarry.s) < SPAWN_MIN || !hidden(s, u)) continue;
    const busy = around.some((car) => Math.abs(car.s - s) < 12 && Math.abs(car.u - u) < 2.8);
    if (busy || taken.some((t) => Math.abs(t.s - s) < 14 && Math.abs(t.u - u) < 3)) continue;
    return { s, u, yaw: dir > 0 ? 0 : Math.PI, oncoming };
  }
  return null;
}

export interface Hit {
  readonly car: CarState;
  /** Closing speed of a fresh hit, m/s. */
  readonly impact: number;
}

export interface Squad {
  readonly units: readonly Unit[];
  /** Replaces every unit (tests, dev tools and roadblocks). */
  place(units: readonly Unit[]): void;
  add(unit: Unit): void;
  /** One fixed physics step: every unit drives, then contact with the player. */
  step(car: CarState, dt: number, spec: CarSpec, around: readonly Vehicle[]): Hit | null;
  /** Once a frame: units join or leave to suit the pursuit. `ready`: which kinds can be drawn. */
  manage(
    pursuit: Pursuit, quarry: Player, hidden: Hidden, around: readonly Vehicle[], random: Random, dt: number,
    ready?: (kind: UnitKind) => boolean,
  ): void;
  /** A level has just risen: send help even while the player is out of sight. */
  alert(): void;
  /** The chase is over: everyone turns their lights off and drives on. */
  standDown(): void;
  clear(): void;
}

export function createSquad(events: EventBus): Squad {
  let units: readonly Unit[] = [];
  /** Far above traffic's ids (counted from 1) and the rival's (-1), so contacts and lane logic never mix them up. */
  let nextId = 1_000_000;
  let clock = 0;
  let wait = 0;
  let reinforce = 0;
  let share = 0;
  const contacts = createContactLog(HARD_HIT.police);
  /** When each unit was last PITted. */
  const pitted = new Map<number, number>();

  return {
    get units() { return units; },
    place(list) {
      units = list;
      nextId = list.reduce((n, u) => Math.max(n, u.id + 1), nextId);
    },
    add(unit) {
      units = [...units, { ...unit, id: nextId++ }];
    },
    step(car, dt, spec, around) {
      clock += dt;
      const quarry = playerOn(car, spec);
      const before = units;
      let moved = before.map((unit) => chaseStep(unit, quarry, around, dt, before));
      let pushed = car;
      let impact = 0;
      let touched = false;
      for (let i = 0; i < moved.length; i++) {
        const unit = moved[i]!;
        if (Math.abs(unit.s + pushed.z) > 9) continue;
        if (clock - (pitted.get(unit.id) ?? -Infinity) < PIT_CLEAR) continue;
        const spun = pit(spec, pushed, unit);
        if (spun) {
          touched = true;
          pushed = spun.car;
          moved = moved.map((u, j) => (j === i ? spun.unit : u));
          pitted.set(unit.id, clock);
          // The touch is the PIT, not also a crash.
          contacts.touch(unit.id, spun.closing, clock);
          events.emit({ type: 'pit', target: 'police', id: unit.id });
          impact = Math.max(impact, PIT_KNOCK);
          continue;
        }
        const contact = bump(spec, pushed, unit);
        if (!contact) continue;
        touched = true;
        const kick = unit.nudge > 0 && contact.closing > PIT_CLOSING ? PIT_KICK[unit.level] ?? 0 : 0;
        // A PIT that lands swings the player's tail round; the unit then backs off for its rest.
        const turn = Math.sign(contact.car.yawRate - pushed.yawRate);
        pushed = kick > 0 ? { ...contact.car, yawRate: clamp(contact.car.yawRate + turn * kick, -PIT_YAW_MAX, PIT_YAW_MAX) } : contact.car;
        const after = kick > 0 ? { ...contact.unit, nudge: Number.MIN_VALUE } : contact.unit;
        moved = moved.map((u, j) => (j === i ? after : u));
        if (contacts.touch(unit.id, contact.closing, clock)) {
          events.emit({ type: 'crash', target: 'police', speed: contact.closing, id: unit.id });
          impact = Math.max(impact, contact.closing);
        }
      }
      units = moved;
      return touched ? { car: pushed, impact } : null;
    },
    manage(pursuit, quarry, hidden, around, random, dt, ready = () => true) {
      reinforce = Math.max(0, reinforce - dt);
      wait = Math.max(0, wait - dt);
      // A roadblock is set up 800 m ahead or more (at the next good site), so its cars wait further out.
      const far = (u: Unit): boolean => Math.abs(u.s - quarry.s) > (u.role === 'parked' ? PARKED_DROP : DROP);
      units = units.filter((u) => !far(u) && !(u.role === 'leave' && Math.abs(u.s - quarry.s) > 220 && hidden(u.s, u.u))
        && !(u.role === 'parked' && (u.s - quarry.s) * Math.sign(quarry.vs || 1) < -320 && hidden(u.s, u.u)));
      // A rising level reaches units already out.
      units = units.map((u) => (u.role === 'chase' && u.level !== pursuit.level ? { ...u, level: pursuit.level } : u));
      // A car of an older tier makes way for the new one once nobody can see it go.
      if (pursuit.state === 'chased') {
        units = units.filter((u) => {
          if (u.role !== 'chase' || Math.abs(u.s - quarry.s) < SPAWN_MIN) return true;
          const tier = KIND_TIER[kindFor(u.slot, pursuit.level, ready)];
          const outdated = KIND_TIER[u.kind] < tier && !fleetFor(tier).kinds.includes(u.kind);
          return !(outdated && hidden(u.s, u.u));
        });
      }
      share -= dt;
      if (share <= 0) {
        share = SHARE_EVERY;
        units = assignPlaces(units, quarry);
      }
      const chasing = units.filter((u) => u.role === 'chase');
      const fleet = fleetFor(pursuit.level);
      const wanted = pursuit.state === 'busted' ? 0 : fleet.cars;
      const allowed = pursuit.state === 'chased' || reinforce > 0;
      if (chasing.length >= wanted || !allowed || wait > 0) return;
      const spot = spawnSpot(quarry, random, hidden, around, units);
      if (!spot) return;
      const taken = new Set(chasing.map((u) => u.slot));
      let slot = 0;
      while (taken.has(slot)) slot++;
      const speed = spot.oncoming ? 26 : Math.max(28, Math.abs(quarry.vs) * (1 + JOIN_EXTRA * pursuit.level));
      const kind = kindFor(slot, pursuit.level, ready);
      units = [...units, createUnit(nextId++, kind, spot.s, spot.u, spot.yaw, speed, slot, pursuit.level)];
      wait = fleet.spawnEvery;
    },
    alert() {
      reinforce = REINFORCE;
      wait = Math.min(wait, 0.5);
    },
    standDown() {
      units = units.map((u) => (u.role === 'chase' ? { ...u, role: 'leave' as const } : u));
    },
    clear() {
      units = [];
      contacts.clear();
      pitted.clear();
    },
  };
}

/** Metres from the player to the nearest unit that is after them, or null. */
export function nearestUnit(units: readonly Unit[], quarry: Player): number | null {
  let best: number | null = null;
  const x = lateralX(quarry.s, quarry.u);
  for (const unit of units) {
    if (unit.role === 'leave') continue;
    const d = Math.hypot(lateralX(unit.s, unit.u) - x, unit.s - quarry.s);
    if (best === null || d < best) best = d;
  }
  return best;
}
