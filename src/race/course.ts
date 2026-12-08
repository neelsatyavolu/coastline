/**
 * The race course: the coast road from the opening straight to just past the
 * tunnel and the bridge after it, about 11.8 km. On the way it passes four
 * hairpin S-bends, five bridges and stretches where the road widens. The road
 * is the same on every visit, so the course is too.
 */
import { clamp } from '../core/math';
import { barrierLand, barrierSea } from '../world/lanes';
import { roadCurvature } from '../world/road';

/** The front of the grid: where the player's car is put on the road to start. */
export const GRID_FRONT = 40;
export const FINISH = 11800;
/** The player's own slot, put back here by `relocate`: on the right, second row. */
export const PLAYER_SLOT = { s: GRID_FRONT - 9, u: 1.9 } as const;

/** Where the other drivers line up, in order of skill (fastest at the front). */
export const GRID: ReadonlyArray<{ readonly s: number; readonly u: number }> = [
  { s: GRID_FRONT, u: -1.9 },
  { s: GRID_FRONT, u: 1.9 },
  { s: GRID_FRONT - 9, u: -1.9 },
  { s: GRID_FRONT - 18, u: -1.9 },
];

/** Room a car keeps from each barrier, m. */
const EDGE = 1.5;

/** The usable road at `s`: everything between the barriers, as there is no oncoming traffic. */
export function trackEdges(s: number): { readonly lo: number; readonly hi: number } {
  return { lo: barrierLand(s) + EDGE, hi: barrierSea(s) - EDGE };
}

/** How far ahead a driver looks for the next corner's apex, m. */
const LOOK = 22;
/** Curvature at which a corner takes the whole width, 1/m. */
const FULL_CUT = 1 / 90;

/**
 * The racing line: towards the inside of the corner ahead, by as much of the
 * road as the corner is sharp. Positive curvature bends right, towards +u.
 */
export function racingLine(s: number): number {
  const { lo, hi } = trackEdges(s);
  const mid = (lo + hi) / 2;
  const half = (hi - lo) / 2;
  const k = (roadCurvature(s + LOOK) + roadCurvature(s + LOOK * 2)) / 2;
  return mid + 0.85 * half * clamp(k / FULL_CUT, -1, 1);
}
