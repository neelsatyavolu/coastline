/** Polylines with arc length, and the geometry the town is built from. */

export interface Path {
  /** Flat x, z pairs. */
  readonly points: Float64Array;
  /** Arc length at each point. */
  readonly cum: Float64Array;
  readonly length: number;
}

export interface Sample {
  x: number; z: number;
  /** Unit tangent along the path. */
  tx: number; tz: number;
}

export function makePath(flat: readonly number[]): Path {
  const points = Float64Array.from(flat);
  const n = points.length / 2;
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    cum[i] = cum[i - 1]! + Math.hypot(points[2 * i]! - points[2 * i - 2]!, points[2 * i + 1]! - points[2 * i - 1]!);
  }
  return { points, cum, length: cum[n - 1]! };
}

/** Index of the segment containing arc length `s`. */
function segmentAt(path: Path, s: number): number {
  const { cum } = path;
  let lo = 0, hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid]! <= s) lo = mid; else hi = mid - 1;
  }
  return Math.max(0, lo);
}

export function sampleAt(path: Path, s: number, out: Sample = { x: 0, z: 0, tx: 0, tz: 1 }): Sample {
  const t = Math.min(Math.max(s, 0), path.length);
  const i = segmentAt(path, t);
  const p = path.points;
  const ax = p[2 * i]!, az = p[2 * i + 1]!, bx = p[2 * i + 2]!, bz = p[2 * i + 3]!;
  const span = path.cum[i + 1]! - path.cum[i]! || 1;
  const f = (t - path.cum[i]!) / span;
  out.x = ax + (bx - ax) * f;
  out.z = az + (bz - az) * f;
  out.tx = (bx - ax) / span;
  out.tz = (bz - az) / span;
  return out;
}

/** Heading in the game's convention (0 = -z, sin is +x) of a tangent. */
export const headingOf = (tx: number, tz: number): number => Math.atan2(tx, -tz);

/** Nearest point of segment `i`: arc length and signed offset, + to the right of travel. */
export function projectSegment(path: Path, i: number, x: number, z: number) {
  const p = path.points;
  const ax = p[2 * i]!, az = p[2 * i + 1]!, bx = p[2 * i + 2]!, bz = p[2 * i + 3]!;
  const dx = bx - ax, dz = bz - az;
  const span2 = dx * dx + dz * dz || 1;
  const f = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span2));
  const px = ax + dx * f, pz = az + dz * f;
  const span = Math.sqrt(span2);
  // Right of travel is (-tz, tx).
  const side = ((x - px) * -dz + (z - pz) * dx) / span;
  return { s: path.cum[i]! + f * span, distance: Math.hypot(x - px, z - pz), side };
}

/** Nearest point on the whole path, searching only near `hint` when given. */
export function project(path: Path, x: number, z: number, hint = -1, reach = 12) {
  const last = path.cum.length - 2;
  const from = hint < 0 ? 0 : Math.max(0, hint - reach);
  const to = hint < 0 ? last : Math.min(last, hint + reach);
  let best = { s: 0, distance: Infinity, side: 0 }, index = from;
  for (let i = from; i <= to; i++) {
    const r = projectSegment(path, i, x, z);
    if (r.distance < best.distance) { best = r; index = i; }
  }
  return { ...best, index };
}

export function bezier2(ax: number, az: number, cx: number, cz: number, bx: number, bz: number, step = 6): number[] {
  const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push(u * u * ax + 2 * u * t * cx + t * t * bx, u * u * az + 2 * u * t * cz + t * t * bz);
  }
  return out;
}

export function bezier3(
  ax: number, az: number, c1x: number, c1z: number, c2x: number, c2z: number, bx: number, bz: number, step = 6,
): number[] {
  const n = Math.max(2, Math.ceil((Math.hypot(c1x - ax, c1z - az) + Math.hypot(c2x - c1x, c2z - c1z)
    + Math.hypot(bx - c2x, bz - c2z)) / step));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    out.push(a * ax + b * c1x + c * c2x + d * bx, a * az + b * c1z + c * c2z + d * bz);
  }
  return out;
}

/** Cut a path at the given arc lengths, inserting the exact cut points. */
export function splitPath(path: Path, cuts: readonly number[]): number[][] {
  const sorted = [...cuts].sort((a, b) => a - b);
  const pieces: number[][] = [];
  let current: number[] = [path.points[0]!, path.points[1]!];
  let k = 0;
  const n = path.cum.length;
  for (let i = 1; i < n; i++) {
    while (k < sorted.length && sorted[k]! <= path.cum[i]!) {
      const p = sampleAt(path, sorted[k]!);
      current.push(p.x, p.z);
      pieces.push(current);
      current = [p.x, p.z];
      k++;
    }
    const x = path.points[2 * i]!, z = path.points[2 * i + 1]!;
    if (Math.hypot(x - current[current.length - 2]!, z - current[current.length - 1]!) > 0.5) current.push(x, z);
  }
  pieces.push(current);
  return pieces.filter((piece) => piece.length >= 4);
}

/**
 * Signed distance from a point to a rectangle placed like a three.js box: `hw` along
 * its local X, `hd` along local Z, turned by `yaw` about +Y. Returns the outward normal angle.
 */
export function rectDistance(x: number, z: number, cx: number, cz: number, hw: number, hd: number, yaw: number) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // Local X is (c, -s) in world x, z; local Z is (s, c).
  const dx = x - cx, dz = z - cz;
  const a = dx * c - dz * s;
  const b = dx * s + dz * c;
  const qa = Math.abs(a) - hw, qb = Math.abs(b) - hd;
  const oa = Math.max(qa, 0), ob = Math.max(qb, 0);
  const outside = Math.hypot(oa, ob);
  const distance = outside + Math.min(Math.max(qa, qb), 0);
  let na: number, nb: number;
  if (outside > 0) { na = oa * Math.sign(a); nb = ob * Math.sign(b); }
  else if (qa > qb) { na = Math.sign(a) || 1; nb = 0; }
  else { na = 0; nb = Math.sign(b) || 1; }
  const nx = na * c + nb * s, nz = -na * s + nb * c;
  return { distance, angle: Math.atan2(nz, nx) };
}

/** The yaw that turns a box's local +Z to face along (fx, fz). */
export const facing = (fx: number, fz: number): number => Math.atan2(fx, fz);
