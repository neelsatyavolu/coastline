/** Traffic lights at every junction on a main road or highway, shared by the traffic and the scenery. */
import { hash } from '../../core/noise';
import { PROFILES, town } from './layout';

const CYCLE = 30;
/** Seconds of amber, then all-red, at the end of each green. */
export const AMBER = 3;
const CLEAR = 2;

/** The clock both the traffic and the lamps read. */
export const signalClock = { time: 0 };

const groups = new Map<number, Map<number, 0 | 1> | null>();

/** Which phase each approach belongs to: the highest-ranked through roads go first. Null if unsignalled. */
export function phases(nodeId: number): Map<number, 0 | 1> | null {
  if (groups.has(nodeId)) return groups.get(nodeId)!;
  const t = town();
  const node = t.nodes[nodeId]!;
  let result: Map<number, 0 | 1> | null = null;
  if (node.roads.length >= 3) {
    const ranks = node.roads.map((r) => PROFILES[t.roads[r]!.cls].rank);
    const top = Math.max(...ranks);
    if (top >= 1) {
      result = new Map();
      const major = ranks.filter((r) => r === top).length >= 2 ? top : -1;
      node.roads.forEach((r, i) => result!.set(r, ranks[i] === major || (major < 0 && ranks[i] === top) ? 0 : 1));
    }
  }
  groups.set(nodeId, result);
  return result;
}

/** 'green', 'amber' or 'red' for traffic arriving at `nodeId` along `roadId`. */
export function signal(nodeId: number, roadId: number, time = signalClock.time): 'green' | 'amber' | 'red' {
  const map = phases(nodeId);
  if (!map) return 'green';
  const highway = town().nodes[nodeId]!.roads.some((r) => town().roads[r]!.cls === 'highway');
  const first = highway ? 18 : 15;
  const t = ((time + hash(nodeId, 17) * CYCLE) % CYCLE + CYCLE) % CYCLE;
  const [start, end] = map.get(roadId) === 0 ? [0, first] : [first + CLEAR, CYCLE - CLEAR];
  if (t < start || t >= end) return 'red';
  return t >= end - AMBER ? 'amber' : 'green';
}
