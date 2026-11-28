/** Thins a per-frame job out to a steady number of runs a second. */

/** Slack for frame times that wobble about the refresh interval, seconds. */
const EARLY = 0.002;

export interface RateClock {
  /** Counts a frame of `dt` seconds; true when the job should run in it. */
  due(dt: number): boolean;
  /** The next frame runs, whatever the time. */
  force(): void;
}

/** Runs on the first frame, then `rate` times a second, or every frame if frames are rarer. */
export function createRateClock(rate: number): RateClock {
  const period = 1 / rate;
  let waited = period;
  return {
    due(dt) {
      waited += dt;
      if (waited + EARLY < period) return false;
      // Carries the remainder over, so uneven frame rates still average the rate.
      waited = Math.max(-EARLY, Math.min(waited - period, period / 2));
      return true;
    },
    force() { waited = period; },
  };
}
