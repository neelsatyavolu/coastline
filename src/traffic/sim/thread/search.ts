/**
 * Finds a way across the road and through traffic for a given pace: every offset
 * and sideways speed the car could have at each moment is tried, and the cheapest
 * way that touches nothing is kept.
 */
import { TICK, TICKS } from './forecast';

/** Spacing of the offsets tried, metres, and how many there are either side of where the car is. */
export const CELL_U = 0.175;
const SIDE = 100;
export const CELLS = 2 * SIDE + 1;
/** Sideways speeds tried, in steps of SPEED_STEP either way from none. */
const SPEED_STEP = (2 * CELL_U) / TICK;
const FASTEST = 4;
const SPEEDS = 2 * FASTEST + 1;
/** Most steps the sideways speed changes by in one tick. */
const JERK = 2;
/** Sideways speed as a share of the speed along the road that the car may have. */
const STEEPEST = 0.2;
const MOVING = 0.05;
const TURNING = 0.09;
/** What each tick spent where a vehicle will be costs when there is no way round it. */
const THROUGH = 6;

export const WALL = 1;
export const VEHICLE = 2;

export interface Field {
  /** Offset of the middle cell. */
  readonly origin: number;
  /** For each tick, whether a cell is free (0), beyond a barrier (WALL) or taken by a vehicle (VEHICLE). */
  readonly taken: Uint8Array;
  /** For each tick, what being in a cell costs. */
  readonly cost: Float32Array;
  /** What ending the plan in a cell costs. */
  readonly last: Float32Array;
}

export const createField = (): { taken: Uint8Array; cost: Float32Array; last: Float32Array } => ({
  taken: new Uint8Array(TICKS * CELLS), cost: new Float32Array(TICKS * CELLS), last: new Float32Array(CELLS),
});

export interface Way {
  readonly cost: number;
  /** Ticks got through before something was in the way; TICKS if nothing was. */
  readonly reach: number;
  /** The cell at each moment, now first. */
  readonly cells: Int16Array;
}

const STATES = CELLS * SPEEDS;
let here = new Float32Array(STATES);
let there = new Float32Array(STATES);
const from = new Int32Array(TICKS * STATES);
const counts = new Int32Array(CELLS + 1);

/**
 * `across` is the sideways speed now, `v` the pace at each moment, `bend` the
 * sideways acceleration the road's own curve takes at each, and `most` how much
 * there is in all. `forced` finds the way that touches the least when none is clear.
 */
export function search(field: Field, across: number, v: Float64Array, bend: Float64Array, most: number, forced = false): Way {
  here.fill(Infinity);
  const start = Math.max(-FASTEST, Math.min(FASTEST, Math.round(across / SPEED_STEP)));
  here[SIDE * SPEEDS + start + FASTEST] = 0;
  let low = SIDE;
  let high = SIDE;
  let reach = 0;
  for (let i = 0; i < TICKS; i++) {
    there.fill(Infinity);
    const row = i * CELLS;
    for (let c = 0; c < CELLS; c++) counts[c + 1] = counts[c]! + (forced ? +(field.taken[row + c]! === WALL) : field.taken[row + c]!);
    const fastest = Math.max(1, Math.min(FASTEST, Math.floor((v[i]! * STEEPEST) / SPEED_STEP)));
    let nextLow = CELLS;
    let nextHigh = -1;
    for (let c = low; c <= high; c++) {
      for (let k = -FASTEST; k <= FASTEST; k++) {
        const state = c * SPEEDS + k + FASTEST;
        const cost = here[state]!;
        if (cost === Infinity) continue;
        for (let j = -JERK; j <= JERK; j++) {
          const next = k + j;
          if (next < -FASTEST || next > FASTEST || (Math.abs(next) > fastest && Math.abs(next) >= Math.abs(k))) continue;
          const turning = (j * SPEED_STEP) / TICK;
          // More than the tyres have is only spent on straightening up.
          if (j !== 0 && Math.abs(bend[i]! + turning) > most && Math.abs(bend[i]! + turning) > Math.abs(bend[i]!)) continue;
          const to = c + k + next;
          if (to < 0 || to >= CELLS) continue;
          const a = Math.min(c, to);
          const b = Math.max(c, to);
          if (counts[b + 1]! - counts[a]! > 0) continue;
          const total = cost + (forced && field.taken[row + to]! === VEHICLE ? THROUGH : 0) + field.cost[row + to]! + (MOVING * next * next + TURNING * j * j) * 0.3
            + (i === TICKS - 1 ? field.last[to]! + 0.12 * next * next : 0);
          const target = to * SPEEDS + next + FASTEST;
          if (total < there[target]!) {
            there[target] = total;
            from[i * STATES + target] = state;
            if (to < nextLow) nextLow = to;
            if (to > nextHigh) nextHigh = to;
          }
        }
      }
    }
    if (nextHigh < 0) break;
    [here, there] = [there, here];
    low = nextLow;
    high = nextHigh;
    reach = i + 1;
  }
  let best = Infinity;
  let state = SIDE * SPEEDS + start + FASTEST;
  if (reach > 0) for (let n = low * SPEEDS; n < (high + 1) * SPEEDS; n++) if (here[n]! < best) [best, state] = [here[n]!, n];
  const cells = new Int16Array(TICKS + 1);
  for (let i = reach; i > 0; i--) {
    cells[i] = Math.floor(state / SPEEDS);
    state = from[(i - 1) * STATES + state]!;
  }
  cells[0] = SIDE;
  for (let i = reach + 1; i <= TICKS; i++) cells[i] = cells[reach]!;
  return { cost: best, reach, cells };
}
