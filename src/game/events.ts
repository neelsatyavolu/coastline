/**
 * What happened in the game, as events that police, points and sound read. Each
 * real occurrence is emitted once, and reaches exactly one frame's `happened`:
 * events emitted while a frame is being updated arrive in the next one, and
 * none are handed out while paused.
 *
 * - crash: one per contact with a vehicle (by id) or with the barriers, at the
 *   first step closing faster than CRASH_SPEED m/s; the contact lasts until the
 *   two have been apart for CONTACT_GAP seconds. A contact first reported below
 *   its HARD_HIT speed is reported once more if it reaches it. `speed` is that
 *   step's closing speed.
 * - nearMiss: see `traffic/sim/encounters.ts`.
 * - pit: the player spun a car out with its rear quarter (see `car/pit.ts`).
 * - drift: see `drift.ts`. Sent when the drift ends; `angle` is in radians.
 * - bendAhead: see `bendWatch.ts`. `distance` is metres to the first turn.
 * - speedTrap, race: see `challenges/speedTrap.ts` and `challenges/race.ts`.
 *   Never sent for the self-driving car, bar a race it cancels.
 */
export type GameEvent =
  | { type: 'crash'; target: 'traffic' | 'police' | 'barrier' | 'person'; speed: number; id?: number }
  | { type: 'pit'; target: 'traffic' | 'police'; id: number }
  | { type: 'nearMiss'; speed: number; gap: number }
  | { type: 'drift'; seconds: number; angle: number }
  | { type: 'bendAhead'; grade: 'tight' | 'severe'; direction: -1 | 1; distance: number }
  /** The player went through a fence, hedge, mailbox or the like in town. */
  | { type: 'property' }
  | { type: 'wanted'; level: number }
  | { type: 'busted' }
  | { type: 'escaped'; seconds: number; level: number }
  | { type: 'speedTrap'; speed: number }
  | { type: 'race'; outcome: 'won' | 'lost' | 'cancelled' }
  /** The self-driving car has begun to pass something, on this side of it (1 towards the sea). */
  | { type: 'overtake'; side: -1 | 1 };

export interface EventBus {
  emit(e: GameEvent): void;
  /** Everything emitted since the last call, in order. */
  drain(): readonly GameEvent[];
}

export function createEventBus(): EventBus {
  let pending: GameEvent[] = [];
  return {
    emit(e) {
      pending.push(e);
    },
    drain() {
      const out = pending;
      pending = [];
      return out;
    },
  };
}

/** Closing speed above which contact is a crash rather than a lean, m/s. */
export const CRASH_SPEED = 1.2;
/** Seconds apart after which touching the same thing again is a new contact. */
export const CONTACT_GAP = 1;
/** Closing speeds at which the police act on a crash, m/s. */
export const HARD_HIT = { traffic: 6, police: 8 } as const;

export interface Contacts {
  /**
   * Notes that `key` is being touched at `time` seconds, closing at `closing`
   * m/s. True when the contact first counts as a crash, and once more if it
   * began gently and now reaches the hard speed.
   */
  touch(key: number | string, closing: number, time: number): boolean;
  clear(): void;
}

export function createContactLog(hard: number = HARD_HIT.traffic): Contacts {
  /** `told` is the hardest yet reported: 0 nothing, 1 a crash, 2 a hard one. */
  const log = new Map<number | string, { last: number; told: number }>();
  return {
    touch(key, closing, time) {
      const known = log.get(key);
      const told = known !== undefined && time - known.last < CONTACT_GAP ? known.told : 0;
      const now = closing >= hard ? 2 : closing > CRASH_SPEED ? 1 : 0;
      log.set(key, { last: time, told: Math.max(told, now) });
      return now > told;
    },
    clear: () => log.clear(),
  };
}
