/**
 * The race itself: the lights, the clock, who crosses the line when, and the
 * running order. Pure; the caller keeps the `Race`.
 */
import { FINISH } from './course';

export const COUNTDOWN = 3;

export type Phase = 'countdown' | 'racing' | 'finished';

export interface Finisher {
  readonly id: number;
  readonly time: number;
}

export interface Race {
  readonly phase: Phase;
  /** Seconds left before the green light. */
  readonly count: number;
  /** Seconds since the green light; it keeps running after the player finishes. */
  readonly time: number;
  /** In the order they crossed the line. */
  readonly finishers: readonly Finisher[];
}

export interface Runner {
  readonly id: number;
  readonly s: number;
}

/** The player's id in the standings. */
export const PLAYER = 0;

export const startRace = (): Race => ({ phase: 'countdown', count: COUNTDOWN, time: 0, finishers: [] });

/** Who crossed the line between `before` and `after` this step, with the moment each did. */
function crossings(before: readonly Runner[], after: readonly Runner[], time: number, dt: number): Finisher[] {
  const out: Finisher[] = [];
  for (const now of after) {
    const then = before.find((r) => r.id === now.id);
    if (!then || then.s >= FINISH || now.s < FINISH) continue;
    const t = now.s > then.s ? (FINISH - then.s) / (now.s - then.s) : 1;
    out.push({ id: now.id, time: time - dt + t * dt });
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Moves the race on by `dt`, given where everyone was before the step and is after it. */
export function stepRace(race: Race, dt: number, before: readonly Runner[], after: readonly Runner[]): Race {
  if (!(dt > 0)) return race;
  if (race.phase === 'countdown') {
    const count = race.count - dt;
    return count > 1e-6 ? { ...race, count } : { ...race, phase: 'racing', count: 0, time: 0 };
  }
  const time = race.time + dt;
  // The others keep racing to the line after the player is home, and are timed too.
  const crossed = crossings(before, after, time, dt).filter((f) => !race.finishers.some((g) => g.id === f.id));
  const finishers = [...race.finishers, ...crossed];
  const home = finishers.some((f) => f.id === PLAYER);
  return { ...race, time, finishers, phase: home ? 'finished' : 'racing' };
}

/** Everyone in order: those home by finishing time, then the rest by how far they have got. */
export function order(race: Race, runners: readonly Runner[]): number[] {
  const home = race.finishers.map((f) => f.id);
  const rest = runners.filter((r) => !home.includes(r.id)).sort((a, b) => b.s - a.s).map((r) => r.id);
  return [...home, ...rest];
}

/** 1st, 2nd, 3rd, 4th... */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}
