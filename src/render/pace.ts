/**
 * Decides which of the display's refreshes are worth drawing. Drawing is most of what the game
 * costs, and a still or idle screen does not need 120 pictures a second.
 */

/** A paused world does not move; this often is enough to show a changed setting. */
export const PAUSED_FPS = 5;
/** The title screen and the garage. */
export const IDLE_FPS = 60;
/** Refreshes land a little early or late; one this close to due is taken. */
const SLACK = 0.003;

export interface Pacer {
  /**
   * Call every refresh with the seconds since the last one and the most frames a second wanted
   * (Infinity for all of them). Returns the seconds this frame covers, or null to leave it out.
   */
  due(elapsed: number, fps: number): number | null;
  /** Draws on the next refresh whatever the limit, after a change that shows. */
  force(): void;
}

export function createPacer(): Pacer {
  /** Seconds since the last frame drawn. */
  let waited = 0;
  /** Seconds towards the next one: what is left over is kept, so the rate holds on any display. */
  let credit = 0;
  let last = Infinity;
  let forced = false;
  return {
    due(elapsed, fps) {
      const gap = 1 / fps;
      if (fps > last) {
        // Time spent waiting on a still screen is not owed to the drive that follows it.
        waited = 0;
        credit = gap;
      }
      last = fps;
      waited += elapsed;
      credit = Math.min(credit + elapsed, 2 * gap);
      if (!forced && credit < gap - SLACK) return null;
      credit = forced ? 0 : credit - gap;
      forced = false;
      const covered = waited;
      waited = 0;
      return covered;
    },
    force() { forced = true; },
  };
}
