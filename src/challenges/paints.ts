/**
 * Points open paint colours, and nothing else: every car can be driven from the
 * start in its first colour. Points are a running total and are never spent.
 */
import type { CarEntry } from '../car/catalog/types';

/** Points needed for the paint at each place in a car's list. */
const THRESHOLDS = [0, 2_000, 5_000, 10_000, 18_000, 30_000] as const;
/** For any paint past the end of the list. */
const FURTHER = 15_000;
/** Cars have at most this many colours worth announcing. */
const ANNOUNCED = THRESHOLDS.length;

export const paintThreshold = (index: number): number =>
  THRESHOLDS[index] ?? THRESHOLDS[THRESHOLDS.length - 1]! + (index - THRESHOLDS.length + 1) * FURTHER;

export const paintUnlocked = (index: number, points: number): boolean => points >= paintThreshold(index);

export interface PaintStatus {
  readonly index: number;
  readonly name: string;
  /** sRGB hex, as `createCarModel` takes it. */
  readonly colour: number;
  readonly threshold: number;
  readonly unlocked: boolean;
}

/** A car's colours and which the player has. */
export const unlockedPaints = ({ look }: CarEntry, points: number): readonly PaintStatus[] =>
  look.paints.map(({ name, colour }, index) => ({
    index, name, colour, threshold: paintThreshold(index), unlocked: paintUnlocked(index, points),
  }));

/** The points at which the next colours open, or null when all are open. */
export function nextPaintUnlock(points: number): number | null {
  for (let i = 1; i < ANNOUNCED; i++) {
    if (!paintUnlocked(i, points)) return paintThreshold(i);
  }
  return null;
}
