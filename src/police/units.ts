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
import { barrierSea, openLanes, laneCentre } from '../world/lanes';
import { lateralX } from '../world/road';
import { bump, pit, pitsPlayer } from './contact';
import { chaseStep, createUnit, type Unit } from './driver';
import { assignPlaces } from './places';
import { RAM_MIN_SPEED, ramSpot, ramStep, spent } from './ram';
import type { Pursuit } from './pursuit';
import { KIND_TIER, fleetFor, kindFor, performanceOf, rammersFor, type Performance, type UnitKind } from './tiers';

export const SPAWN_MIN = 150;
/** A rammer done with its run is taken off the road this far from the player, once out of sight, metres. */
const RAM_GONE = 130;
/** Units this far away have lost the player for good and are taken off the road. */
const DROP = 900;
/** Roadblock cars are kept this far off, metres (the response gives up on a roadblock at 2,500 m). */
const PARKED_DROP = 2600;
/** Seconds between sharing out the places round the player again. */
const SHARE_EVERY = 0.5;
/** Seconds after a level rises in which units join even while the player is out of sight. */
const REINFORCE = 8;
/** A unit joining ahead of the player goes this share of its speed. */
const AHEAD_SHARE = 0.6;
/** A chasing unit this far behind the player and out of sight has lost it: it leaves, and a fresh car takes its place. */
const LOST_BEHIND = 400;
/** A unit joining from behind comes in this share faster than the player per level. */
const JOIN_EXTRA = 0.05;
/**
 * A landed police PIT spins the player: how far round it swings the car,
 * radians, and the share of its speed left, by wanted level .
 * The tyres alone would scrub almost nothing, so the spin takes the speed off.
 */
const PIT_SWING: readonly number[] = [0, 0.7, 0.9, 1.2, 1.5, 1.8];
const PIT_KEPT: readonly number[] = [1, 0.5, 0.4, 0.3, 0.2, 0.15];
/** Seconds the spin takes. */
const PIT_SPIN_TIME = 0.6;
/** Seconds after a police PIT's spin in which the units round the player are not knocked out by it. */
const PIT_STEADY = 1;
/** Slowest sideways closing that counts as a PIT landing, m/s. */
const PIT_CLOSING = 1;

/** A spin under way on the player's car. */
interface Spin {
  readonly left: number;
  /** rad/s, signed. */
  readonly rate: number;
  /** Speed scrub per second, as a rate for Math.exp. */
  readonly scrub: number;
}

/** One step of a spin: the car turns about its own middle and slows, still going the way it was. */
export function spinStep(car: CarState, spin: Spin, dt: number): CarState {
  const turn = spin.rate * dt;
  const keep = Math.exp(-spin.scrub * dt);
  // The velocity stays put in the world while the body turns under it.
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return {
    ...car,
    heading: car.heading + turn,
    vf: (car.vf * cos - car.vr * sin) * keep,
    vr: (car.vr * cos + car.vf * sin) * keep,
    yawRate: spin.rate,
  };
}

export type Random = () => number;
export type Hidden = (s: number, u: number) => boolean;

export interface Spot {
  readonly s: number;
  readonly u: number;
  readonly yaw: number;
  /** Ahead of the player, coming the other way. */
  readonly oncoming: boolean;
  /** Ahead of the player, going its way: a car further up the road joining in. */
  readonly ahead: boolean;
}

/** Above this speed, m/s, a car coming the other way could never turn round in time, so cars join ahead going the player's way instead. */
const FAST = 30;

/** A place on the road out of sight of the player, clear of traffic, or null. */
export function spawnSpot(
  quarry: Player, random: Random, hidden: Hidden, around: readonly Vehicle[], taken: ReadonlyArray<{ readonly s: number; readonly u: number }> = [],
): Spot | null {
  const way: 1 | -1 = quarry.vs < -1 ? -1 : 1;
  for (let attempt = 0; attempt < 14; attempt++) {
    const fromAhead = random() < (Math.abs(quarry.vs) > FAST ? 0.5 : 0.4);
    const oncoming = fromAhead && Math.abs(quarry.vs) <= FAST;
    const ahead = fromAhead && !oncoming;
    const distance = fromAhead ? 260 + random() * 220 : SPAWN_MIN + 20 + random() * (180 + attempt * 30);
    const s = quarry.s + way * (fromAhead ? distance : -distance);
    const dir: 1 | -1 = oncoming ? (-way as 1 | -1) : way;
    const lane = Math.floor(random() * openLanes(s)) as 0 | 1 | 2;
    const u = dir * laneCentre(lane);
    if (u < landLimit(s) + 1.3 || u > barrierSea(s) - 1.3) continue;
    if (Math.abs(s - quarry.s) < SPAWN_MIN || !hidden(s, u)) continue;
    const busy = around.some((car) => Math.abs(car.s - s) < 12 && Math.abs(car.u - u) < 2.8);
    if (busy || taken.some((t) => Math.abs(t.s - s) < 14 && Math.abs(t.u - u) < 3)) continue;
    return { s, u, yaw: dir > 0 ? 0 : Math.PI, oncoming, ahead };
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
  let ramWait = 0;
  let reinforce = 0;
  let share = 0;
  const contacts = createContactLog(HARD_HIT.police);
  /** When each unit was last PITted. */
  const pitted = new Map<number, number>();
  let spin: Spin | null = null;
  /** Until when the units shrug off knocks from a player they have just PITted. */
  let steadyUntil = -Infinity;
  /** The player's car, as the units drive it: none of them is quicker. */
  let can: Performance | null = null;

  /** While the player keeps going, a car sets off up the road to meet them head-on. */
  const sendRammer = (
    pursuit: Pursuit, quarry: Player, hidden: Hidden, around: readonly Vehicle[], random: Random,
    ready: (kind: UnitKind) => boolean,
  ): void => {
    if (pursuit.state !== 'chased' || ramWait > 0 || Math.abs(quarry.vs) < RAM_MIN_SPEED) return;
    const { count, every } = rammersFor(pursuit.level, pursuit.seconds);
    if (units.filter((u) => u.role === 'ram' && !spent(u, quarry)).length >= count) return;
    const spot = ramSpot(quarry, random, hidden, around, units);
    if (!spot) return;
    const kind = kindFor(Math.floor(random() * 6), pursuit.level, ready);
    units = [...units, createUnit(nextId++, kind, spot.s, spot.u, spot.yaw, 25, 0, pursuit.level, 'ram')];
    ramWait = every;
  };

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
      if (can === null || can.topSpeed !== spec.topSpeed) can = performanceOf(spec);
      const before = units;
      const own = can;
      let moved = before.map((unit) => (unit.role === 'ram' && unit.stun === 0
        ? ramStep(unit, quarry, around, dt, own, before) : chaseStep(unit, quarry, around, dt, before, [], own)));
      let pushed = car;
      let impact = 0;
      let touched = false;
      if (spin) {
        pushed = spinStep(pushed, spin, Math.min(dt, spin.left));
        touched = true;
        spin = spin.left > dt ? { ...spin, left: spin.left - dt } : null;
      }
      for (let i = 0; i < moved.length; i++) {
        const unit = moved[i]!;
        if (Math.abs(unit.s + pushed.z) > 9) continue;
        if (clock - (pitted.get(unit.id) ?? -Infinity) < PIT_CLEAR) continue;
        if (unit.role === 'ram') {
          // A head-on hit: the police meant it, so it is no crime of the player's and raises nothing.
          const rammed = bump(spec, pushed, unit);
          if (!rammed) continue;
          touched = true;
          pushed = rammed.car;
          moved = moved.map((u, j) => (j === i ? rammed.unit : u));
          if (contacts.touch(unit.id, rammed.closing, clock)) impact = Math.max(impact, rammed.closing);
          continue;
        }
        // The car in front of a closing box: with a car beside the player, a touch on its quarter is a shunt, not a PIT.
        const spun = unit.slot === 1 && besideHeld(moved, unit.id, quarry) ? null : pit(spec, pushed, unit);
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
        // Only a front corner steered into the rear quarter is a PIT; a knock from beside or ahead is a shunt.
        const pitting = unit.nudge > 0 && !spin && pitsPlayer(spec, pushed, unit);
        const contact = bump(spec, pushed, unit, spin !== null || clock < steadyUntil);
        if (!contact) continue;
        touched = true;
        const swing = pitting && contact.closing > PIT_CLOSING ? PIT_SWING[unit.level] ?? 0 : 0;
        // A PIT that lands spins the player round the way the knock turned it; the unit then backs off for its rest.
        if (swing > 0) {
          const turn = Math.sign(contact.car.yawRate - pushed.yawRate) || 1;
          spin = { left: PIT_SPIN_TIME, rate: (turn * swing) / PIT_SPIN_TIME, scrub: -Math.log(PIT_KEPT[unit.level] ?? 1) / PIT_SPIN_TIME };
          steadyUntil = clock + PIT_SPIN_TIME + PIT_STEADY;
        }
        pushed = contact.car;
        const after = swing > 0 ? { ...contact.unit, nudge: Number.MIN_VALUE } : contact.unit;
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
      ramWait = Math.max(0, ramWait - dt);
      // A roadblock is set up 800 m ahead or more (at the next good site), so its cars wait further out.
      const far = (u: Unit): boolean => Math.abs(u.s - quarry.s) > (u.role === 'parked' ? PARKED_DROP : DROP);
      const lost = (u: Unit): boolean => u.role === 'chase' && (u.s - quarry.s) * Math.sign(quarry.vs || 1) < -LOST_BEHIND && hidden(u.s, u.u);
      units = units.filter((u) => !far(u) && !lost(u) && !(u.role === 'leave' && Math.abs(u.s - quarry.s) > 220 && hidden(u.s, u.u))
        && !(u.role === 'parked' && (u.s - quarry.s) * Math.sign(quarry.vs || 1) < -320 && hidden(u.s, u.u))
        && !(u.role === 'ram' && spent(u, quarry) && Math.abs(u.s - quarry.s) > RAM_GONE && hidden(u.s, u.u)));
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
      sendRammer(pursuit, quarry, hidden, around, random, ready);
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
      // From ahead it goes slower than the player so they come up on it; from behind it comes in fast.
      const speed = spot.oncoming ? 26 : spot.ahead ? Math.abs(quarry.vs) * AHEAD_SHARE
        : Math.min(can?.topSpeed ?? Infinity, Math.max(28, Math.abs(quarry.vs) * (1 + JOIN_EXTRA * pursuit.level)));
      const kind = kindFor(slot, pursuit.level, ready);
      units = [...units, createUnit(nextId++, kind, spot.s, spot.u, spot.yaw, speed, slot, pursuit.level)];
      wait = fleet.spawnEvery;
    },
    alert() {
      reinforce = REINFORCE;
      wait = Math.min(wait, 0.5);
    },
    standDown() {
      units = units.map((u) => (u.role === 'chase' || u.role === 'ram' ? { ...u, role: 'leave' as const } : u));
    },
    clear() {
      units = [];
      ramWait = 0;
      spin = null;
      steadyUntil = -Infinity;
      contacts.clear();
      pitted.clear();
    },
  };
}

/** Places beside the player, metres to either side of it, and how near one a car must be to hold it. */
const BESIDE = 2.75;
const HELD = { along: 3, across: 1.2 };

/** Some chasing car other than `id` holds a place beside the player. */
function besideHeld(units: readonly Unit[], id: number, quarry: Player): boolean {
  return units.some((o) => o.id !== id && o.role === 'chase' && o.stun === 0 && Math.abs(o.s - quarry.s) < HELD.along
    && Math.abs(Math.abs(o.u - quarry.u) - BESIDE) < HELD.across);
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
