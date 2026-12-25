/** One shift in progress: which call is on, what has been done on it and what it has earned. */
import { roster, type Offender } from './calls';
import { seasoned } from './career';
import { NO_TALLY, settle, type Outcome, type Result, type Tally } from './shift';

/** Seconds from the end of one call to the next coming in. */
export const BREATHER = 6;

export interface ShiftRun {
  readonly calls: readonly Offender[];
  readonly call: Offender;
  /** The number of the call, from 1. */
  readonly number: number;
  readonly results: readonly Result[];
  readonly points: number;
  /** What every arrest of the shift would pay. */
  readonly worth: number;
  readonly over: boolean;
  /** The call has ended, and how. */
  readonly closed: Result | null;
  add(what: 'nearMisses' | 'crashes' | 'property' | 'scares' | 'cruisers'): void;
  close(outcome: Outcome, end: Pick<Tally, 'seconds' | 'pits' | 'surrendered' | 'gear'>): Result;
  /** Counts down after a call; true once, when the next one is due. */
  due(dt: number, ready: boolean): boolean;
}

/** `level` is the player's rank, which makes the suspects harder. */
export function createShiftRun(seed: number, level = 0): ShiftRun {
  const calls = roster(seed).map((call) => seasoned(call, level));
  let index = 0;
  let results: readonly Result[] = [];
  let tally = NO_TALLY;
  let closed: Result | null = null;
  let rest = 0;
  return {
    calls,
    get call() { return calls[index]!; },
    get number() { return index + 1; },
    get results() { return results; },
    get points() { return results.reduce((sum, r) => sum + r.points, 0); },
    worth: calls.reduce((sum, c) => sum + c.worth, 0),
    get over() { return results.length === calls.length; },
    get closed() { return closed; },
    add(what) {
      if (!closed) tally = { ...tally, [what]: tally[what] + 1 };
    },
    close(outcome, end) {
      closed = settle(calls[index]!.name, calls[index]!.worth, outcome, { ...tally, ...end, streak: results.length - 1 - results.map((r) => r.outcome).lastIndexOf('escaped') });
      results = [...results, closed];
      rest = BREATHER;
      return closed;
    },
    due(dt, ready) {
      if (!closed || results.length === calls.length) return false;
      rest -= dt;
      if (rest > 0 || !ready) return false;
      index++;
      tally = NO_TALLY;
      closed = null;
      return true;
    },
  };
}
