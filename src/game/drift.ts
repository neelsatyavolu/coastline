/**
 * Notices drifts. A drift is the car sliding forwards at DRIFT_SPEED or more,
 * pointing DRIFT_ANGLE or more away from where it is going, for DRIFT_SECONDS
 * or more. Straightening for less than DRIFT_GRACE (as when flicking from one
 * side to the other) does not end it. A crash or a spin loses it.
 */
import { speedOf, type CarState } from '../car/physics';
import type { EventBus } from './events';

export const DRIFT_SPEED = 12;
export const DRIFT_ANGLE = 0.2;
export const DRIFT_SECONDS = 1;
export const DRIFT_GRACE = 0.4;
/** Further round than this, in radians, is a spin. */
const SPIN_ANGLE = 1.75;

interface Slide {
  /** Seconds since it began, and the part of that up to the last sliding step. */
  readonly elapsed: number;
  readonly seconds: number;
  /** Widest angle so far. */
  readonly angle: number;
}

export interface DriftWatch {
  /** One physics step of the player's car; `crashed` if it hit something in it. */
  step(car: CarState, crashed: boolean, dt: number): void;
  /** Drops a drift in progress, unreported. */
  reset(): void;
}

export function createDriftWatch(events: EventBus): DriftWatch {
  let slide: Slide | null = null;
  return {
    step(car, crashed, dt) {
      const angle = Math.abs(Math.atan2(car.vr, car.vf));
      const fast = speedOf(car) >= DRIFT_SPEED;
      if (crashed || (fast && angle > SPIN_ANGLE)) {
        slide = null;
        return;
      }
      if (fast && angle >= DRIFT_ANGLE) {
        const elapsed: number = (slide?.elapsed ?? 0) + dt;
        slide = { elapsed, seconds: elapsed, angle: Math.max(slide?.angle ?? 0, angle) };
        return;
      }
      if (!slide) return;
      slide = { ...slide, elapsed: slide.elapsed + dt };
      if (slide.elapsed - slide.seconds < DRIFT_GRACE) return;
      // Half a step of slack, so a drift of exactly the minimum counts.
      if (slide.seconds >= DRIFT_SECONDS - dt / 2) {
        events.emit({ type: 'drift', seconds: slide.seconds, angle: slide.angle });
      }
      slide = null;
    },
    reset() {
      slide = null;
    },
  };
}
