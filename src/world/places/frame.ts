/** Placing kit-built things along the road in chunk-local space. */
import type { Kit, Point } from '../landmarks/kit';
import type { Surface } from '../landmarks/surfaces';
import { sceneX } from '../lanes';
import { roadSlopeX, roadY } from '../road';

/** A point at distance `s`, narrow-road offset `v`, `lift` above the road's centre line. */
export const spot = (s0: number, s: number, v: number, lift = 0): Point => [sceneX(s, v), roadY(s) + lift, -(s - s0)];

/**
 * Turn for a model built facing +Z with +X along the road: it then faces the
 * road from the inland side (or, with `seaward`, faces it from the sea side).
 */
export const facingRoad = (s: number, seaward = false): number =>
  Math.atan2(1, roadSlopeX(s)) + (seaward ? Math.PI : 0);

/** Turn that points a model's +Z down the road, towards greater `s`. */
export const alongRoad = (s: number): number => Math.atan2(roadSlopeX(s), -1);

/** A quad seen from above, whatever order its corners come in. */
export function upward(kit: Kit, surface: Surface, corners: readonly [Point, Point, Point, Point]): void {
  const [a, b, c] = corners;
  const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  kit.face(surface, ny >= 0 ? corners : [corners[3], corners[2], corners[1], corners[0]]);
}

/**
 * A paved strip from `v0` to `v1` between `a` and `b`, `lift` above the road,
 * following the road's curve, with an upright kerb face along its `v0` edge.
 */
export function strip(
  kit: Kit, s0: number, a: number, b: number, v0: number, v1: number, lift: number, surface: Surface, step = 6,
): void {
  const n = Math.max(1, Math.ceil((b - a) / step));
  for (let i = 0; i < n; i++) {
    const p = a + ((b - a) * i) / n;
    const q = a + ((b - a) * (i + 1)) / n;
    upward(kit, surface, [spot(s0, p, v0, lift), spot(s0, q, v0, lift), spot(s0, q, v1, lift), spot(s0, p, v1, lift)]);
    // The kerb drops to below the verge, so no gap shows under it.
    kit.face(surface, [spot(s0, p, v0, lift), spot(s0, q, v0, lift), spot(s0, q, v0, -0.35), spot(s0, p, v0, -0.35)], true);
  }
}
