/**
 * How hard the race is, its link, and the player's best race times. What a
 * level means for the other drivers is in src/circuit/levels.ts. Pure apart
 * from the saved best times.
 */

export const LEVELS = ['easy', 'medium', 'hard', 'insane'] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_NAMES: Readonly<Record<Level, string>> = {
  easy: 'Easy', medium: 'Medium', hard: 'Hard', insane: 'Insane',
};

export const isLevel = (value: unknown): value is Level => LEVELS.includes(value as Level);

/** `?race=<level>` puts this visit in race mode; null for the open road. */
export function levelFromQuery(search: string): Level | null {
  const params = new URLSearchParams(search);
  if (!params.has('race')) return null;
  const value = params.get('race');
  return isLevel(value) ? value : 'medium';
}

/** The link into race mode at `level`, keeping the sky. */
export function raceLink(page: string, level: Level): string {
  const url = new URL(page);
  const params = new URLSearchParams(url.search);
  params.delete('room');
  params.set('race', level);
  url.search = params.toString();
  url.hash = '';
  return url.href;
}

const BEST_KEY = 'coastline.raceBest';

export type BestTimes = Partial<Record<string, number>>;

/** The key a best time is kept under: one per level and car. */
export const bestKey = (level: Level, car: string): string => `${level}:${car}`;

export function loadBest(): BestTimes {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(BEST_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'number' && v > 0));
  } catch (error) {
    console.warn('The best race times could not be read.', error);
    return {};
  }
}

/** Saves `time` if it beats the best for that key; returns true if it did. */
export function saveBest(key: string, time: number): boolean {
  const best = loadBest();
  const old = best[key];
  if (old !== undefined && old <= time) return false;
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify({ ...best, [key]: time }));
  } catch (error) {
    console.warn('The best race time could not be saved.', error);
  }
  return true;
}

/** `m:ss.t` */
export function lapTime(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const m = Math.floor(tenths / 600);
  const s = Math.floor((tenths % 600) / 10);
  return `${m}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}
