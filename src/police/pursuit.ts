/**
 * The wanted rules: strikes, levels, escaping and being busted. Pure, so the
 * caller keeps the `Pursuit` and decides what is heard: pass no crashes while
 * the car drives itself.
 *
 * - A strike is a traffic crash at HARD_HIT.traffic or more, or a person forced
 *   to jump (a `person` crash at any speed). Three within STRIKE_WINDOW seconds
 *   start level 1; during a chase each two more add a level, however far apart.
 * - A police crash at HARD_HIT.police or more adds a level on its own. A PIT of
 *   anyone is one strike.
 * - Escape: no police within SIGHT_RANGE for `escapeTime(level)` seconds.
 *   Strikes do not restart that countdown.
 * - Every RISE_EVERY seconds of being chased also adds a level.
 * - Busted: boxed in (see box.ts) and under PINNED_SPEED for PINNED_TIME
 *   seconds; with three of the four ways out shut, it takes twice as long. Time
 *   out of the box drains twice as fast as it filled. A busted
 *   pursuit stays as it is until replaced with NO_PURSUIT.
 *
 * Moving or resetting the car changes nothing here.
 */
import { HARD_HIT, type GameEvent } from '../game/events';
import { fleetFor } from './tiers';

export interface Pursuit {
  readonly level: 0 | 1 | 2 | 3 | 4 | 5;
  /** Seconds since each strike still counting towards the next level. */
  readonly strikes: readonly number[];
  /** Seconds the police have been out of range. */
  readonly unseen: number;
  /** Seconds the player has been held. */
  readonly pinned: number;
  /** Seconds chased since the level last rose. */
  readonly since: number;
  /** Length of the chase so far. */
  readonly seconds: number;
  readonly state: 'free' | 'chased' | 'cooling' | 'busted';
}

export interface Sighting {
  /** Metres to the nearest police, or null if there are none about. */
  readonly nearest: number | null;
  /** The player's speed, m/s, never negative. */
  readonly speed: number;
  /** Every way out is shut. */
  readonly boxed: boolean;
  /** All but one way out is shut. */
  readonly hemmed?: boolean;
}

export interface PursuitStep {
  readonly pursuit: Pursuit;
  /** `wanted`, `escaped` and `busted`, as they happen. */
  readonly events: readonly GameEvent[];
}

export interface Response {
  readonly cars: number;
  readonly roadblocks: boolean;
  readonly spikes: boolean;
  readonly helicopter: boolean;
}

export const NO_PURSUIT: Pursuit = { level: 0, strikes: [], unseen: 0, pinned: 0, since: 0, seconds: 0, state: 'free' };

export const STRIKE_WINDOW = 60;
export const SIGHT_RANGE = 350;
export const PINNED_SPEED = 4;
export const PINNED_TIME = 3;
/** How many times faster than it filled the hold on the player drains. */
export const BREAK_FREE = 2;
/** Held with three ways out shut, the hold fills at this share of the rate. */
export const HEMMED_RATE = 0.5;
export const RISE_EVERY = 60;
/** The most one step can advance, so a stall or a hidden tab decides nothing. */
export const MAX_STEP = 0.1;
const TOP_LEVEL = 5;
const STRIKES_TO_START = 3;
const STRIKES_TO_RISE = 2;
/** Allows for rounding when many small steps add up to a limit. */
const SLACK = 1e-6;

/** Seconds out of range that end a chase at this level. */
export const escapeTime = (level: Pursuit['level']): number => 12 + 4 * level;

/** What is out against the player at this level. */
export const responseFor = (level: Pursuit['level']): Response => ({
  cars: fleetFor(level).cars,
  roadblocks: level >= 3,
  spikes: level >= 4,
  helicopter: level >= 5,
});

const age = (p: Pursuit, dt: number): Pursuit => {
  const strikes = p.strikes.map((seconds) => seconds + dt);
  // Only the strikes that would start a chase expire.
  return { ...p, strikes: p.level > 0 ? strikes : strikes.filter((s) => s <= STRIKE_WINDOW + SLACK) };
};

/** One level up; a new chase starts with a clean count. */
const raise = (p: Pursuit, strikes: readonly number[]): Pursuit =>
  p.level === 0
    ? { ...NO_PURSUIT, level: 1, state: 'chased' }
    : { ...p, level: Math.min(TOP_LEVEL, p.level + 1) as Pursuit['level'], strikes, since: 0 };

const struck = (p: Pursuit): Pursuit => {
  const strikes = [...p.strikes, 0];
  const needed = p.level === 0 ? STRIKES_TO_START : STRIKES_TO_RISE;
  return strikes.length < needed ? { ...p, strikes } : raise(p, []);
};

const hear = (p: Pursuit, event: GameEvent): Pursuit => {
  if (event.type === 'pit') return struck(p);
  if (event.type !== 'crash') return p;
  if (event.target === 'police') return event.speed >= HARD_HIT.police ? raise(p, p.strikes) : p;
  const strike = event.target === 'person' || (event.target === 'traffic' && event.speed >= HARD_HIT.traffic);
  return strike ? struck(p) : p;
};

/** Runs the escape and busted clocks of a chase under way. */
const chase = (p: Pursuit, { nearest, speed, boxed, hemmed = false }: Sighting, dt: number): PursuitStep => {
  const far = nearest === null || nearest > SIGHT_RANGE;
  const still = speed < PINNED_SPEED;
  const held = still && (boxed || hemmed);
  const rate = boxed ? 1 : HEMMED_RATE;
  const next: Pursuit = {
    ...p,
    unseen: far ? p.unseen + dt : 0,
    pinned: held ? p.pinned + dt * rate : Math.max(0, p.pinned - dt * BREAK_FREE),
    since: far ? p.since : p.since + dt,
    seconds: p.seconds + dt,
    state: far ? 'cooling' : 'chased',
  };
  if (next.pinned >= PINNED_TIME - SLACK) {
    return { pursuit: { ...next, state: 'busted' }, events: [{ type: 'busted' }] };
  }
  if (next.unseen >= escapeTime(next.level) - SLACK) {
    return { pursuit: NO_PURSUIT, events: [{ type: 'escaped', seconds: next.seconds, level: next.level }] };
  }
  return { pursuit: next, events: [] };
};

/** One frame of play: what happened in it, and where the police are. */
export function stepPursuit(p: Pursuit, happened: readonly GameEvent[], seen: Sighting, dt: number): PursuitStep {
  // Not `dt <= 0`: this also refuses NaN.
  if (!(dt > 0) || p.state === 'busted') return { pursuit: p, events: [] };
  const step = Math.min(dt, MAX_STEP);
  const heard = happened.reduce(hear, age(p, step));
  if (heard.level === 0) return { pursuit: heard, events: [] };
  const due = heard.level < TOP_LEVEL && heard.since >= RISE_EVERY - SLACK;
  const risen = due ? raise(heard, heard.strikes) : heard;
  const wanted: GameEvent[] = risen.level > p.level ? [{ type: 'wanted', level: risen.level }] : [];
  const { pursuit, events } = chase(risen, seen, step);
  return { pursuit, events: [...wanted, ...events] };
}
