/**
 * What play is worth. Pure: pass no events while the car drives itself, and a
 * step of no time (paused) awards nothing.
 */
import type { GameEvent } from '../game/events';
import { NEAR_GAP, NEAR_SPEED } from '../traffic/sim/encounters';

export const NEAR_POINTS = 100;
export const MAX_COMBO = 5;
/** Seconds after a near miss within which the next one adds to the combo. */
export const COMBO_LAPSE = 6;
export const DRIFT_PER_SECOND = 10;
export const ESCAPE_PER_LEVEL = 500;
export const RACE_POINTS = 1000;
/** Allows for rounding when many small steps add up to a limit. */
const SLACK = 1e-6;

export interface ScoreState {
  readonly points: number;
  /** Near misses in the current run, up to MAX_COMBO. */
  readonly combo: number;
  /** Seconds left before the run lapses. */
  readonly comboLeft: number;
}

export interface Award {
  readonly label: string;
  readonly points: number;
}

export interface ScoreStep {
  readonly state: ScoreState;
  readonly awards: readonly Award[];
}

export const NO_SCORE: ScoreState = { points: 0, combo: 0, comboLeft: 0 };

const lapse = (state: ScoreState, dt: number): ScoreState => {
  const comboLeft = state.comboLeft - dt;
  return comboLeft > SLACK ? { ...state, comboLeft } : { ...state, combo: 0, comboLeft: 0 };
};

const hear = ({ state, awards }: ScoreStep, event: GameEvent): ScoreStep => {
  const pay = (label: string, points: number, next: ScoreState = state): ScoreStep =>
    ({ state: { ...next, points: next.points + points }, awards: [...awards, { label, points }] });
  if (event.type === 'nearMiss') {
    if (event.gap >= NEAR_GAP || event.speed <= NEAR_SPEED) return { state, awards };
    const combo = Math.min(MAX_COMBO, state.combo + 1);
    const label = combo > 1 ? `Near miss x${combo}` : 'Near miss';
    return pay(label, NEAR_POINTS * combo, { ...state, combo, comboLeft: COMBO_LAPSE });
  }
  if (event.type === 'drift') {
    return pay(`Drift ${event.seconds.toFixed(1)} s`, Math.round(event.seconds * DRIFT_PER_SECOND));
  }
  if (event.type === 'escaped') return pay(`Escaped level ${event.level}`, ESCAPE_PER_LEVEL * event.level);
  if (event.type === 'race' && event.outcome === 'won') return pay('Race won', RACE_POINTS);
  return { state, awards };
};

export function scoreStep(state: ScoreState, happened: readonly GameEvent[], dt: number): ScoreStep {
  // Not `dt <= 0`: this also refuses NaN.
  if (!(dt > 0)) return { state, awards: [] };
  return happened.reduce(hear, { state: lapse(state, dt), awards: [] });
}
