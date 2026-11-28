/**
 * The endless road as a pure function of distance `s`.
 *
 * The road always progresses towards -Z (so `s = -z`) and swings left and right
 * in X. Because X, height and slope are analytic functions of `s`, any part of
 * the world can be rebuilt at any time and the terrain can never fold over.
 * Positive lateral offset `u` is to the driver's right, towards the ocean.
 */
import { clamp, smoothstep } from '../core/math';
import { noise1 } from '../core/noise';
import { bendOffset } from './bends';

/**
 * Sizes of the narrow road, one lane each way. Where the highway is wider these
 * are narrow-road offsets for scenery; `./lanes` gives the real edges.
 */
export const ROAD_HALF_WIDTH = 5.4;
/** Lateral positions of the barriers on the narrow road. */
export const BARRIER_SEA = 6.7;
export const BARRIER_LAND = -7.6;
/** Centre of the inner lane next to the ocean, the same at every width. */
export const LANE_CENTRE = 1.9;

/** The first stretch is straight so the car can get going. */
const opening = (s: number): number => smoothstep(40, 420, Math.abs(s - 20));

/** The road's own wander, before the sharp bends are added. */
export function baseRoadX(s: number): number {
  const twisty = 0.55 + 0.45 * smoothstep(-0.5, 0.5, noise1(s / 1300, 7));
  const sweep = 105 * noise1(s / 760, 1);
  const bends = 34 * noise1(s / 285, 2) * twisty;
  const kinks = 5.5 * noise1(s / 118, 3) * twisty;
  return (sweep + bends + kinks) * opening(s);
}

export const roadX = (s: number): number => baseRoadX(s) + bendOffset(s);

export function roadY(s: number): number {
  return 30 + (13 * noise1(s / 640, 11) + 3.6 * noise1(s / 237, 12)) * opening(s);
}

/** dX/ds: how fast the road moves sideways. */
export const roadSlopeX = (s: number): number => (roadX(s + 0.5) - roadX(s - 0.5)) / 1;

export const roadGrade = (s: number): number => (roadY(s + 0.5) - roadY(s - 0.5)) / 1;

/** Compass swing of the road; positive turns towards +X. */
export const roadHeading = (s: number): number => Math.atan(roadSlopeX(s));

/** Signed curvature in 1/m; positive bends to the right. */
export function roadCurvature(s: number): number {
  const step = 3;
  return (roadHeading(s + step) - roadHeading(s - step)) / (2 * step * Math.hypot(1, roadSlopeX(s)));
}

export interface RoadCoords {
  readonly s: number;
  readonly u: number;
}

export function toRoadCoords(x: number, z: number): RoadCoords {
  const s = -z;
  const slope = roadSlopeX(s);
  return { s, u: (x - roadX(s)) / Math.hypot(1, slope) };
}

/** World X of the point `u` metres to the side of the road at distance `s`. */
export const lateralX = (s: number, u: number): number => roadX(s) + u * Math.hypot(1, roadSlopeX(s));

/**
 * Outward crown plus banking into bends, so corners look and feel carved. Takes
 * the narrow-road offset, so the crown spans the whole road at every width.
 */
export function roadSurfaceOffset(s: number, u: number): number {
  const bank = clamp(roadCurvature(s) * 4.2, -0.05, 0.05);
  const inside = clamp(u, -ROAD_HALF_WIDTH - 0.6, ROAD_HALF_WIDTH + 0.6);
  return -inside * bank - 0.0025 * inside * inside;
}
