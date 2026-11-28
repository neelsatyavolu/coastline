/** The bore's cross-section and the ground laid over it, shared by its builders. */
import { clamp, lerp, smoothstep } from '../../core/math';
import { noise2 } from '../../core/noise';
import { lateralX, roadSurfaceOffset, roadY } from '../road';
import { terrainHeight } from '../terrain';

/** Inner faces of the side walls, metres right of the centre line. */
export const WALL_SEA = 7.6;
export const WALL_LAND = -9.0;
/** Where the walls turn into the vault, and the top of the vault, above the road. */
export const SPRING = 4.4;
export const CROWN = 7.4;
const CENTRE = (WALL_SEA + WALL_LAND) / 2;
const SPAN = (WALL_SEA - WALL_LAND) / 2;

/** Offsets either side where the roof over the road meets the hillside. */
export const LID_LAND = -19;
export const LID_SEA = 13;

export type Point = readonly [number, number, number];

/** The vault at `angle` (0 at the seaward springing, PI at the inland one) as `[u, lift]`. */
export const vault = (angle: number): readonly [number, number] =>
  [CENTRE + SPAN * Math.cos(angle), SPRING + (CROWN - SPRING) * Math.sin(angle)];

/** Height of the road surface under offset `u`, as the lining follows its crown and bank. */
export const floorAt = (s: number, u: number): number => roadY(s) + roadSurfaceOffset(s, clamp(u, -5.6, 5.6));

/** A point `lift` above the road at `u`, in chunk-local space. */
export const liningPoint = (s0: number, s: number, u: number, lift: number): Point =>
  [lateralX(s, u), floorAt(s, u) + lift, -(s - s0)];

/** Top of the concrete frame round each portal, above the road. */
export const FRAME_TOP = CROWN + 1.5;
/** How far the frame reaches beyond the bore's walls. */
export const FRAME_REACH = 1.3;
/** Distance from a portal over which the roof climbs from the frame to the full hill. */
const BROW = 28;

/** The full roof: meets the hillside at both edges (a little below, so no seam shows) and bellies up between them. */
function crest(s: number, u: number): number {
  const t = (u - LID_LAND) / (LID_SEA - LID_LAND);
  const land = terrainHeight(s, LID_LAND) - 0.15;
  const sea = terrainHeight(s, LID_SEA) - 0.15;
  const belly = Math.sin(Math.PI * clamp(t, 0, 1));
  const lumps = noise2(s / 13, u / 9, 1307) * 1.2 * belly;
  return Math.max(lerp(land, sea, t) + belly * 6 + lumps, roadY(s) + CROWN + 1.2 * belly);
}

/** At a portal the roof comes down onto the frame and, either side, onto the cut. */
function brow(s: number, u: number): number {
  const ground = terrainHeight(s, u) + 0.12;
  const over = smoothstep(WALL_LAND - FRAME_REACH - 1.5, WALL_LAND - FRAME_REACH, u)
    * smoothstep(WALL_SEA + FRAME_REACH + 1.5, WALL_SEA + FRAME_REACH, u);
  return Math.max(ground, lerp(ground, roadY(s) + FRAME_TOP + 0.05, over));
}

/** Height of the ground laid over the bore at `s`, `u`, between the portals at `start` and `end`. */
export function lidHeight(s: number, u: number, start: number, end: number): number {
  const inward = Math.min(s - start, end - s);
  return lerp(brow(s, u), crest(s, u), smoothstep(0, BROW, inward));
}
