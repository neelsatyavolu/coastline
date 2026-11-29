/**
 * What each wanted level sends: how many cars, which kinds, how soon help
 * comes, and what each kind can do. A car keeps the figures of its own kind
 * however the level changes.
 */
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
  readonly cars: number;
  /** Taken in turn by the places round the player. */
  readonly kinds: readonly UnitKind[];
  /** Seconds between new cars joining. */
  readonly spawnEvery: number;
}

const FLEETS: readonly Fleet[] = [
  { cars: 0, kinds: ['cruiser'], spawnEvery: 2.5 },
  { cars: 3, kinds: ['cruiser'], spawnEvery: 2.5 },
  { cars: 4, kinds: ['cruiser', 'suv'], spawnEvery: 2.2 },
  { cars: 4, kinds: ['emira'], spawnEvery: 1.8 },
  { cars: 5, kinds: ['765lt'], spawnEvery: 1.5 },
  { cars: 6, kinds: ['jesko'], spawnEvery: 1.2 },
];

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
