/** What a run of shifts adds up to: ranks earned by points, and suspects who get harder to stop with each. Pure. */
import type { Offender } from './calls';

const RANKS = [
  { name: 'Cadet', from: 0 },
  { name: 'Officer', from: 4000 },
  { name: 'Corporal', from: 12_000 },
  { name: 'Sergeant', from: 25_000 },
  { name: 'Lieutenant', from: 45_000 },
  { name: 'Captain', from: 75_000 },
] as const;

/** What each rank adds to a suspect's speed and to how much of a blow it shrugs off. */
const FASTER = 0.025;
const TOUGHER = 0.09;

export interface Rank {
  readonly name: string;
  /** From 0. */
  readonly level: number;
  /** The rank above and the points still to go; none for the top one. */
  readonly next: { readonly name: string; readonly points: number } | null;
}

export function rankAt(total: number): Rank {
  const level = Math.max(0, RANKS.filter(({ from }) => total >= from).length - 1);
  const above = RANKS[level + 1];
  return { name: RANKS[level]!.name, level, next: above ? { name: above.name, points: above.from - total } : null };
}

/** The same suspect as a driver of `level` meets them. */
export const seasoned = (offender: Offender, level: number): Offender => ({
  ...offender,
  cruise: offender.cruise * (1 + FASTER * level),
  tough: (offender.tough ?? 1) * (1 + TOUGHER * level),
});
