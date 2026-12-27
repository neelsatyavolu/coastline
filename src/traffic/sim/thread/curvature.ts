import { roadCurvature } from '../../../world/road';

/** The road is looked at in steps of this many metres. */
export const CELL = 6;
const KEEP = 4000;
const curvatures = new Map<number, number>();

/** The road's curvature near `s`, remembered: it is asked for again on every plan. */
export function curvatureNear(s: number): number {
  const cell = Math.round(s / CELL);
  let k = curvatures.get(cell);
  if (k === undefined) {
    if (curvatures.size > KEEP) curvatures.clear();
    curvatures.set(cell, k = roadCurvature(cell * CELL));
  }
  return k;
}
