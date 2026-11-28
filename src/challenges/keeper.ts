/**
 * Keeps score: turns each frame of play into points, figures, achievements and
 * the messages to show for them. Nothing counts while the car drives itself.
 */
import type { CarId } from '../car/catalog/types';
import type { GameEvent } from '../game/events';
import { newlyEarned, tally } from './achievements';
import { nextPaintUnlock } from './paints';
import { ACHIEVEMENT_SECONDS, POPUP_SECONDS, type Popup } from './popups';
import { NO_SCORE, scoreStep, type ScoreState } from './score';
import type { ProgressStore } from './store';

/** Seconds of play between saves when only the driving figures have moved. */
const SAVE_EVERY = 5;

export interface ScoreFrame {
  /** Seconds since the last frame; 0 while paused. */
  readonly dt: number;
  readonly happened: readonly GameEvent[];
  readonly selfDriving: boolean;
  readonly speed: number;
  readonly carId: CarId;
  readonly units: 'mph' | 'kmh';
}

export interface Scorekeeper {
  /** The player's total points. */
  readonly points: number;
  step(frame: ScoreFrame): readonly Popup[];
  flush(): void;
}

const NOTHING: readonly Popup[] = [];

export function createScorekeeper(store: ProgressStore): Scorekeeper {
  let score: ScoreState = NO_SCORE;
  let sinceSave = 0;

  return {
    get points() { return store.current.points; },
    flush: () => store.flush(),
    step({ dt, happened, selfDriving, speed, carId }) {
      if (!(dt > 0)) {
        // Paused: the menu may be about to read what is saved.
        store.flush();
        return NOTHING;
      }
      // The run of near misses still runs out while the car drives itself.
      const counted = selfDriving ? [] : happened;
      const { state, awards } = scoreStep(score, counted, dt);
      score = state;
      if (selfDriving) return NOTHING;

      const before = store.current.points;
      const gained = awards.reduce((sum, a) => sum + a.points, 0);
      store.change((p) => ({
        ...p,
        points: p.points + gained,
        best: tally(p.best, counted, { speed, dt, carId, combo: state.combo }),
      }));
      const earned = newlyEarned(store.current);
      if (earned.length) {
        store.change((p) => ({ ...p, achievements: [...p.achievements, ...earned.map((a) => a.id)] }));
      }

      const popups: Popup[] = awards.map((a) => ({
        kind: 'points', title: `+${a.points.toLocaleString('en-US')}`, detail: a.label, left: POPUP_SECONDS,
      }));
      for (const a of earned) {
        popups.push({ kind: 'achievement', title: 'Achievement', detail: a.name, left: ACHIEVEMENT_SECONDS });
      }
      const unlock = nextPaintUnlock(before);
      if (unlock !== null && store.current.points >= unlock) {
        popups.push({ kind: 'achievement', title: 'New paint unlocked', detail: '', left: ACHIEVEMENT_SECONDS });
      }

      sinceSave += dt;
      if (popups.length || sinceSave >= SAVE_EVERY) {
        sinceSave = 0;
        store.flush();
      }
      return popups;
    },
  };
}
