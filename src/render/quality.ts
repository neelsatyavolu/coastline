/**
 * Picks a render resolution. In automatic mode the scale follows the measured
 * frame rate so the display's refresh rate (up to 120) is held.
 */
import { clamp } from '../core/math';

export type Quality = 'auto' | 'high' | 'low';

export interface QualityProfile {
  readonly samples: number;
  readonly shadowSize: number;
  /** Chunks drawn ahead of the car. */
  readonly farAhead: number;
  readonly minScale: number;
  readonly maxScale: number;
}

export const PROFILES: Record<Quality, QualityProfile> = {
  auto: { samples: 4, shadowSize: 2048, farAhead: 26, minScale: 0.5, maxScale: 1 },
  high: { samples: 4, shadowSize: 4096, farAhead: 32, minScale: 1, maxScale: 1 },
  // Multisampling costs little at this size, and without it every edge crawls.
  low: { samples: 4, shadowSize: 1024, farAhead: 18, minScale: 0.62, maxScale: 0.62 },
};

/** Beyond this many pixels, extra resolution costs more than it shows. */
export const PIXEL_BUDGET = 4_200_000;

export const basePixelRatio = (width: number, height: number, device: number): number =>
  Math.min(device, 2, Math.sqrt(PIXEL_BUDGET / Math.max(1, width * height)));

export interface Governor {
  /**
   * Call every frame; returns a new scale when it should change. `limit` is the most frames
   * a second the game will draw, so a rate held down on purpose is not taken for a slow one.
   */
  sample(frameSeconds: number, limit?: number): number | null;
  readonly scale: number;
  readonly fps: number;
}

const WINDOW = 45;
/** The slowest frames left out of each average: one hitch says nothing about the resolution. */
const OUTLIERS = 2;

export function createGovernor(profile: QualityProfile): Governor {
  let scale = profile.maxScale;
  let frames: number[] = [];
  let fps = 0;
  // The fastest frames seen reveal the display's refresh interval.
  let refresh = 1 / 60;
  let calm = 0;
  let held = Infinity;
  return {
    get scale() { return scale; },
    get fps() { return fps; },
    sample(seconds, limit = Infinity) {
      if (limit !== held) {
        held = limit;
        frames = [];
      }
      // Ignore stalls from tab switches or loading.
      if (seconds <= 0 || seconds > 0.25) return null;
      frames.push(seconds);
      if (frames.length < WINDOW) return null;
      const sorted = [...frames].sort((a, b) => a - b);
      const average = sorted.slice(0, -OUTLIERS).reduce((n, v) => n + v, 0) / (WINDOW - OUTLIERS);
      frames = [];
      fps = 1 / average;
      refresh = clamp(Math.min(refresh, sorted[Math.floor(WINDOW * 0.1)]!), 1 / 120, 1 / 50);
      if (profile.minScale === profile.maxScale) return null;
      const goal = Math.max(refresh, 1 / limit);
      let next = scale;
      if (average > goal * 1.12) {
        next = scale * clamp(Math.sqrt(goal / average), 0.86, 0.96);
        calm = 0;
      } else if (average < goal * 1.035 && ++calm >= 4) {
        // Creep back up only after a settled spell, to avoid pumping.
        next = scale * 1.05;
        calm = 0;
      }
      next = clamp(next, profile.minScale, profile.maxScale);
      if (Math.abs(next - scale) < 0.015) return null;
      scale = next;
      return scale;
    },
  };
}
