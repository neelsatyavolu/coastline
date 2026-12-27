/** Turns a way found on the grid into a line a car can follow: evenly curved, and still inside its gaps. */
import type { Line } from '../../../car/pathFollow';
import { TICK, TICKS } from './forecast';
import { CELLS, CELL_U, WALL, type Field, type Way } from './search';

const PASSES = 120;
/** How firmly the line is held to the way found, against how evenly it curves. */
const HOLD = 0.012;

/** The clear offsets either side of the way at moment `i`. */
function room(field: Field, way: Way, i: number): [number, number] {
  let low = way.cells[i]!;
  let high = low;
  const at = (c: number): number =>
    Math.max(i > 0 ? field.taken[(i - 1) * CELLS + c]! : 0, i < TICKS ? field.taken[i * CELLS + c]! : 0);
  // Where the way itself goes through something, only the barriers hold it.
  const most = at(low);
  const free = (c: number): boolean => c >= 0 && c < CELLS && at(c) <= most && at(c) !== WALL;
  while (free(low - 1)) low--;
  while (free(high + 1)) high++;
  const middle = (CELLS - 1) / 2;
  return [field.origin + (low - middle) * CELL_U, field.origin + (high - middle) * CELL_U];
}

/** Offsets at each moment, starting where the car is and as it is moving. `home` is where it would rather be. */
export function smooth(field: Field, way: Way, u: number, across: number, home: (i: number, near: number) => number): Float64Array {
  const x = new Float64Array(TICKS + 1);
  const wanted = new Float64Array(TICKS + 1);
  const lows = new Float64Array(TICKS + 1);
  const highs = new Float64Array(TICKS + 1);
  const middle = (CELLS - 1) / 2;
  for (let i = 0; i <= TICKS; i++) {
    x[i] = field.origin + (way.cells[i]! - middle) * CELL_U;
    [lows[i], highs[i]] = room(field, way, i);
    wanted[i] = Math.max(lows[i]!, Math.min(highs[i]!, home(i, x[i]!)));
  }
  x[0] = u;
  // Where it would have been a moment ago, moving as it is.
  const before = u - across * TICK;
  for (let pass = 0; pass < PASSES; pass++) {
    for (let i = 1; i <= TICKS; i++) {
      // Each point is moved to where the second differences it is part of are least.
      let sum = HOLD * wanted[i]!;
      let weight = HOLD;
      sum += 2 * x[i - 1]! - (i > 1 ? x[i - 2]! : before);
      weight += 1;
      if (i < TICKS) {
        sum += 2 * (x[i - 1]! + x[i + 1]!);
        weight += 4;
      }
      if (i < TICKS - 1) {
        sum += 2 * x[i + 1]! - x[i + 2]!;
        weight += 1;
      }
      const best = sum / weight;
      x[i] = Math.max(lows[i]!, Math.min(highs[i]!, x[i]! + 1.3 * (best - x[i]!)));
    }
  }
  return x;
}

/** The curve through the points `u` at distances `s`, leaving the first at `slope`. */
export function curveThrough(s: Float64Array, u: Float64Array, slope: number): Line {
  // Points a stopped car never reaches are left out.
  let n = 1;
  while (n < s.length && s[n]! - s[n - 1]! > 0.4) n++;
  const m = new Float64Array(n);
  if (n > 1) {
    const c = new Float64Array(n);
    const d = new Float64Array(n);
    const h0 = s[1]! - s[0]!;
    c[0] = 0.5;
    d[0] = (3 / h0) * ((u[1]! - u[0]!) / h0 - slope);
    for (let i = 1; i < n; i++) {
      const a = s[i]! - s[i - 1]!;
      if (i === n - 1) {
        // Straight on past the end.
        m[i] = 0;
        break;
      }
      const b = s[i + 1]! - s[i]!;
      const right = 6 * ((u[i + 1]! - u[i]!) / b - (u[i]! - u[i - 1]!) / a);
      const p = 2 * (a + b) - a * c[i - 1]!;
      c[i] = b / p;
      d[i] = (right - a * d[i - 1]!) / p;
    }
    for (let i = n - 2; i >= 0; i--) m[i] = d[i]! - c[i]! * m[i + 1]!;
  }
  let last = 0;
  return (at) => {
    if (n < 2 || at <= s[0]!) return u[0]! + slope * Math.max(-20, at - s[0]!);
    if (at >= s[n - 1]!) return u[n - 1]!;
    while (last > 0 && at < s[last]!) last--;
    while (last < n - 2 && at > s[last + 1]!) last++;
    const h = s[last + 1]! - s[last]!;
    const a = (s[last + 1]! - at) / h;
    const b = 1 - a;
    return a * u[last]! + b * u[last + 1]! + (((a * a * a - a) * m[last]! + (b * b * b - b) * m[last + 1]!) * h * h) / 6;
  };
}
