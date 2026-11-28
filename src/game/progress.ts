/** What the player has earned and chosen, saved in the browser. */
import { carById } from '../car/catalog';
import type { CarId } from '../car/catalog/types';

export interface Progress {
  readonly points: number;
  readonly best: Readonly<Record<string, number>>;
  readonly achievements: readonly string[];
  readonly car: CarId;
  readonly paint: number;
}

export const DEFAULT_PROGRESS: Progress = { points: 0, best: {}, achievements: [], car: 'gt3', paint: 0 };

const KEY = 'coastline.progress';

const record = (value: unknown): Record<string, unknown> =>
  (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}) as Record<string, unknown>;

const count = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Accepts anything (stored data is untrusted) and returns valid progress, field by field. */
export function parseProgress(raw: unknown): Progress {
  const data = record(raw);
  const achievements: readonly unknown[] = Array.isArray(data.achievements) ? data.achievements : [];
  return {
    points: count(data.points) ? data.points : DEFAULT_PROGRESS.points,
    best: Object.fromEntries(
      Object.entries(record(data.best)).filter((entry): entry is [string, number] => Number.isFinite(entry[1])),
    ),
    achievements: [...new Set(achievements.filter((a): a is string => typeof a === 'string' && a !== ''))],
    // A car that is not in the catalogue becomes the default one.
    car: carById(String(data.car)).spec.id,
    paint: count(data.paint) && Number.isInteger(data.paint) ? data.paint : DEFAULT_PROGRESS.paint,
  };
}

export function loadProgress(): Progress {
  try {
    return parseProgress(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch (error) {
    console.warn('Saved progress was unreadable; starting afresh.', error);
    return DEFAULT_PROGRESS;
  }
}

export function saveProgress(progress: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(progress));
  } catch (error) {
    console.warn("Progress couldn't be saved in this browser.", error);
  }
}
