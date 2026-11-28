/**
 * The saved progress while playing. This owns the points, figures and
 * achievements; the car and paint belong to whoever chooses them, so they are
 * read back from storage at each save and never overwritten.
 */
import { loadProgress, saveProgress, type Progress } from '../game/progress';

export interface ProgressStore {
  readonly current: Progress;
  /** Replaces the progress; returning the same object changes nothing. */
  change(next: (progress: Progress) => Progress): void;
  /** Saves anything changed since the last save. */
  flush(): void;
}

export function createProgressStore(
  load: () => Progress = loadProgress, save: (progress: Progress) => void = saveProgress,
): ProgressStore {
  let current = load();
  let unsaved = false;
  return {
    get current() { return current; },
    change(next) {
      const changed = next(current);
      unsaved ||= changed !== current;
      current = changed;
    },
    flush() {
      if (!unsaved) return;
      unsaved = false;
      const { car, paint } = load();
      current = { ...current, car, paint };
      save(current);
    },
  };
}
