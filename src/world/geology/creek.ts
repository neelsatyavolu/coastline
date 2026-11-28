/**
 * The creek under each bridge: a ribbon of water that follows the ground from
 * inland, drops over a rock step as a waterfall, and falls again to its cove.
 */
import { clamp01, lerp, smoothstep } from '../../core/math';
import { noise1 } from '../../core/noise';
import { sceneX } from '../lanes';
import { BARRIER_SEA } from '../road';
import { siteInfluence } from '../sites';
import { createMeshGround, createMeshX, meshJut, shoreline } from '../terrainMesh';
import { SHOULDER, canyonFactor, coastShape } from '../terrain';
import { BEACH_FOOT, FALLS_FOOT, FALLS_TOP, coveFactor, creekS } from './coast';

const INLAND_END = -125;
const COLUMNS = [-1, -0.55, 0, 0.55, 1];
/** A cliff fall is wider and clings to crags, so it needs closer columns. */
const SPRING_COLUMNS = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1];
/** Lateral spacing of rows, finer where the water falls. */
const STEP = 1.5;
const FINE = 0.45;
/** Length of the thin fan in which the creek soaks into its beach. */
const FAN = 11;
/** Added to the across coordinate of a cliff fall, so its shader can tell it apart. */
export const SPRING_MARK = 4;

export interface CreekData {
  readonly position: Float32Array;
  /**
   * x: -1..1 across (plus SPRING_MARK on a cliff fall), y: metres along,
   * z: 0 flat water to 1 falling; below 0 the water is fading away, to -1.
   */
  readonly flow: Float32Array;
  readonly index: Uint32Array;
  /** Where the water lands, for spray. */
  readonly splashes: ReadonlyArray<readonly [number, number, number]>;
}

/** Where a stream runs, as lateral offsets with finer rows where the water falls. */
interface Course {
  /** Distance down the road of the middle of the stream at offset `u`. */
  readonly path: (u: number) => number;
  readonly from: number;
  readonly to: number;
  readonly fine: (u: number) => boolean;
  /** Half width in metres at offset `u`, before it spreads on a fall. */
  readonly half: (u: number) => number;
  /** Extra clearance seaward, so water on a ragged face isn't swallowed by it. */
  readonly proud: number;
  /** A creek fans out and soaks away at its end; a cliff fall appears at its head. */
  readonly kind: 'creek' | 'spring';
  /** Offset where a cliff fall strikes the beach and throws up mist. */
  readonly foot?: number;
}

/** Water surface along a course, in chunk space based at `s0`. */
function ribbon(course: Course, s0: number): CreekData {
  const { path, from, to: end } = course;
  const offsets: number[] = [];
  for (let u = from; u < end;) {
    offsets.push(u);
    u += course.fine(u) ? FINE : STEP;
  }
  offsets.push(end);

  // The water lies on the triangles that are drawn, not on the ideal surface.
  const ground = createMeshGround(s0, 0);
  const rows = offsets.map((u) => {
    const s = path(u);
    return { u, s, y: Math.max(0.05, ground(s, u)) };
  });
  const position: number[] = [];
  const flow: number[] = [];
  const splashes: Array<readonly [number, number, number]> = [];
  const spring = course.kind === 'spring';
  const columns = spring ? SPRING_COLUMNS : COLUMNS;
  const drawnX = spring ? createMeshX(s0) : null;
  const across = (s: number, u: number): number =>
    (drawnX ? drawnX(s, u) : sceneX(s, u) + meshJut(s, u)) + course.proud;
  let along = 0;
  let wasFalling = false;
  rows.forEach((row, i) => {
    const before = rows[Math.max(0, i - 1)]!;
    const after = rows[Math.min(rows.length - 1, i + 1)]!;
    const drop = (before.y - after.y) / Math.max(0.1, after.u - before.u);
    const falling = clamp01(smoothstep(0.25, 0.9, drop));
    along += Math.hypot(row.u - before.u, row.y - before.y);
    const fading = spring ? 0 : smoothstep(end - FAN, end, row.u);
    // Falls spread into a wider curtain; the mouth fans out thinly over the sand.
    const half = spring ? course.half(row.u)
      : course.half(row.u) * (1 + 0.45 * noise1(row.u / 6.5, 79)) + falling * 0.8 + 2.4 * fading;
    for (const column of columns) {
      const s = row.s + column * half;
      // Hug the ground across the ribbon; a creek also arches slightly in the middle.
      const bed = spring ? ground(s, row.u) : Math.min(Math.max(row.y, ground(s, row.u)), row.y + 0.5);
      const arch = spring ? 0.16 : (1 - column * column) * (0.12 + falling * 0.55) - Math.abs(column) ** 6 * 0.16;
      const lift = (0.12 + arch) * (1 - 0.75 * fading);
      position.push(across(s, row.u), bed + lift, -(s - s0));
      flow.push(column + (spring ? SPRING_MARK : 0), along, fading > 0 ? -fading : falling);
    }
    if (!spring && wasFalling && falling < 0.35) splashes.push([across(row.s, row.u), row.y + 0.4, -(row.s - s0)]);
    if (falling > 0.7) wasFalling = true;
    else if (falling < 0.35) wasFalling = false;
  });

  if (course.foot !== undefined) {
    const s = path(course.foot);
    splashes.push([across(s, course.foot), ground(s, course.foot) + 0.2, -(s - s0)]);
  }

  const wide = columns.length;
  const index: number[] = [];
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < wide - 1; j++) {
      const a = i * wide + j;
      // Wound to face up: rows run towards +X, columns towards -Z.
      index.push(a, a + wide, a + 1, a + 1, a + wide, a + wide + 1);
    }
  }
  return {
    position: new Float32Array(position), flow: new Float32Array(flow), index: new Uint32Array(index), splashes,
  };
}

/** The last offset before the creek's beach drops away into the sea. */
function beachEdge(centre: number, s0: number): number {
  const ground = createMeshGround(s0, 0);
  const at = (u: number): number => ground(creekS(centre, u), u);
  const limit = SHOULDER + shoreline(centre) + 3;
  let u = 8;
  while (u + 1 < limit && at(u + 1) > 0.7 && at(u) - at(u + 1) < 0.3) u += 1;
  return u;
}

/** The creek crossing under the bridge centred at `centre`. */
export function creekData(centre: number, s0: number): CreekData {
  const end = beachEdge(centre, s0);
  return ribbon({
    path: (u) => creekS(centre, u), from: INLAND_END, to: end, half: () => 1.6, proud: 0, kind: 'creek',
    fine: (u) => (u > FALLS_TOP - 3 && u < FALLS_FOOT + 3) || u > end - FAN,
  }, s0);
}

export const FALL_SPACING = 1300;

/** Where in a stretch of coast a spring pours off the cliff into a cove, if anywhere. */
export function cliffFallInCell(cell: number): number | null {
  for (let s = cell * FALL_SPACING + 60; s < (cell + 1) * FALL_SPACING - 60; s += 30) {
    if (coveFactor(s) < 0.85 || canyonFactor(s) > 0) continue;
    if (siteInfluence(s, SHOULDER + coastShape(s).bluff, 2.5).weight === 0) return s;
  }
  return null;
}

/** Where the spring above the cliff fall at `at` rises, and where its water lands. */
export function cliffFallEnds(at: number): { head: number; foot: number } {
  const { bluff, cliff } = coastShape(at);
  const lip = SHOULDER + bluff;
  // It rises in the turf a little way back from the edge, clear of the barrier.
  return { head: Math.max(BARRIER_SEA + 1.5, lip - 3), foot: lip + cliff * BEACH_FOOT + 1 };
}

/** A fall from the lip of the cliff at `at` down to the beach, with its wet margins. */
export function cliffFallData(at: number, s0: number): CreekData {
  const { head, foot } = cliffFallEnds(at);
  const lip = SHOULDER + coastShape(at).bluff;
  return ribbon({
    path: (u) => at + Math.sin((u - lip) * 0.45) * 0.8,
    from: head, to: foot + 5,
    half: (u) => lerp(0.9, 4.6, clamp01((u - lip) / (foot - lip))),
    proud: 0.45, fine: () => true, kind: 'spring', foot,
  }, s0);
}
