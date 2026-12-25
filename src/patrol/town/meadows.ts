/** The open blocks behind the streets: where they are, and the groves that break them up. */
import { hash } from '../../core/noise';
import type { SegmentIndex, Town, Tree } from './layout';

/** Spacing of the grid the open ground is looked for on, and how far a spot must be from a road and from anything built, m. */
const GRID = 62;
const FROM_ROAD = 34;
const FROM_BUILT = 30;
/** Share of the open spots that get a grove; the rest stay meadow, with a clear way between. */
const GROVES = 0.62;

export interface Clump { readonly x: number; readonly z: number; readonly seed: number }

/** Open spots all over the town, a little off the grid so they do not line up. */
export function openGround(t: Pick<Town, 'nodes' | 'lots' | 'pads' | 'sites' | 'trees'>, roads: SegmentIndex): readonly Clump[] {
  const xs = t.nodes.map((n) => n.x), zs = t.nodes.map((n) => n.z);
  const cell = 80;
  const near = new Map<string, { x: number; z: number; r: number }[]>();
  const add = (x: number, z: number, r: number) => {
    const key = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    near.set(key, [...near.get(key) ?? [], { x, z, r }]);
  };
  for (const l of t.lots) add(l.x, l.z, Math.hypot(l.hw, l.hd) + l.yard);
  for (const p of [...t.pads, ...t.sites]) add(p.x, p.z, Math.hypot(p.hw, p.hd));
  for (const tree of t.trees) add(tree.x, tree.z, -12);
  const free = (x: number, z: number): boolean => {
    const i = Math.floor(x / cell), j = Math.floor(z / cell);
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) {
      for (const o of near.get(`${a},${b}`) ?? []) if (Math.hypot(o.x - x, o.z - z) < o.r + FROM_BUILT) return false;
    }
    return !roads.nearest(x, z, FROM_ROAD) || roads.nearest(x, z, FROM_ROAD)!.distance > FROM_ROAD;
  };
  const spots: Clump[] = [];
  let seed = 0;
  for (let gx = Math.min(...xs); gx < Math.max(...xs); gx += GRID) {
    for (let gz = Math.min(...zs); gz < Math.max(...zs); gz += GRID) {
      seed++;
      const x = gx + (hash(seed, 1) - 0.5) * GRID * 0.6, z = gz + (hash(seed, 2) - 0.5) * GRID * 0.6;
      if (free(x, z)) spots.push({ x, z, seed });
    }
  }
  return spots;
}

/** Three to eight trees round each chosen spot, far enough apart to drive between. */
export function groves(spots: readonly Clump[]): readonly Tree[] {
  return spots.filter((s) => hash(s.seed, 3) < GROVES).flatMap(({ x, z, seed }) => {
    const n = 3 + Math.floor(hash(seed, 4) * 6);
    const kind = hash(seed, 5) < 0.7 ? 0 : 1;
    return Array.from({ length: n }, (_, k): Tree => {
      const a = (k + hash(seed, 10 + k) * 0.6) / n * Math.PI * 2, r = k ? 7 + hash(seed, 30 + k) * 12 : 0;
      return { x: x + Math.cos(a) * r, z: z + Math.sin(a) * r, size: 6 + hash(seed, 50 + k) * 7, kind, wood: true };
    });
  });
}
