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
import { TUNNEL_APPROACH, tunnelsBetween } from './tunnels';

export const LANE_WIDTH = 3.5;
export const BASE_HALF_WIDTH = 5.4;

/** Length of a stretch with one lane count. */
export const SECTION_LENGTH = 1800;
/** Taper length per lane gained or lost. */
export const TAPER_PER_LANE = 160;
/**
 * Full-width road between two tapers when two lanes come or go together, so
 * each lane ends on its own and its merge arrows sit on a steady road.
 */
const LANE_HOLD = 170;
/** No extra lanes this close to a bridge deck. */
const BRIDGE_CLEAR = 30;
/** Beyond this, `laneEndAhead` reports Infinity. */
export const LANE_END_RANGE = 400;

/** Lanes per direction a section aims for. Sections at or before 0 keep one lane. */
export function sectionLanes(k: number): 1 | 2 | 3 {
  if (k <= 0) return 1;
  const roll = hash(k, 611);
  // Weighted to the wide end: bends, bridges and tunnels take much of it away again.
  return roll < 0.03 ? 1 : roll < 0.08 ? 2 : 3;
}

/** Spacing of two lanes' tapers when they come or go together. */
const LANE_STEP = TAPER_PER_LANE + LANE_HOLD;
/**
 * Full-width road a lane needs between its tapers: the 50, 100 and 150 m
 * merge arrows for traffic either way, each 4.6 m long, plus a margin.
 */
const MIN_FULL = 170;
/** Bridges are never further apart than this, so no lane runs longer. */
const SEARCH = 3200;

/**
 * Where an extra lane is: its taper in starts at `a`, its taper out ends at
 * `b`, and it is full width from a + TAPER_PER_LANE to b - TAPER_PER_LANE.
 */
interface Piece {
  readonly a: number;
  readonly b: number;
}

/**
 * The schedule's runs of lane `level` (2 or 3) over `[from, to]`, before
 * bridges and bends: at a section boundary each lane gained or lost tapers in
 * turn, LANE_STEP apart, the inner lane opening first and closing last.
 */
function scheduledRuns(level: 2 | 3, from: number, to: number): Piece[] {
  const runs: Piece[] = [];
  let start: number | null = sectionLanes(Math.floor(from / SECTION_LENGTH)) >= level ? from : null;
  for (let j = Math.floor(from / SECTION_LENGTH) + 1; j * SECTION_LENGTH <= to; j++) {
    const before = sectionLanes(j - 1);
    const after = sectionLanes(j);
    const boundary = j * SECTION_LENGTH;
    if (before < level && level <= after) {
      start = boundary + (level - before - 1) * LANE_STEP;
    } else if (after < level && level <= before && start !== null) {
      runs.push({ a: start, b: boundary + (before - level) * LANE_STEP + TAPER_PER_LANE });
      start = null;
    }
  }
  if (start !== null) runs.push({ a: start, b: to });
  return runs;
}

/** Stretches with only one lane each way: bridges, sharp bends and tunnels, with their margins, in order. */
function narrowZones(from: number, to: number): Piece[] {
  const zones: Piece[] = [];
  for (let c = Math.floor(from / BRIDGE_SPACING) - 1; c <= Math.floor(to / BRIDGE_SPACING) + 1; c++) {
    const bridge = bridgeInCell(c);
    // Measured from the end of the stretch that `onBridge` counts as the bridge.
    const reach = bridge.halfSpan + 12 + BRIDGE_CLEAR;
    zones.push({ a: bridge.centre - reach, b: bridge.centre + reach });
  }
  for (let c = Math.floor(from / BEND_SPACING) - 1; c <= Math.floor(to / BEND_SPACING) + 1; c++) {
    const bend = bendInCell(c);
    if (bend) zones.push({ a: bend.start - LANE_MARGIN, b: bend.end + LANE_MARGIN });
  }
  for (const tunnel of tunnelsBetween(from, to)) {
    zones.push({ a: tunnel.start - TUNNEL_APPROACH - LANE_MARGIN, b: tunnel.end + TUNNEL_APPROACH + LANE_MARGIN });
  }
  return zones.sort((p, q) => p.a - q.a);
}

/**
 * The parts of `runs` inside `limits` and outside every zone, keeping only
 * those long enough for both tapers and the merge arrows.
 */
function cut(runs: readonly Piece[], limits: readonly Piece[], zones: readonly Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const run of runs) {
    for (const limit of limits) {
      let a = Math.max(run.a, limit.a);
      const b = Math.min(run.b, limit.b);
      for (const zone of [...zones, { a: b, b: Infinity }]) {
        const end = Math.min(b, zone.a);
        if (end - a >= 2 * TAPER_PER_LANE + MIN_FULL) out.push({ a, b: end });
        a = Math.max(a, zone.b);
        if (a >= b) break;
      }
    }
  }
  return out;
}

const share = (piece: Piece, s: number): number =>
  smoothstep(piece.a, piece.a + TAPER_PER_LANE, s) - smoothstep(piece.b - TAPER_PER_LANE, piece.b, s);

/** The extra-lane pieces touching each section, worked out once. */
const piecesBySection = new Map<number, readonly Piece[]>();

function piecesNear(k: number): readonly Piece[] {
  let pieces = piecesBySection.get(k);
  if (pieces) return pieces;
  // A lane never runs past a bridge, and bridges are under SEARCH apart.
  const from = k * SECTION_LENGTH - SEARCH;
  const to = (k + 1) * SECTION_LENGTH + SEARCH;
  const zones = narrowZones(from, to);
  const two = cut(scheduledRuns(2, from, to), [{ a: from, b: to }], zones);
  // The third lane stays a LANE_HOLD inside the second.
  const inside = two.map((p) => ({ a: p.a + LANE_STEP, b: p.b - LANE_STEP }));
  const three = cut(scheduledRuns(3, from, to), inside, []);
  const lo = k * SECTION_LENGTH;
  const hi = lo + SECTION_LENGTH;
  pieces = [...two, ...three].filter((p) => p.b > lo && p.a < hi);
  piecesBySection.set(k, pieces);
  return pieces;
}

/**
 * Lanes per direction, continuous from 1 to 3 through the tapers. Every extra
 * lane opens fully and has full-width road for its merge arrows, or is not
 * opened at all; none comes within BRIDGE_CLEAR of a bridge or LANE_MARGIN of
 * a sharp bend.
 */
export function laneCount(s: number): number {
  let n = 1;
  for (const piece of piecesNear(Math.floor(s / SECTION_LENGTH))) if (s > piece.a && s < piece.b) n += share(piece, s);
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
