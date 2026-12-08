/**
 * How hard the race is. A level sets how the other drivers are tuned against
 * the player's own car: power and top speed as a share of it, and how hard they
 * corner, brake and react at the lights. Pure apart from the saved best times.
 */
import type { CarSpec } from '../car/catalog/types';

export const LEVELS = ['easy', 'medium', 'hard', 'insane'] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_NAMES: Readonly<Record<Level, string>> = {
  easy: 'Easy', medium: 'Medium', hard: 'Hard', insane: 'Insane',
};

interface LevelTune {
  /** Share of the player's power-to-weight and top speed. */
  readonly pace: number;
  /** Sideways grip through corners, m/s², before the player's tyres scale it. */
  readonly grip: number;
  /** Braking, m/s². */
  readonly brake: number;
  /** Seconds from the green light to moving off. */
  readonly reaction: number;
  /** Most they ease off when far ahead of the player, as a share of pace. */
  readonly easeAhead: number;
  /** Most they push on when far behind the player, as a share of pace. */
  readonly pushBehind: number;
}

const TUNES: Readonly<Record<Level, LevelTune>> = {
  easy: { pace: 0.74, grip: 7.8, brake: 7, reaction: 0.7, easeAhead: 0.18, pushBehind: 0 },
  medium: { pace: 0.87, grip: 9.8, brake: 8.5, reaction: 0.4, easeAhead: 0.1, pushBehind: 0.04 },
  hard: { pace: 0.97, grip: 11.8, brake: 10, reaction: 0.22, easeAhead: 0, pushBehind: 0.06 },
  insane: { pace: 1.06, grip: 13.6, brake: 11.5, reaction: 0.1, easeAhead: 0, pushBehind: 0.1 },
};

/** What one other driver can do, in SI units. */
export interface Tune {
  /** Power-to-weight, W/kg (m²/s³). */
  readonly power: number;
  /** Most it can accelerate before power runs out, m/s². */
  readonly launch: number;
  readonly top: number;
  readonly grip: number;
  readonly brake: number;
  readonly reaction: number;
  readonly easeAhead: number;
  readonly pushBehind: number;
}

/** Peak power at the wheels per kilogram of the car, W/kg. */
export function powerToWeight(spec: CarSpec): number {
  const peak = Math.max(...spec.torque.map(([rpm, nm]) => (nm * rpm * Math.PI) / 30));
  return (peak * spec.efficiency) / spec.mass;
}

/**
 * The tune for driver `skill` (about 1, a little more or less for each driver)
 * at `level`, racing the player in a car with figures `spec`.
 */
export function tuneFor(level: Level, spec: CarSpec, skill = 1): Tune {
  const t = TUNES[level];
  const pace = t.pace * skill;
  const tyres = Math.min(1.2, Math.max(0.85, spec.grip / 1.5));
  return {
    power: powerToWeight(spec) * pace,
    launch: Math.min(11, 6 + 3 * t.pace) * Math.min(1.1, skill),
    top: spec.topSpeed * Math.min(1.08, pace),
    grip: t.grip * tyres * skill,
    brake: t.brake,
    reaction: t.reaction,
    easeAhead: t.easeAhead,
    pushBehind: t.pushBehind,
  };
}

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
