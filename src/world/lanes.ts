/**
 * How many lanes the highway has at each distance, and the coordinate warp that
 * lets scenery built for the narrow road follow a wider one.
 *
 * The road is symmetric: each direction gains or loses lanes at the same `s`.
 * Two offsets exist. `u` is the real lateral offset that physics, traffic and
 * cameras use. `v` is the offset on the old one-lane-each-way road, which is
 * where terrain and scenery are designed; `widen` maps `v` to `u`.
 */
import { clamp, smoothstep } from '../core/math';
import { hash } from '../core/noise';
import { BEND_SPACING, LANE_MARGIN, bendInCell } from './bends';
import { lateralX, toRoadCoords, type RoadCoords } from './road';
import { BRIDGE_SPACING, bridgeInCell } from './terrain';

export const LANE_WIDTH = 3.5;
export const BASE_HALF_WIDTH = 5.4;

/** Length of a stretch with one lane count. */
export const SECTION_LENGTH = 1400;
/** Taper length per lane gained or lost. */
export const TAPER_PER_LANE = 160;
/**
 * Full-width road between two tapers when two lanes come or go together, so
 * each lane ends on its own and its merge arrows sit on a steady road.
 */
const LANE_HOLD = 220;
/** No extra lanes this close to a bridge deck. */
const BRIDGE_CLEAR = 200;
/** Beyond this, `laneEndAhead` reports Infinity. */
export const LANE_END_RANGE = 400;

/** Lanes per direction a section aims for. Sections at or before 0 keep one lane. */
export function sectionLanes(k: number): 1 | 2 | 3 {
  if (k <= 0) return 1;
  const roll = hash(k, 611);
  return roll < 0.4 ? 1 : roll < 0.72 ? 2 : 3;
}

/** Lanes gained `x` metres into a change of `lanes` lanes: one smooth taper per lane, held apart. */
function tapers(x: number, lanes: number): number {
  let gained = 0;
  for (let i = 0; i < lanes; i++) {
    const start = i * (TAPER_PER_LANE + LANE_HOLD);
    gained += smoothstep(start, start + TAPER_PER_LANE, x);
  }
  return gained;
}

/** The plain schedule: each section's lane count, tapering in at its start. */
function scheduled(s: number): number {
  const k = Math.floor(s / SECTION_LENGTH);
  const from = sectionLanes(k - 1);
  const to = sectionLanes(k);
  if (from === to) return to;
  return from + Math.sign(to - from) * tapers(s - k * SECTION_LENGTH, Math.abs(to - from));
}

/** Most lanes allowed near bridges: one on and around the deck, stepping up to three. */
function bridgeCap(s: number): number {
  const cell = Math.floor(s / BRIDGE_SPACING);
  let cap = 3;
  for (let c = cell - 1; c <= cell + 1; c++) {
    const bridge = bridgeInCell(c);
    // Measured from the end of the stretch that `onBridge` counts as the bridge.
    const away = Math.abs(s - bridge.centre) - (bridge.halfSpan + 12);
    cap = Math.min(cap, 1 + tapers(away - BRIDGE_CLEAR, 2));
  }
  return cap;
}

/** One lane each way through a sharp bend and LANE_MARGIN either side, stepping up to three. */
function bendCap(s: number): number {
  const cell = Math.floor(s / BEND_SPACING);
  let cap = 3;
  for (let c = cell - 1; c <= cell + 1; c++) {
    const bend = bendInCell(c);
    if (!bend) continue;
    const away = Math.max(bend.start - s, s - bend.end) - LANE_MARGIN;
    cap = Math.min(cap, 1 + tapers(away, 2));
  }
  return cap;
}

/**
 * Limits on the lane count, each a function of `s` that tapers no faster than
 * one lane per TAPER_PER_LANE metres. Add one here to force fewer lanes in a
 * kind of section (bends, towns); the lane count is the lowest of them all.
 */
const CAPS: readonly ((s: number) => number)[] = [bridgeCap, bendCap];

/** Lanes per direction, continuous from 1 to 3 through the tapers. */
export function laneCount(s: number): number {
  let n = scheduled(s);
  for (const cap of CAPS) n = Math.min(n, cap(s));
  return n;
}

/** Lanes per direction that are full width at `s`. */
export const openLanes = (s: number): 1 | 2 | 3 => clamp(Math.floor(laneCount(s) + 1e-6), 1, 3) as 1 | 2 | 3;

export const extraWidth = (s: number): number => (laneCount(s) - 1) * LANE_WIDTH;
export const halfWidth = (s: number): number => BASE_HALF_WIDTH + extraWidth(s);
/** Lateral positions of the barriers the car collides with. */
export const barrierSea = (s: number): number => 6.7 + extraWidth(s);
export const barrierLand = (s: number): number => -7.6 - extraWidth(s);
/** Centre of lane `index` counted out from the middle; multiply by the travel direction. */
export const laneCentre = (index: 0 | 1 | 2): number => 1.9 + index * LANE_WIDTH;

/** Scenery is placed at offset v on the old narrow road; u is the real offset. */
export const widen = (s: number, v: number): number => v + extraWidth(s) * clamp(v / BASE_HALF_WIDTH, -1, 1);

/** The exact inverse of `widen`: the narrow-road offset of real offset `u`. */
export function narrow(s: number, u: number): number {
  const extra = extraWidth(s);
  const edge = BASE_HALF_WIDTH + extra;
  if (Math.abs(u) <= edge) return (u * BASE_HALF_WIDTH) / edge;
  return u - Math.sign(u) * extra;
}

/** World X of scenery placed at narrow-road offset `v`. */
export const sceneX = (s: number, v: number): number => lateralX(s, widen(s, v));

/** Road coordinates of a world point, with `u` as a narrow-road offset for scenery. */
export function sceneCoords(x: number, z: number): RoadCoords {
  const { s, u } = toRoadCoords(x, z);
  return { s, u: narrow(s, u) };
}

/**
 * Distance travelling in `dir` (+1 with increasing s, the ocean side's traffic;
 * -1 the land side's) until the outermost open lane starts to close. Infinity
 * when no lane closes within LANE_END_RANGE or only one lane is open.
 */
export function laneEndAhead(s: number, dir: 1 | -1, range = LANE_END_RANGE): number {
  const open = openLanes(s);
  if (open === 1) return Infinity;
  const closed = (t: number): boolean => laneCount(s + dir * t) < open - 1e-6;
  const step = 8;
  for (let t = step; t <= range + step; t += step) {
    if (!closed(t)) continue;
    let low = t - step;
    let high = t;
    for (let i = 0; i < 24; i++) {
      const mid = (low + high) / 2;
      if (closed(mid)) high = mid;
      else low = mid;
    }
    return low <= range ? low : Infinity;
  }
  return Infinity;
}
