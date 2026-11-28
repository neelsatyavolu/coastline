/**
 * What happened in the game, as events that police, points and sound read. Each
 * real occurrence is emitted once, and reaches exactly one frame's `happened`:
 * events emitted while a frame is being updated arrive in the next one, and
 * none are handed out while paused.
 *
 * - crash: one per contact with a vehicle (by id) or with the barriers, at the
 *   first step closing faster than CRASH_SPEED m/s; the contact lasts until the
 *   two have been apart for CONTACT_GAP seconds. `speed` is the closing speed.
 * - nearMiss: see `traffic/sim/encounters.ts`.
 * - drift: see `drift.ts`. Sent when the drift ends; `angle` is in radians.
 * - bendAhead: see `bendWatch.ts`. `distance` is metres to the first turn.
 */
export type GameEvent =
  | { type: 'crash'; target: 'traffic' | 'police' | 'barrier' | 'person'; speed: number; id?: number }
  | { type: 'nearMiss'; speed: number; gap: number }
  | { type: 'drift'; seconds: number; angle: number }
  | { type: 'bendAhead'; grade: 'tight' | 'severe'; direction: -1 | 1; distance: number }
  | { type: 'wanted'; level: number }
  | { type: 'busted' }
  | { type: 'escaped'; seconds: number; level: number };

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

export interface Contacts {
  /**
   * Notes that `key` is being touched at `time` seconds, closing at `closing`
   * m/s. True once per contact: when it first counts as a crash.
   */
  touch(key: number | string, closing: number, time: number): boolean;
  clear(): void;
}

export function createContactLog(): Contacts {
  const log = new Map<number | string, { last: number; reported: boolean }>();
  return {
    touch(key, closing, time) {
      const known = log.get(key);
      const ongoing = known !== undefined && time - known.last < CONTACT_GAP;
      const fresh = !(ongoing && known.reported) && closing > CRASH_SPEED;
      log.set(key, { last: time, reported: fresh || (ongoing && known.reported) });
      return fresh;
    },
    clear: () => log.clear(),
  };
}
