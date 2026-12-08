/**
 * What each wanted level sends: how many cars, which kinds, how soon help
 * comes, and what each kind can do. In a chase every unit drives with the
 * player's own car's figures (performanceOf); a kind's own figures are only
 * the fallback where no player car is given.
 */
import type { CarSpec } from '../car/catalog/types';
import { ZERO_TO_100 } from '../garage/stats';

export type UnitKind = 'cruiser' | 'suv' | 'emira' | '765lt' | 'jesko';
export type Level = 0 | 1 | 2 | 3 | 4 | 5;

export interface Performance {
  /** m/s. */
  readonly topSpeed: number;
  /** m/s². */
  readonly accel: number;
  readonly brake: number;
  /** Sideways m/s² the driver turns with; also how fast it takes a bend. */
  readonly grip: number;
}

const G = 9.81;

/**
 * What the player's own car can do, as a unit drives it: its top speed, its
 * mean pull from rest to 100 km/h, its braking as far as the tyres hold, and
 * its tyres' grip. Units chase with this, never with more.
 */
export function performanceOf(spec: CarSpec): Performance {
  const grip = spec.grip * G;
  return {
    topSpeed: spec.topSpeed,
    accel: 100 / 3.6 / ZERO_TO_100[spec.id],
    brake: Math.min(spec.brakeForce / spec.mass, grip),
    grip,
  };
}

export const UNIT_PERFORMANCE: Readonly<Record<UnitKind, Performance>> = {
  cruiser: { topSpeed: 200 / 3.6, accel: 6, brake: 9, grip: 9 },
  suv: { topSpeed: 240 / 3.6, accel: 6.6, brake: 9.5, grip: 9.5 },
  emira: { topSpeed: 290 / 3.6, accel: 8.5, brake: 11, grip: 11.5 },
  '765lt': { topSpeed: 330 / 3.6, accel: 10.5, brake: 12, grip: 13 },
  jesko: { topSpeed: 450 / 3.6, accel: 13, brake: 13.5, grip: 14.5 },
};

/** The level a kind first appears at. */
export const KIND_TIER: Readonly<Record<UnitKind, Level>> = { cruiser: 1, suv: 2, emira: 3, '765lt': 4, jesko: 5 };

export interface Fleet {
  /** Cars that chase and box the player in. */
  readonly cars: number;
  /** Taken in turn by the places round the player. */
  readonly kinds: readonly UnitKind[];
  /** Seconds between new cars joining. */
  readonly spawnEvery: number;
  /** Cars sent up the road to meet the player head-on, at most this many out at once (ram.ts). */
  readonly rammers: number;
  /** Seconds between rammers setting off. */
  readonly ramEvery: number;
}

/**
 * The force grows about 1.6 times with each level: 4, 6, 8, 16 and 26 cars,
 * and at level 5 it keeps growing (see `rammersFor`).
 */
const FLEETS: readonly Fleet[] = [
  { cars: 0, kinds: ['cruiser'], spawnEvery: 2.5, rammers: 0, ramEvery: Infinity },
  { cars: 4, kinds: ['cruiser'], spawnEvery: 2.5, rammers: 0, ramEvery: Infinity },
  { cars: 5, kinds: ['cruiser', 'suv'], spawnEvery: 2, rammers: 1, ramEvery: 8 },
  { cars: 6, kinds: ['emira'], spawnEvery: 1.5, rammers: 2, ramEvery: 7 },
  { cars: 8, kinds: ['765lt'], spawnEvery: 1.1, rammers: 8, ramEvery: 2.5 },
  { cars: 10, kinds: ['jesko'], spawnEvery: 0.8, rammers: 16, ramEvery: 1.5 },
];

/**
 * At level 5, once the chase has run OVERTIME seconds (level 5 comes by four
 * minutes at the latest), the rammers grow this many times over for every
 * further minute the player stays free, up to MOST_RAMMERS, and set off no
 * closer together than RAM_EVERY_MIN seconds.
 */
const OVERTIME = 240;
const OVERTIME_GROWTH = 1.5;
const MOST_RAMMERS = 24;
const RAM_EVERY_MIN = 0.6;

/** Rammers out at once and seconds between them, `seconds` into the chase. */
export function rammersFor(level: Level, seconds: number): { readonly count: number; readonly every: number } {
  const fleet = FLEETS[level]!;
  const growth = level === 5 ? OVERTIME_GROWTH ** (Math.max(0, seconds - OVERTIME) / 60) : 1;
  return {
    count: Math.min(MOST_RAMMERS, Math.round(fleet.rammers * growth)),
    every: Math.max(RAM_EVERY_MIN, fleet.ramEvery / growth),
  };
}

export const fleetFor = (level: Level): Fleet => FLEETS[level]!;

/** The kind to send to `slot` at `level`, stepping down while a model is not ready. */
export function kindFor(slot: number, level: Level, ready: (kind: UnitKind) => boolean): UnitKind {
  for (let tier = level; tier >= 1; tier--) {
    const { kinds } = fleetFor(tier as Level);
    const kind = kinds[slot % kinds.length]!;
    if (ready(kind)) return kind;
  }
  return 'cruiser';
}
