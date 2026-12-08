/**
 * How well the other drivers drive at each level. Their cars are the player's
 * own, on the same physics; only the driving differs: how much of the grip they
 * use in corners and under braking, how near the car's top speed they dare go,
 * how quickly they react to the lights, and how far their line wanders.
 */
import type { Level } from '../race/level';
import type { Pace } from './line';
import type { Skill } from './driver';

export interface Driving {
  readonly pace: Pace;
  readonly skill: Skill;
}

const LEVELS: Readonly<Record<Level, Driving>> = {
  easy: { pace: { corner: 0.6, brake: 0.5, top: 0.8 }, skill: { reaction: 0.9, wander: 1.1, wanderRate: 0.5 } },
  medium: { pace: { corner: 0.75, brake: 0.66, top: 0.93 }, skill: { reaction: 0.55, wander: 0.6, wanderRate: 0.45 } },
  hard: { pace: { corner: 0.9, brake: 0.88 }, skill: { reaction: 0.32, wander: 0.25, wanderRate: 0.4 } },
  insane: { pace: { corner: 1, brake: 1 }, skill: { reaction: 0.18, wander: 0, wanderRate: 0.4 } },
};

/** Each driver is a touch quicker or slower than the level, so the field spreads out. */
const SPREAD = [0.015, 0.005, -0.005, -0.015];

export function drivingFor(level: Level, driver: number): Driving {
  const { pace, skill } = LEVELS[level];
  const k = SPREAD[driver % SPREAD.length]!;
  return {
    pace: { ...pace, corner: Math.min(1, pace.corner + k), brake: Math.min(1, pace.brake + k) },
    skill: { ...skill, reaction: skill.reaction * (1 - k * 10) },
  };
}
