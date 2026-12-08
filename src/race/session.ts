/**
 * The level chosen for this visit. The menus change it; the race reads it when
 * the cars line up, so a change takes effect at the next start.
 */
import { type Level } from './level';

let level: Level = 'medium';
const listeners = new Set<(level: Level) => void>();

export const currentLevel = (): Level => level;

export function chooseLevel(next: Level): void {
  if (next === level) return;
  level = next;
  for (const listener of listeners) listener(next);
}

/** Calls `listener` with every new level; returns a function that stops it. */
export function onLevel(listener: (level: Level) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
