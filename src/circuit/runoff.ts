/**
 * What lies between the kerbs and the walls. On the outside of the slowest
 * corners, where a car that gets it wrong arrives fast, it is a gravel trap
 * that slows it hard; on the outside of the other corners it is paved, painted
 * run-off that lets a driver rejoin; everywhere else, grass. Pure.
 */
import type { Track } from './track';

export type Runoff = 'grass' | 'paved' | 'gravel';

export interface RunoffMap {
  /** At each sample, the right side and the left side. */
  readonly right: readonly Runoff[];
  readonly left: readonly Runoff[];
}

/** Corners sharper than these, 1/m, get paved and gravel run-off on their outside. */
const PAVED_BEND = 1 / 140;
const GRAVEL_BEND = 1 / 48;
/** Run-off starts this far before a corner, m, and runs on past it for longer. */
const BEFORE = 40;
const AFTER = 90;

const cache = new WeakMap<Track, RunoffMap>();

export function runoffMap(track: Track): RunoffMap {
  const known = cache.get(track);
  if (known) return known;
  const n = track.count;
  const spacing = track.length / n;
  const before = Math.round(BEFORE / spacing);
  const after = Math.round(AFTER / spacing);
  const right: Runoff[] = new Array<Runoff>(n).fill('grass');
  const left: Runoff[] = new Array<Runoff>(n).fill('grass');
  const rank = { grass: 0, paved: 1, gravel: 2 } as const;
  const mark = (side: Runoff[], i: number, kind: Runoff): void => {
    const k = ((i % n) + n) % n;
    if (rank[kind] > rank[side[k]!]) side[k] = kind;
  };
  for (let i = 0; i < n; i++) {
    const k = track.curvature[i]!;
    const bend = Math.abs(k);
    if (bend < PAVED_BEND) continue;
    const kind: Runoff = bend > GRAVEL_BEND ? 'gravel' : 'paved';
    // A right-hand bend (k > 0) throws a car out to the left.
    const outside = k > 0 ? left : right;
    for (let d = -before; d <= after; d++) mark(outside, i + d, kind);
  }
  const map = { right, left };
  cache.set(track, map);
  return map;
}

/** The run-off at sample `i` on the side of offset `u`. */
export const runoffAt = (map: RunoffMap, i: number, u: number): Runoff => (u >= 0 ? map.right : map.left)[i]!;
