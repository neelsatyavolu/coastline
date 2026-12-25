/** The way to a point in the town along its streets, for the map and the turn sign. */
import { wrapAngle } from '../../core/math';
import { nearestRoad, nearestStreet } from './ground';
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

/** How far off the streets a car can be and still be shown the way, m. */
const REACH = 480;

/** What turning round in the street is worth in metres. The divided roads cannot be turned round on at all. */
const TURN_ROUND = 160;

interface End { readonly x: number; readonly z: number; readonly heading?: number }

/** 1 or -1 for the way a heading runs along a road. */
function way(road: Road, s: number, heading: number): number {
  const p = sampleAt(road.path, s);
  return Math.sin(heading) * p.tx - Math.cos(heading) * p.tz >= 0 ? 1 : -1;
}

/** Further from the middle of a road than this, a car has to drive to it first, m. */
const OFF_ROAD = 25;

/** Shortest way by road, or null when either end is far from any street. A heading at either end
 * says which way that car faces, and so which side of a divided road it is on. */
export function routeTo(from: End, to: End): Route | null {
  const closest = nearestRoad(from.x, from.z, REACH), there = nearestRoad(to.x, to.z, REACH);
  const here = closest && closest.distance > OFF_ROAD ? nearestStreet(from.x, from.z, REACH) ?? closest : closest;
  if (!here || !there) return null;
  const route = alongRoads(from, to, here, there);
  if (!route || here.distance < OFF_ROAD) return route;
  return {
    points: [from.x, from.z, ...route.points], length: route.length + here.distance,
    turn: route.turn && { ...route.turn, distance: route.turn.distance + here.distance },
  };
}

type Hit = NonNullable<ReturnType<typeof nearestRoad>>;

function alongRoads(from: End, to: End, here: Hit, there: Hit): Route | null {
  const t = town();
  const start = t.roads[here.road]!, goal = t.roads[there.road]!;
  const penalty = (road: Road) => (road.cls === 'highway' ? 1e5 : TURN_ROUND);
  const facing = from.heading === undefined ? 0 : way(start, here.s, from.heading);
  const theirs = to.heading === undefined || goal.cls !== 'highway' ? 0 : way(goal, there.s, to.heading);
  const direct = Math.sign(there.s - here.s) || 1;
  // On a divided road only with both cars on this side of the median, the way ahead of them or close by.
  const across = !!facing && !!theirs && facing !== theirs;
  if (start === goal && (start.cls !== 'highway' || (!across && (!facing || facing === direct || Math.abs(there.s - here.s) < 60)))) return { points: stretch(start, here.s, there.s), length: Math.abs(there.s - here.s), turn: null };

  const cost = t.nodes.map(() => Infinity);
  const via: (Road | null)[] = t.nodes.map(() => null);
  const open = new Set<number>([start.from, start.to]);
  cost[start.from] = here.s + (facing === 1 ? penalty(start) : 0);
  cost[start.to] = Math.min(cost[start.to]!, start.path.length - here.s + (facing === -1 ? penalty(start) : 0));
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
  const viaFrom = cost[goal.from]! + there.s + (theirs === -1 ? penalty(goal) : 0);
  const viaTo = cost[goal.to]! + goal.path.length - there.s + (theirs === 1 ? penalty(goal) : 0);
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
  return {
    points: legs.flatMap((leg) => stretch(leg.road, leg.from, leg.to)),
    length: legs.reduce((sum, leg) => sum + Math.abs(leg.to - leg.from), 0), turn,
  };
}

/** What the maps draw over the streets; set by the patrol as it works the way out. */
export const mapGuide: { route: readonly number[] } = { route: [] };
