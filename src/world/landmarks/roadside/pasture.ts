/** Fenced grazing beside the road wherever a ranch lies behind it. */
import { randomStream } from '../../../core/noise';
import { CHUNK_LENGTH } from '../../chunkTypes';
import { siteInCell, type Site } from '../../sites';
import { cutHeight, onBridge } from '../../terrain';
import { townWeight } from '../../towns';

/** Length of one stretch of wire fence, along the road. */
export const FENCE_LENGTH = 4;
export const FENCE_U = -9.9;
const REACH = 150;
/** Cut faces, creeks and towns interrupt the grazing. */
const open = (s: number): boolean => s > 0 && !onBridge(s) && cutHeight(s) < 0.8 && townWeight(s) === 0;

export interface Grazer {
  readonly kind: 'cow' | 'horse' | 'sheep';
  readonly s: number;
  readonly u: number;
  readonly yaw: number;
  readonly scale: number;
}

const ranchesNear = (from: number, to: number): Site[] => {
  const out: Site[] = [];
  for (let cell = Math.floor((from - REACH) / 620) - 1; cell <= Math.floor((to + REACH) / 620) + 1; cell++) {
    const site = siteInCell(cell);
    if (site.kind === 'ranch' && site.s + REACH >= from && site.s - REACH < to) out.push(site);
  }
  return out;
};

/** Starting distances of the fence stretches in a chunk. */
export function fenceBetween(from: number, to: number): number[] {
  const ranches = ranchesNear(from, to);
  const out: number[] = [];
  for (let s = Math.ceil(from / FENCE_LENGTH) * FENCE_LENGTH; s < to && ranches.length; s += FENCE_LENGTH) {
    const near = ranches.some((r) => Math.abs(s - r.s) < REACH
      // The ranch track needs its gap.
      && Math.abs(s - r.s - 1) > 7);
    if (near && open(s) && open(s + FENCE_LENGTH)) out.push(s);
  }
  return out;
}

export function grazersIn(index: number): Grazer[] {
  const from = index * CHUNK_LENGTH;
  const ranches = ranchesNear(from, from + CHUNK_LENGTH);
  if (ranches.length === 0) return [];
  const random = randomStream(index * 619 + 11);
  const out: Grazer[] = [];
  for (let i = 0; i < 14; i++) {
    const s = from + random() * CHUNK_LENGTH;
    const u = -(13.5 + random() * 24);
    const roll = random();
    const yaw = random() * Math.PI * 2;
    const grow = 0.9 + random() * 0.18;
    const kind = roll < 0.55 ? 'cow' : roll < 0.68 ? 'horse' : 'sheep';
    const fits = ranches.some((r) => Math.abs(s - r.s) < REACH - 12 && Math.hypot(s - r.s, u - r.u) > r.radius + 4);
    const crowded = out.some((g) => Math.hypot(g.s - s, g.u - u) < 3.5);
    if (fits && !crowded && open(s) && open(s - 6) && open(s + 6)) {
      out.push({ kind, s, u, yaw, scale: grow * (kind === 'sheep' ? 0.58 : kind === 'horse' ? 1.05 : 1) });
    }
  }
  return out;
}
