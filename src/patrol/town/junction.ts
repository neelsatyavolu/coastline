/** The outline of a junction's paving, following the streets that meet there and rounding the corners between them. */
import { PROFILES, type Road, type TownNode } from './layout';
import { project, sampleAt } from './path';

/** Streets nearer to straight across than this sine have no corner between them. */
const STRAIGHT = 0.03;
const CORNER_STEPS = 5;
/** How far a mast or a sign stands from the edge of a street it does not belong to. */
const VERGE = 0.4;

/** Half the width of a street's asphalt. */
export const carriageway = (road: Road): number => (road.cls === 'highway' ? PROFILES[road.cls].walk : PROFILES[road.cls].kerb);

/**
 * Points round the junction, to be filled as a fan from its centre. Each street is taken `reach` metres out and
 * `half(road)` to either side; `round` is how far along both kerbs a corner's curve starts.
 */
export function junctionOutline(node: TownNode, roads: readonly Road[], half: (road: Road) => number, reach: number, round: number): [number, number][] {
  const arms = node.roads.map((id) => {
    const road = roads[id]!;
    const out = road.from === node.id;
    const at = Math.min(reach, road.path.length / 2);
    const p = sampleAt(road.path, out ? at : road.path.length - at);
    const sign = out ? 1 : -1;
    return { x: p.x, z: p.z, dx: p.tx * sign, dz: p.tz * sign, half: half(road), angle: Math.atan2(p.z - node.z, p.x - node.x) };
  }).sort((a, b) => a.angle - b.angle);
  const outline: [number, number][] = [];
  arms.forEach((a, i) => {
    const b = arms[(i + 1) % arms.length]!;
    // The near edge of each street on the side facing the other.
    const ax = a.x - a.dz * a.half, az = a.z + a.dx * a.half;
    const bx = b.x + b.dz * b.half, bz = b.z - b.dx * b.half;
    outline.push([a.x + a.dz * a.half, a.z - a.dx * a.half], [ax, az]);
    const cross = a.dx * b.dz - a.dz * b.dx;
    if (Math.abs(cross) < STRAIGHT) return;
    // Back along each edge to where they meet: inside the bend between two streets, or outside it.
    const back = ((bx - ax) * b.dz - (bz - az) * b.dx) / -cross, other = ((bx - ax) * a.dz - (bz - az) * a.dx) / -cross;
    if (back <= 0 || other <= 0 || Math.max(back, other) > reach * 2) return;
    const cx = ax - a.dx * back, cz = az - a.dz * back, r = Math.min(round, back, other);
    for (let k = 0; k <= CORNER_STEPS; k++) {
      const t = k / CORNER_STEPS, u = (1 - t) ** 2 * r, v = t ** 2 * r;
      outline.push([cx + a.dx * u + b.dx * v, cz + a.dz * u + b.dz * v]);
    }
  });
  return outline;
}

/**
 * The spot beside a street, `out` metres to the right of traffic arriving at a junction, for a mast or a sign: `inside`
 * metres past the line where the street ends, or as much further back as keeps it off the other streets.
 */
export function cornerSpot(node: TownNode, road: Road, roads: readonly Road[], out: number, inside: number) {
  const arriving = road.to === node.id;
  const others = node.roads.filter((id) => id !== road.id).map((id) => roads[id]!);
  const spot = (back: number) => {
    const s = arriving ? road.path.length - back : back;
    const p = sampleAt(road.path, Math.max(0, Math.min(road.path.length, s)));
    const tx = arriving ? p.tx : -p.tx, tz = arriving ? p.tz : -p.tz;
    return { x: p.x - tz * out, z: p.z + tx * out, tx, tz, rx: -tz, rz: tx, yaw: Math.atan2(-tx, -tz) };
  };
  const nearest = node.radius - inside;
  for (let back = nearest; back < Math.min(nearest + 30, road.path.length / 2); back += 0.5) {
    const a = spot(back);
    if (others.every((r) => project(r.path, a.x, a.z).distance > carriageway(r) + VERGE)) return a;
  }
  return spot(nearest);
}
