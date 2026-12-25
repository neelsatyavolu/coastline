/** Changes the time of day during play, behind a moment of darkness that also hides the shaders being made. */
import { smoothstep } from '../../core/math';
import { lens } from './lens';
import type { ConditionsId } from './presets';

/** Seconds to darken, and to brighten again. */
const OUT = 0.6;
const IN = 0.9;
/** The first frame of a new hour can be a long one; it must not skip the brightening. */
const LONGEST = 1 / 30;

export function createTurn(apply: (id: ConditionsId) => void, first: ConditionsId) {
  let id = first;
  let level = 1;
  /** The exposure the conditions ask for, without the darkness. */
  let exposure = lens.uExposure.value;

  const now = (next: ConditionsId): void => {
    id = next;
    level = 1;
    apply(next);
    exposure = lens.uExposure.value;
  };

  return {
    /** Straight to another hour or weather. */
    now,
    get id() { return id; },
    /** Drops the darkness at once, whichever hour it is, for a picture that stands still. */
    settle(): void {
      if (level === 1) return;
      level = 1;
      lens.uExposure.value = exposure;
    },
    /** Call every frame of play; goes to `wanted` through the dark. */
    step(dt: number, wanted: ConditionsId): void {
      if (wanted === id && level === 1) return;
      const by = Math.min(dt, LONGEST);
      if (wanted !== id) {
        level -= by / OUT;
        if (level <= 0) {
          now(wanted);
          level = 0;
        }
      } else level = Math.min(1, level + by / IN);
      lens.uExposure.value = exposure * smoothstep(0, 1, level);
    },
  };
}
