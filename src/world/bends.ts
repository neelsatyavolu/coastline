/**
 * Sharp bends: now and then the road throws in an out-and-back S, far tighter
 * than its own wander. Each section is added to `roadX`: the slope eases from 0
 * to +m over L metres, swings to -m over the next 2L, and returns to 0 over the
 * last L, so the road ends up where it would have been. Because the road is a
 * function of distance forward, a hairpin cannot happen.
 *
 * Each section sits somewhere in a window of its own 2,500 m cell, clear of the
 * bridges, at the spot where the road's own bends leave its radius closest to
 * what the S alone would give.
 */
import { clamp } from '../core/math';
import { hash } from '../core/noise';
import { BRIDGE_SPACING, bridgeInCell, bridgeReach } from './bridges';
import { baseRoadX, roadCurvature } from './road';

export type BendGrade = 'tight' | 'severe';

export interface Bend {
  readonly start: number;
  readonly end: number;
  /** Which way the first turn goes: +1 towards +x, -1 towards -x. */
  readonly entry: -1 | 1;
  readonly grade: BendGrade;
  /** Advisory speed at the tightest point, mph. */
  readonly mph: number;
}

/** Peak slope `m` and ease length `L` of each grade. */
export const BEND_GRADES: Readonly<Record<BendGrade, { readonly m: number; readonly L: number }>> = {
  tight: { m: 0.7, L: 75 },
  severe: { m: 1.0, L: 80 },
};

/**
 * Radius placement aims for: about what the S gives on its own (smootherstep
 * eases peak at 1.875 m / L). The road's own bends add to or take from it.
 */
const TARGET_RADIUS: Readonly<Record<BendGrade, number>> = { tight: 57, severe: 43 };
/** Never tighter than this, leaving room under the 38 m limit for the curvature estimate. */
const MIN_RADIUS = 41;

/** One section per cell, starting somewhere in the first WINDOW metres of it. */
export const BEND_SPACING = 2500;
const WINDOW = 1000;
const CANDIDATE_STEP = 10;
const FIRST_BEND = 1200;
/** Clear road kept between a section and the stretch that counts as a bridge. */
const BRIDGE_CLEAR = 150;
/** One lane each way this far before and after every section. */
export const LANE_MARGIN = 150;
/** Placement rejects spots where the road would swing or wander further than this. */
const MAX_HEADING = 1.0;
const MAX_X = 190;

/** The braking a warning allows for, and the time to react, in m/s² and s. */
export const WARNING_DECEL = 8;
const REACTION = 2.5;
const MIN_WARNING = 250;
const MPH = 0.44704;
/** Sideways grip `safeSpeed` allows round a bend, m/s². */
const CORNER_GRIP = 9.5;
const TOP_SPEED = 150;

interface Shape {
  readonly start: number;
  readonly entry: -1 | 1;
  readonly grade: BendGrade;
}

/** Integral of smootherstep from 0 to x, for x in [0, 1]. */
const eased = (x: number): number => x * x * x * x * (x * (x - 3) + 2.5);

/** Sideways offset `t` metres into an S of peak slope m and ease length L. */
function sOffset(t: number, m: number, L: number): number {
  if (t <= 0 || t >= 4 * L) return 0;
  if (t < L) return m * L * eased(t / L);
  if (t < 3 * L) return m * L * 0.5 + m * (t - L) - 4 * m * L * eased((t - L) / (2 * L));
  return m * L * 0.5 - m * (t - 3 * L) + m * L * eased((t - 3 * L) / L);
}

const gradeOf = (cell: number): BendGrade => (hash(cell, 1201) < 0.5 ? 'severe' : 'tight');

function clearOfBridges(from: number, to: number): boolean {
  for (let c = Math.floor(from / BRIDGE_SPACING) - 1; c <= Math.floor(to / BRIDGE_SPACING) + 1; c++) {
    const bridge = bridgeInCell(c);
    const reach = bridgeReach(bridge) + BRIDGE_CLEAR;
    if (to > bridge.centre - reach && from < bridge.centre + reach) return false;
  }
  return true;
}

/**
 * The tightest radius the road would have with an S starting at `start`, or 0
 * when the spot breaks a limit. `base` holds the road's own x every half metre
 * from `origin`.
 */
function score(base: Float64Array, origin: number, start: number, entry: number, m: number, L: number): number {
  const x = (s: number): number => base[Math.round((s - origin) * 2)]! + entry * sOffset(s - start, m, L);
  const heading = (s: number): number => Math.atan(x(s + 0.5) - x(s - 0.5));
  let tightest = 0;
  for (let s = start - 12; s <= start + 4 * L + 12; s += 2) {
    const slope = x(s + 0.5) - x(s - 0.5);
    if (Math.abs(Math.atan(slope)) > MAX_HEADING || Math.abs(x(s)) > MAX_X) return 0;
    const k = Math.abs((heading(s + 3) - heading(s - 3)) / (6 * Math.hypot(1, slope)));
    tightest = Math.max(tightest, k);
  }
  return 1 / Math.max(tightest, 1e-6);
}

function placeShape(cell: number): Shape | null {
  const grade = gradeOf(cell);
  const { m, L } = BEND_GRADES[grade];
  const origin = cell * BEND_SPACING - 20;
  const base = new Float64Array(Math.ceil((WINDOW + 4 * L + 40) * 2) + 1);
  for (let i = 0; i < base.length; i++) base[i] = baseRoadX(origin + i / 2);
  let best: Shape | null = null;
  let bestMiss = Infinity;
  for (let offset = 0; offset <= WINDOW; offset += CANDIDATE_STEP) {
    const start = cell * BEND_SPACING + offset;
    if (start < FIRST_BEND || !clearOfBridges(start - LANE_MARGIN, start + 4 * L + LANE_MARGIN)) continue;
    // The road bulges the way it first turns, so turning towards x = 0 keeps it near the middle.
    const entry = base[Math.round((start + 2 * L - origin) * 2)]! > 0 ? -1 : 1;
    const radius = score(base, origin, start, entry, m, L);
    // Closest to the grade's own radius wins, so a severe bend stays severe.
    const miss = radius < MIN_RADIUS ? Infinity : Math.abs(radius - TARGET_RADIUS[grade]);
    if (miss < bestMiss) {
      bestMiss = miss;
      best = { start, entry, grade };
    }
  }
  return best;
}

const shapes = new Map<number, Shape | null>();
const shapeInCell = (cell: number): Shape | null => {
  let shape = shapes.get(cell);
  if (shape === undefined) {
    shape = placeShape(cell);
    shapes.set(cell, shape);
  }
  return shape;
};

/** Added to the road's x; 0 outside a section. */
export function bendOffset(s: number): number {
  const shape = shapeInCell(Math.floor(s / BEND_SPACING));
  if (!shape) return 0;
  const { m, L } = BEND_GRADES[shape.grade];
  const offset = sOffset(s - shape.start, m, L);
  return offset === 0 ? 0 : shape.entry * offset;
}

/** Comfortable speed round the tightest part of the next 90 m, in mph, rounded to 5. */
export function advisorySpeed(s: number): number {
  let tightest = 0;
  for (let d = 0; d <= 90; d += 6) tightest = Math.max(tightest, Math.abs(roadCurvature(s + d)));
  const mph = Math.sqrt(2.1 / Math.max(tightest, 1e-4)) * 2.237;
  return clamp(Math.round(mph / 5) * 5, 20, 45);
}

const bends = new Map<number, Bend | null>();

/** The section in a cell, if it has one. */
export function bendInCell(cell: number): Bend | null {
  let bend = bends.get(cell);
  if (bend !== undefined) return bend;
  const shape = shapeInCell(cell);
  bend = null;
  if (shape) {
    const end = shape.start + 4 * BEND_GRADES[shape.grade].L;
    let apex = shape.start;
    let tightest = 0;
    for (let s = shape.start; s <= end; s += 2) {
      const k = Math.abs(roadCurvature(s));
      if (k > tightest) [tightest, apex] = [k, s];
    }
    bend = { ...shape, end, mph: advisorySpeed(apex) };
  }
  bends.set(cell, bend);
  return bend;
}

/** Sections that start in `[from, to)`, in order. */
export function bendsBetween(from: number, to: number): readonly Bend[] {
  const out: Bend[] = [];
  for (let cell = Math.floor(from / BEND_SPACING); cell * BEND_SPACING < to; cell++) {
    const bend = bendInCell(cell);
    if (bend && bend.start >= from && bend.start < to) out.push(bend);
  }
  return out;
}

/** The section the car at `s` is in, or else the next one up the road. */
export function nextBend(s: number): Bend | null {
  const first = Math.floor(s / BEND_SPACING);
  for (let cell = first; cell <= first + 8; cell++) {
    const bend = bendInCell(cell);
    if (bend && bend.end > s) return bend;
  }
  return null;
}

/**
 * Distance travelling `dir` (+1 up the road, -1 down it) to the near end of
 * the next section, or Infinity beyond `range` or inside one.
 */
export function bendApproach(s: number, dir: 1 | -1, range: number): number {
  for (let cell = Math.floor((s - range) / BEND_SPACING); cell * BEND_SPACING <= s + range; cell++) {
    const bend = bendInCell(cell);
    if (!bend) continue;
    const distance = dir > 0 ? bend.start - s : s - bend.end;
    if (distance >= 0 && distance <= range) return distance;
  }
  return Infinity;
}

/** Whether any section lies within `range` metres of `s`, in either direction. */
export function bendNear(s: number, range: number): boolean {
  const first = Math.floor((s - range) / BEND_SPACING) - 1;
  for (let cell = first; cell * BEND_SPACING <= s + range; cell++) {
    const bend = bendInCell(cell);
    if (bend && bend.end > s - range && bend.start < s + range) return true;
  }
  return false;
}

/**
 * How far ahead to warn of a bend with advisory `mph` at `speed` m/s: room to
 * brake to the advisory at WARNING_DECEL after REACTION seconds, and never under 250 m.
 */
export function warningDistance(speed: number, mph: number): number {
  const v = mph * MPH;
  return Math.max(MIN_WARNING, (speed * speed - v * v) / (2 * WARNING_DECEL) + speed * REACTION);
}

/**
 * The fastest a car at `s` heading `dir` can go and still brake at `decel`
 * m/s² to a comfortable speed for every bend ahead. Looks as far as that
 * braking needs.
 */
export function safeSpeed(s: number, dir: 1 | -1, decel: number): number {
  let limit = TOP_SPEED;
  for (let d = 0; 2 * decel * d < limit * limit; d += 4) {
    const k = Math.abs(roadCurvature(s + dir * d));
    limit = Math.min(limit, Math.sqrt(CORNER_GRIP / Math.max(k, 1e-4) + 2 * decel * d));
  }
  return limit;
}
