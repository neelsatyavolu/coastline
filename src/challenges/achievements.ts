/**
 * The figures kept about the player's driving, and the achievements drawn from
 * them. The figures live in `Progress.best` as flat number keys.
 */
import type { CarId } from '../car/catalog/types';
import type { GameEvent } from '../game/events';
import type { Progress } from '../game/progress';
import { distanceIn, speedIn } from '../ui/hud';

export type Stats = Readonly<Record<string, number>>;

/** A near miss closer than this is a hair's breadth, m. */
const THREAD_GAP = 0.4;
/** Metres a car must be driven before it counts as tried. */
const TRIED = 100;
/** Slower than this the car is not being driven anywhere, m/s. */
const MOVING = 0.5;

export interface Drive {
  readonly speed: number;
  readonly dt: number;
  readonly carId: CarId;
  /** The near-miss run after this frame's events. */
  readonly combo: number;
}

/** The figures after one frame of the player's own driving. */
export function tally(stats: Stats, happened: readonly GameEvent[], { speed, dt, carId, combo }: Drive): Stats {
  const next: Record<string, number> = { ...stats };
  const add = (key: string, amount: number): void => { next[key] = (next[key] ?? 0) + amount; };
  const high = (key: string, value: number): void => { if (value > (next[key] ?? 0)) next[key] = value; };

  for (const event of happened) {
    if (event.type === 'crash' || event.type === 'pit') next['clean.run'] = 0;
    else if (event.type === 'nearMiss') {
      add('near.count', 1);
      if (event.gap < THREAD_GAP) add('near.thread', 1);
      high('near.speed', event.speed);
      high('near.combo', combo);
    } else if (event.type === 'drift') {
      add('drift.count', 1);
      add('drift.total', event.seconds);
      high('drift.longest', event.seconds);
      high('drift.angle', event.angle);
    } else if (event.type === 'escaped') {
      add('escape.count', 1);
      high('escape.level', event.level);
    } else if (event.type === 'speedTrap') {
      add('traps.count', 1);
      high(`trap.${carId}`, event.speed);
    } else if (event.type === 'race' && event.outcome !== 'cancelled') {
      add('race.count', 1);
      if (event.outcome === 'won') add('race.wins', 1);
    }
  }
  if (speed > MOVING && dt > 0) {
    const metres = speed * dt;
    add('distance', metres);
    add('clean.run', metres);
    add(`driven.${carId}`, metres);
    high('clean.best', next['clean.run']!);
    high(`speed.${carId}`, speed);
  }
  return next;
}

/** The largest figure among the keys starting with `prefix`, or 0. */
export const bestOf = (stats: Stats, prefix: string): number =>
  Object.entries(stats).reduce((best, [key, value]) => (key.startsWith(prefix) ? Math.max(best, value) : best), 0);

const carsTried = (stats: Stats): number =>
  Object.entries(stats).filter(([key, value]) => key.startsWith('driven.') && value >= TRIED).length;

export interface Achievement {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly goal: number;
  measure(stats: Stats, points: number): number;
}

const reach = (
  id: string, name: string, description: string, goal: number, measure: string | Achievement['measure'],
): Achievement => ({
  id, name, description, goal,
  measure: typeof measure === 'string' ? (stats) => stats[measure] ?? 0 : measure,
});

const DEGREE = Math.PI / 180;
const topSpeed = (stats: Stats): number => bestOf(stats, 'speed.');
const fastestTrap = (stats: Stats): number => bestOf(stats, 'trap.');

export const ACHIEVEMENTS: readonly Achievement[] = [
  reach('near-1', 'Close call', 'Make a near miss', 1, 'near.count'),
  reach('near-25', 'Threading traffic', 'Make 25 near misses', 25, 'near.count'),
  reach('near-100', 'Needle and thread', 'Make 100 near misses', 100, 'near.count'),
  reach('combo-5', 'Five in a row', 'Reach a near-miss combo of five', 5, 'near.combo'),
  reach('thread', 'Paper thin', 'Pass within 40 cm without touching', 1, 'near.thread'),
  reach('near-fast', 'Blink and gone', 'Make a near miss at 120 mph (193 km/h)', 53.6, 'near.speed'),
  reach('drift-1', 'Sideways', 'Hold your first drift', 1, 'drift.count'),
  reach('drift-3', 'Long slide', 'Hold one drift for 3 seconds', 3, 'drift.longest'),
  reach('drift-60', 'Smoke signals', 'Drift for a minute in total', 60, 'drift.total'),
  reach('drift-angle', 'Opposite lock', 'Drift at an angle of 40 degrees', 40 * DEGREE, 'drift.angle'),
  reach('escape-1', 'Slipped away', 'Escape the police', 1, 'escape.count'),
  reach('escape-3', 'Gone to ground', 'Escape at wanted level three', 3, 'escape.level'),
  reach('escape-5', 'Vanishing act', 'Escape at wanted level five', 5, 'escape.level'),
  reach('quick', 'Wide open', 'Reach 155 mph (250 km/h)', 69.3, topSpeed),
  reach('distance-10', 'Sunday drive', 'Drive 10 km', 10_000, 'distance'),
  reach('distance-100', 'The long way', 'Drive 100 km', 100_000, 'distance'),
  reach('clean-10', 'Not a scratch', 'Drive 10 km without hitting anything', 10_000, 'clean.best'),
  reach('points-10k', 'Ten thousand', 'Earn 10,000 points', 10_000, (_, points) => points),
  reach('points-50k', 'Coast legend', 'Earn 50,000 points', 50_000, (_, points) => points),
  reach('cars-5', 'Test driver', 'Drive five different cars', 5, carsTried),
  reach('trap-1', 'On camera', 'Pass a speed trap', 1, 'traps.count'),
  reach('trap-100', 'Triple figures', 'Pass a speed trap at 100 mph (161 km/h)', 44.7, fastestTrap),
  reach('trap-170', 'Flying', 'Pass a speed trap at 170 mph (274 km/h)', 76, fastestTrap),
  reach('race-1', 'First across', 'Win a race', 1, 'race.wins'),
  reach('race-5', 'Local legend', 'Win five races', 5, 'race.wins'),
];

const done = (achievement: Achievement, progress: Progress): boolean =>
  progress.achievements.includes(achievement.id)
  || achievement.measure(progress.best, progress.points) >= achievement.goal;

/** Those reached that are not yet recorded. */
export const newlyEarned = (progress: Progress): readonly Achievement[] =>
  ACHIEVEMENTS.filter((a) => !progress.achievements.includes(a.id) && done(a, progress));

export interface AchievementStatus {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly goal: number;
  /** Progress towards `goal`, never past it. */
  readonly value: number;
  readonly done: boolean;
}

/** Every achievement and how far the player has got, for a menu. */
export const achievementList = (progress: Progress): readonly AchievementStatus[] =>
  ACHIEVEMENTS.map((a) => {
    const earned = done(a, progress);
    const { id, name, description, goal } = a;
    return { id, name, description, goal, value: earned ? goal : a.measure(progress.best, progress.points), done: earned };
  });

export interface Figure {
  readonly label: string;
  readonly value: string;
}

/** The player's records in words, for a menu. */
export function bestFigures({ best }: Progress, units: 'mph' | 'kmh'): readonly Figure[] {
  const unit = units === 'mph' ? 'mph' : 'km/h';
  const length = units === 'mph' ? 'mi' : 'km';
  const speed = (value: number): string => (value > 0 ? `${speedIn(units, value)} ${unit}` : 'None yet');
  const far = (value: number): string => `${distanceIn(units, value)} ${length}`;
  const count = (key: string): string => String(Math.round(best[key] ?? 0));
  return [
    { label: 'Top speed', value: speed(topSpeed(best)) },
    { label: 'Distance driven', value: far(best.distance ?? 0) },
    { label: 'Longest clean run', value: far(best['clean.best'] ?? 0) },
    { label: 'Near misses', value: count('near.count') },
    { label: 'Best near-miss combo', value: count('near.combo') },
    { label: 'Longest drift', value: `${(best['drift.longest'] ?? 0).toFixed(1)} s` },
    { label: 'Police escapes', value: count('escape.count') },
    { label: 'Highest level escaped', value: count('escape.level') },
    { label: 'Fastest speed trap', value: speed(fastestTrap(best)) },
    { label: 'Races won', value: count('race.wins') },
  ];
}

export interface CarRecords {
  /** Fastest it has been driven and fastest through a speed trap, m/s; 0 for never. */
  readonly topSpeed: number;
  readonly trap: number;
  /** Metres driven in it. */
  readonly driven: number;
}

/** One car's records, for the garage. */
export const carRecords = ({ best }: Progress, carId: CarId): CarRecords => ({
  topSpeed: best[`speed.${carId}`] ?? 0, trap: best[`trap.${carId}`] ?? 0, driven: best[`driven.${carId}`] ?? 0,
});
