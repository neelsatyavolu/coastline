/** The way to a point in the town along its streets, for the map and the turn sign. */
import { wrapAngle } from '../../core/math';
import { nearestRoad } from './ground';
import { town, type Road } from './layout';
import { headingOf, sampleAt } from './path';

export interface Turn { readonly side: 'left' | 'right' | 'straight'; readonly distance: number; readonly street: string }
export interface Route {
  /** Flat x, z pairs from here to there. */
  readonly points: readonly number[];
  readonly length: number;
  readonly turn: Turn | null;
}

/** The points of a road between two arc lengths, in that order. */
function stretch(road: Road, from: number, to: number): number[] {
  const out: number[] = [];
  const steps = Math.max(1, Math.ceil(Math.abs(to - from) / 12));
  for (let i = 0; i <= steps; i++) {
    const p = sampleAt(road.path, from + (to - from) * i / steps);
    out.push(p.x, p.z);
  }
  return out;
}

const headingAt = (road: Road, s: number, dir: number): number => {
  const p = sampleAt(road.path, s);
  return headingOf(p.tx * dir, p.tz * dir);
};

/** Shortest way by road, or null when either end is far from any street. */
export function routeTo(x: number, z: number, tx: number, tz: number): Route | null {
  const t = town();
  const here = nearestRoad(x, z, 120), there = nearestRoad(tx, tz, 120);
  if (!here || !there) return null;
  const start = t.roads[here.road]!, goal = t.roads[there.road]!;
  if (start === goal) return { points: stretch(start, here.s, there.s), length: Math.abs(there.s - here.s), turn: null };

  const cost = t.nodes.map(() => Infinity);
  const via: (Road | null)[] = t.nodes.map(() => null);
  const open = new Set<number>([start.from, start.to]);
  cost[start.from] = here.s;
  cost[start.to] = Math.min(cost[start.to]!, start.path.length - here.s);
  while (open.size) {
    let at = -1;
    for (const n of open) if (at < 0 || cost[n]! < cost[at]!) at = n;
    open.delete(at);
    for (const id of t.nodes[at]!.roads) {
      const road = t.roads[id]!;
      const far = road.from === at ? road.to : road.from;
      const next = cost[at]! + road.path.length;
      if (next >= cost[far]!) continue;
      cost[far] = next;
      via[far] = road;
      open.add(far);
    }
  }
  const viaFrom = cost[goal.from]! + there.s, viaTo = cost[goal.to]! + goal.path.length - there.s;
  if (!Number.isFinite(Math.min(viaFrom, viaTo))) return null;
  let node = viaFrom <= viaTo ? goal.from : goal.to;
  const legs: { road: Road; from: number; to: number }[] = [
    { road: goal, from: node === goal.from ? 0 : goal.path.length, to: there.s },
  ];
  for (let road = via[node]; road; road = via[node]) {
    const forward = road.to === node;
    legs.unshift({ road, from: forward ? 0 : road.path.length, to: forward ? road.path.length : 0 });
    node = forward ? road.from : road.to;
  }
  legs.unshift({ road: start, from: here.s, to: node === start.from ? 0 : start.path.length });

  // The first junction where the way bends off the street we are on.
  let turn: Turn | null = null;
  let gone = 0;
  for (let i = 0; i + 1 < legs.length && !turn; i++) {
    const a = legs[i]!, b = legs[i + 1]!;
    gone += Math.abs(a.to - a.from);
    const angle = wrapAngle(headingAt(b.road, b.from, Math.sign(b.to - b.from) || 1)
      - headingAt(a.road, a.to, Math.sign(a.to - a.from) || 1));
    if (Math.abs(angle) > 0.45) turn = { side: angle > 0 ? 'right' : 'left', distance: gone, street: b.road.name };
  }
  return { points: legs.flatMap((leg) => stretch(leg.road, leg.from, leg.to)), length: Math.min(viaFrom, viaTo), turn };
}

/** What the maps draw over the streets; set by the patrol as it works the way out. */
export const mapGuide: { route: readonly number[] } = { route: [] };
