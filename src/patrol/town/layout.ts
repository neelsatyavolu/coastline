/**
 * One fixed suburban town, about 5 km across, generated once from a seed: a highway
 * ring and a cross-town expressway, curving four-lane main roads between them, and
 * winding neighbourhood streets with cul-de-sacs, houses and strip malls.
 */
import { CIRCLE, RING } from './frontYard';
import { groves, openGround, type Clump } from './meadows';
import { smoothstep } from '../../core/math';
import { fbm2, randomStream } from '../../core/noise';
import {
  bezier2, bezier3, facing, makePath, project, projectSegment, rectDistance, sampleAt, splitPath, type Path,
} from './path';
import { withSites, type Site } from './sites';

export type RoadClass = 'highway' | 'arterial' | 'local';

export interface Profile {
  /** Lane centres to the right of the centreline, for one direction. */
  readonly lanes: readonly number[];
  /** Edge of the carriageway. */
  readonly kerb: number;
  /** How far out cars pull over for a siren: the kerb, or on the divided roads the edge line,
   * which leaves the shoulder clear for the chase. */
  readonly pullOver: number;
  /** Outer edge of the paved verge or sidewalk. */
  readonly walk: number;
  readonly speed: number;
  readonly rank: number;
}

export const PROFILES: Record<RoadClass, Profile> = {
  highway: { lanes: [1.9, 5.4, 8.9], kerb: 14.6, pullOver: 11.4, walk: 15.0, speed: 31, rank: 2 },
  arterial: { lanes: [1.9, 5.4], kerb: 8.2, pullOver: 8.2, walk: 11.4, speed: 20, rank: 1 },
  local: { lanes: [2.5], kerb: 5.2, pullOver: 5.2, walk: 7.4, speed: 13, rank: 0 },
};

/** How far the sidewalks stand above the road (m). */
export const KERB = 0.12;

export interface Road {
  readonly id: number;
  readonly cls: RoadClass;
  readonly path: Path;
  readonly from: number;
  readonly to: number;
  /** A street with a name sign, for the scenery. */
  readonly name: string;
}

export interface TownNode {
  readonly id: number;
  readonly x: number;
  readonly z: number;
  readonly roads: number[];
  /** Setback of each approach's stop line from the node. */
  radius: number;
}

export interface Lot {
  readonly kind: 'house' | 'mall';
  readonly x: number; readonly z: number;
  /** Half extents along the box's local X and Z. */
  readonly hw: number; readonly hd: number;
  readonly yaw: number;
  readonly height: number;
  readonly colour: number;
  readonly roof: number;
  readonly seed: number;
  /** Depth of the fenced back yard behind a house; 0 for none. */
  readonly yard: number;
  /** A house that backs onto a main road or highway, its front facing away. */
  readonly backs: boolean;
}

export interface Pad { readonly x: number; readonly z: number; readonly hw: number; readonly hd: number; readonly yaw: number }
export interface Tree {
  readonly x: number; readonly z: number; readonly size: number; readonly kind: 0 | 1;
  /** Part of a stand of woods away from the streets, drawn in full only close up. */
  readonly wood: boolean;
}
export interface Lamp { readonly x: number; readonly z: number; readonly yaw: number }
export interface Wall { readonly path: Path; readonly radius: number; readonly height: number; readonly kind: 'jersey' | 'sound' }

export interface Town {
  readonly roads: readonly Road[];
  readonly nodes: readonly TownNode[];
  readonly lots: readonly Lot[];
  /** Parking lots in front of the malls: paved and drivable. */
  readonly pads: readonly Pad[];
  readonly trees: readonly Tree[];
  /** Spots in the open blocks away from the streets. */
  readonly meadows: readonly Clump[];
  readonly lamps: readonly Lamp[];
  readonly walls: readonly Wall[];
  /** Landmarks, parks and vineyards beside the main roads. */
  readonly sites: readonly Site[];
}

/** Least room between a tree and the edge of any road, m. */
const EDGE_ROOM = 2.4;
const SEED = 20261213;
const SPACING = 870;
const SIZE = 7;
const Z0 = 435;
const HOUSE_COLOURS = [0xe8e0cf, 0xd9c9a8, 0xc7d0cf, 0xb9c4b0, 0xe9d7c0, 0xa9b6c2, 0xd8b59a, 0xf0ece2, 0x9fa59a];
const ROOF_COLOURS = [0x4a3f3a, 0x5b5f63, 0x6a4b3a, 0x3c4146, 0x7a5a48];
const MALL_COLOURS = [0xd8cdb8, 0xc9c2b6, 0xb7a58c, 0xd2c7ae];
const NAMES = ['Oak', 'Maple', 'Cedar', 'Willow', 'Birch', 'Aspen', 'Elm', 'Laurel', 'Sycamore', 'Magnolia',
  'Hawthorn', 'Juniper', 'Linden', 'Poplar', 'Alder', 'Chestnut'];
const SUFFIX = ['Dr', 'Ct', 'Ln', 'Way', 'Cir', 'Pl'];
const MAINS = ['Mission Blvd', 'Valley Pkwy', 'Foothill Rd', 'Lincoln Ave', 'Park Ave', 'Harbor Blvd', 'Grand Ave',
  'Ridge Rd', 'Sunset Blvd', 'Main St'];

/** A spatial hash of road segments for nearest-road queries during generation and play. */
export class SegmentIndex {
  private readonly cells = new Map<number, number[]>();
  /** With a `margin`, searches that reach no further than it look in one cell only. */
  constructor(private readonly paths: Path[], readonly cell = 40, readonly margin = 0) {}

  private key(i: number, j: number) { return (i + 4096) * 8192 + (j + 4096); }

  add(id: number) {
    const path = this.paths[id]!;
    const p = path.points, m = this.margin;
    for (let k = 0; k < path.cum.length - 1; k++) {
      const x0 = Math.min(p[2 * k]!, p[2 * k + 2]!) - m, x1 = Math.max(p[2 * k]!, p[2 * k + 2]!) + m;
      const z0 = Math.min(p[2 * k + 1]!, p[2 * k + 3]!) - m, z1 = Math.max(p[2 * k + 1]!, p[2 * k + 3]!) + m;
      for (let i = Math.floor(x0 / this.cell); i <= Math.floor(x1 / this.cell); i++) {
        for (let j = Math.floor(z0 / this.cell); j <= Math.floor(z1 / this.cell); j++) {
          const key = this.key(i, j);
          let list = this.cells.get(key);
          if (!list) this.cells.set(key, list = []);
          list.push(id, k);
        }
      }
    }
  }

  /** Nearest segment within roughly `reach` metres, or null. */
  nearest(x: number, z: number, reach = 40, skip = -1, only?: (road: number) => boolean) {
    const r = reach <= this.margin ? 0 : Math.ceil(reach / this.cell);
    const ci = Math.floor(x / this.cell), cj = Math.floor(z / this.cell);
    // Run many times a frame, so the search itself makes no objects.
    let road = -1, index = -1, best = Infinity;
    for (let i = ci - r; i <= ci + r; i++) {
      for (let j = cj - r; j <= cj + r; j++) {
        const list = this.cells.get(this.key(i, j));
        if (!list) continue;
        for (let n = 0; n < list.length; n += 2) {
          const id = list[n]!, k = list[n + 1]!;
          if (id === skip || (only && !only(id))) continue;
          const p = this.paths[id]!.points;
          const ax = p[2 * k]!, az = p[2 * k + 1]!;
          const dx = p[2 * k + 2]! - ax, dz = p[2 * k + 3]! - az;
          const f = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
          const ox = x - ax - dx * f, oz = z - az - dz * f;
          const d = ox * ox + oz * oz;
          if (d < best) { best = d; road = id; index = k; }
        }
      }
    }
    if (road < 0 || best > reach * reach) return null;
    return { road, index, ...projectSegment(this.paths[road]!, index, x, z) };
  }
}

interface Draft { cls: RoadClass; points: number[]; name: string; a: number; b: number }

function lattice(random: () => number) {
  const nodes: ({ x: number; z: number } | null)[][] = [];
  for (let i = 0; i < SIZE; i++) {
    nodes.push([]);
    for (let j = 0; j < SIZE; j++) {
      const corner = (i === 0 || i === SIZE - 1) && (j === 0 || j === SIZE - 1);
      const ring = i === 0 || i === SIZE - 1 || j === 0 || j === SIZE - 1;
      let jx = (random() - 0.5) * 220, jz = (random() - 0.5) * 220;
      // The start road runs straight north up the middle column.
      if (i === 3) jx = 0;
      if (ring && (i === 0 || i === SIZE - 1)) { jx = 0; jz *= 0.6; }
      if (ring && (j === 0 || j === SIZE - 1)) { jz = 0; jx *= 0.6; }
      if (i === 3 && (j === 2 || j === 3)) jz = 0;
      nodes[i]!.push(corner ? null : { x: (i - 3) * SPACING + jx, z: (j - 3) * SPACING + Z0 + jz });
    }
  }
  return nodes;
}

export function buildTown(seed = SEED): Town {
  const random = randomStream(seed);
  const grid = lattice(random);
  const pointIds = new Map<string, number>();
  const points: { x: number; z: number }[] = [];
  const pointId = (x: number, z: number) => {
    const key = `${Math.round(x * 10)},${Math.round(z * 10)}`;
    let id = pointIds.get(key);
    if (id === undefined) { id = points.length; points.push({ x, z }); pointIds.set(key, id); }
    return id;
  };

  // 1. The lattice of highways and main roads.
  interface Edge { cls: RoadClass; points: number[]; a: [number, number]; b: [number, number]; name: string; removed: boolean }
  const edges = new Map<string, Edge>();
  const edgeKey = (a: [number, number], b: [number, number]) => `${a[0]},${a[1]}-${b[0]},${b[1]}`;
  const at = (i: number, j: number) => grid[i]?.[j] ?? null;
  const onRing = (i: number, j: number) => i === 0 || i === SIZE - 1 || j === 0 || j === SIZE - 1;
  for (let i = 0; i < SIZE; i++) {
    for (let j = 0; j < SIZE; j++) {
      const p = at(i, j);
      if (!p) continue;
      for (const [di, dj] of [[1, 0], [0, 1]] as const) {
        const q = at(i + di, j + dj);
        if (!q) continue;
        const ringEdge = onRing(i, j) && onRing(i + di, j + dj) && (di ? j === 0 || j === SIZE - 1 : i === 0 || i === SIZE - 1);
        const highway = ringEdge || (dj === 0 && j === 3);
        const straight = (dj === 1 && i === 3) || ringEdge;
        const bulge = straight ? 0 : (random() - 0.5) * (highway ? 100 : 150);
        const mx = (p.x + q.x) / 2, mz = (p.z + q.z) / 2;
        const len = Math.hypot(q.x - p.x, q.z - p.z);
        const nx = -(q.z - p.z) / len, nz = (q.x - p.x) / len;
        const name = highway ? (j === 3 && dj === 0 ? 'Crosstown Expy' : 'Beltway')
          : MAINS[(dj ? i : j + 4) % MAINS.length]!;
        edges.set(edgeKey([i, j], [i + di, j + dj]), {
          cls: highway ? 'highway' : 'arterial', name, removed: false,
          points: bezier2(p.x, p.z, mx + nx * bulge, mz + nz * bulge, q.x, q.z, 6), a: [i, j], b: [i + di, j + dj],
        });
      }
    }
  }
  // Rounded ring corners bypass the missing corner nodes.
  const last = SIZE - 1;
  for (const [ci, cj, a, b] of [
    [0, 0, [1, 0], [0, 1]], [last, 0, [last - 1, 0], [last, 1]], [0, last, [0, last - 1], [1, last]],
    [last, last, [last, last - 1], [last - 1, last]],
  ] as [number, number, [number, number], [number, number]][]) {
    const p = at(...a)!, q = at(...b)!;
    const cx = (ci - 3) * SPACING, cz = (cj - 3) * SPACING + Z0;
    edges.set(edgeKey(a, b), { cls: 'highway', name: 'Beltway', removed: false, points: bezier2(p.x, p.z, cx, cz, q.x, q.z, 6), a, b });
  }
  // Knock out a few interior links so the main roads are not a perfect lattice.
  const degree = new Map<string, number>();
  for (const e of edges.values()) for (const n of [e.a, e.b]) degree.set(String(n), (degree.get(String(n)) ?? 0) + 1);
  for (const e of edges.values()) {
    if (e.cls !== 'arterial' || e.a[0] === 3 && e.b[0] === 3 || onRing(...e.a) || onRing(...e.b)) continue;
    if (random() > 0.16 || degree.get(String(e.a))! <= 3 || degree.get(String(e.b))! <= 3) continue;
    e.removed = true;
    degree.set(String(e.a), degree.get(String(e.a))! - 1);
    degree.set(String(e.b), degree.get(String(e.b))! - 1);
  }
  const side = (a: [number, number], b: [number, number]) => {
    const e = edges.get(edgeKey(a, b));
    return e && !e.removed && e.cls === 'arterial' ? e : null;
  };

  // 2. A collector street through each block, meeting the main roads at their midpoints.
  const attach = new Set<Edge>();
  const collectors: { points: number[]; ends: [Edge, Edge] }[] = [];
  const parks: { x: number; z: number; r: number }[] = [];
  for (let ci = 0; ci < SIZE - 1; ci++) {
    for (let cj = 0; cj < SIZE - 1; cj++) {
      const centre = [at(ci, cj), at(ci + 1, cj), at(ci + 1, cj + 1), at(ci, cj + 1)].filter((p) => p);
      const cx = centre.reduce((t, p) => t + p!.x, 0) / centre.length;
      const cz = centre.reduce((t, p) => t + p!.z, 0) / centre.length;
      if (centre.length < 4) { parks.push({ x: cx, z: cz, r: 380 }); continue; }
      const S = side([ci, cj], [ci + 1, cj]), N = side([ci, cj + 1], [ci + 1, cj + 1]);
      const W = side([ci, cj], [ci, cj + 1]), E = side([ci + 1, cj], [ci + 1, cj + 1]);
      // Keep the start road clear of junctions in front of the speed watch.
      const Wok = W && !(ci === 3 && cj === 2) ? W : null;
      const Eok = E && !(ci === 2 && cj === 2) ? E : null;
      const pairs: [Edge | null, Edge | null][] = random() < 0.5 ? [[Wok, Eok], [S, N]] : [[S, N], [Wok, Eok]];
      pairs.push([S, Eok], [Eok, N], [N, Wok], [Wok, S]);
      const pick = pairs.find(([a, b]) => a && b);
      if (!pick) { parks.push({ x: cx, z: cz, r: 300 }); continue; }
      const [e1, e2] = pick as [Edge, Edge];
      attach.add(e1).add(e2);
      const a = sampleAt(makePath(e1.points), makePath(e1.points).length / 2);
      const b = sampleAt(makePath(e2.points), makePath(e2.points).length / 2);
      const span = Math.hypot(b.x - a.x, b.z - a.z);
      const k = span * 0.4;
      const toward = (p: { x: number; z: number }) => {
        const d = Math.hypot(cx - p.x, cz - p.z);
        return [(cx - p.x) / d, (cz - p.z) / d] as const;
      };
      const [ax, az] = toward(a), [bx, bz] = toward(b);
      const wobble = () => (random() - 0.5) * 220;
      collectors.push({
        ends: [e1, e2],
        points: bezier3(a.x, a.z, a.x + ax * k + wobble(), a.z + az * k + wobble(),
          b.x + bx * k + wobble(), b.z + bz * k + wobble(), b.x, b.z, 6),
      });
    }
  }

  // 3. Split the main roads where collectors join, and assemble the drafts.
  const drafts: Draft[] = [];
  for (const e of edges.values()) {
    if (e.removed) continue;
    const pa = at(...e.a)!, pb = at(...e.b)!;
    const a = pointId(pa.x, pa.z), b = pointId(pb.x, pb.z);
    if (!attach.has(e)) { drafts.push({ cls: e.cls, points: e.points, name: e.name, a, b }); continue; }
    const path = makePath(e.points);
    const [first, second] = splitPath(path, [path.length / 2]);
    const mid = sampleAt(path, path.length / 2);
    const m = pointId(mid.x, mid.z);
    drafts.push({ cls: e.cls, points: first!, name: e.name, a, b: m }, { cls: e.cls, points: second!, name: e.name, a: m, b });
  }

  // 4. Cul-de-sacs off each collector, kept clear of every other street.
  const index = new SegmentIndex([], 40);
  const indexed: Path[] = [];
  const indexPath = (path: Path) => {
    (index as unknown as { paths: Path[] }).paths.push(path);
    indexed.push(path);
    index.add(indexed.length - 1);
  };
  for (const d of drafts) indexPath(makePath(d.points));
  for (const c of collectors) indexPath(makePath(c.points));
  const baseCount = drafts.length;
  let nameIndex = 0;
  const localName = () => `${NAMES[nameIndex % NAMES.length]} ${SUFFIX[Math.floor(nameIndex++ / NAMES.length) % SUFFIX.length]}`;
  const clearOf = (pts: number[], from: number, own: number, gap: number) => {
    for (let i = 2 * from; i < pts.length; i += 2) {
      const hit = index.nearest(pts[i]!, pts[i + 1]!, gap + 1, own);
      if (hit && hit.distance < gap) return false;
    }
    return true;
  };
  for (let ci = 0; ci < collectors.length; ci++) {
    const c = collectors[ci]!;
    const path = makePath(c.points);
    const own = baseCount + ci;
    const cuts: number[] = [];
    const branches: number[][] = [];
    const count = 4 + Math.floor(random() * 4);
    for (let k = 0; k < count; k++) {
      const s = path.length * (0.12 + 0.76 * (k + 0.2 + random() * 0.6) / count);
      if (cuts.some((t) => Math.abs(t - s) < 55)) continue;
      const p = sampleAt(path, s);
      let made = false;
      // A street off one side, and often a second off the other to make a crossroads.
      for (const turn of random() < 0.5 ? [-1, 1] : [1, -1]) {
        if (made && random() < 0.4) break;
        const rx = -p.tz * turn, rz = p.tx * turn;
        for (const scale of [1, 0.7, 0.45]) {
          const length = (170 + random() * 170) * scale;
          const bend = (random() - 0.5) * 110 * scale;
          const pts = bezier2(p.x, p.z, p.x + rx * length * 0.55 + p.tx * bend, p.z + rz * length * 0.55 + p.tz * bend,
            p.x + rx * length + p.tx * bend * 1.4, p.z + rz * length + p.tz * bend * 1.4, 6);
          if (length < 60 || !clearOf(pts, 5, own, 46)) continue;
          if (!made) cuts.push(s);
          made = true;
          branches.push(pts);
          indexPath(makePath(pts));
          break;
        }
      }
    }
    const name = localName();
    const pieces = splitPath(path, cuts);
    for (const piece of pieces) {
      const a = pointId(piece[0]!, piece[1]!), b = pointId(piece[piece.length - 2]!, piece[piece.length - 1]!);
      drafts.push({ cls: 'local', points: piece, name, a, b });
    }
    for (const pts of branches) {
      drafts.push({ cls: 'local', points: pts, name: localName(), a: pointId(pts[0]!, pts[1]!),
        b: pointId(pts[pts.length - 2]!, pts[pts.length - 1]!) });
    }
  }

  // 5. The graph.
  const nodes: TownNode[] = points.map((p, id) => ({ id, x: p.x, z: p.z, roads: [], radius: 0 }));
  const roads: Road[] = drafts.map((d, id) => {
    nodes[d.a]!.roads.push(id);
    nodes[d.b]!.roads.push(id);
    return { id, cls: d.cls, path: makePath(d.points), from: d.a, to: d.b, name: d.name };
  });
  for (const n of nodes) {
    if (n.roads.length < 2) { n.radius = 0; continue; }
    // Stop lines sit outside the widest crossing carriageway.
    const widths = n.roads.map((r) => PROFILES[roads[r]!.cls].kerb).sort((a, b) => b - a);
    n.radius = (n.roads.length === 2 ? 0 : widths[0]! + 2.5);
  }

  const roadIndex = new SegmentIndex(roads.map((r) => r.path), 40, 30);
  roads.forEach((r) => roadIndex.add(r.id));
  const nearRoad = (x: number, z: number, margin: number) => {
    const hit = roadIndex.nearest(x, z, 30);
    return hit !== null && hit.distance < PROFILES[roads[hit.road]!.cls].walk + margin;
  };
  const nearNode = (x: number, z: number, r: number) => nodes.some((n) => n.roads.length > 1 && Math.hypot(n.x - x, n.z - z) < r);

  // 6. Houses, malls, trees and lamps, on a coarse occupancy grid so nothing overlaps.
  const taken = new Set<number>();
  /** Only the buildings, for fitting back yards round them. */
  const built = new Set<number>();
  const cellKey = (x: number, z: number) => (Math.floor(x / 3) + 8192) * 16384 + Math.floor(z / 3) + 8192;
  const footprint = (x: number, z: number, hw: number, hd: number, yaw: number, grow: number, mark: boolean,
    cells = taken) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const keys: number[] = [];
    for (let a = -hw - grow; a <= hw + grow; a += 2) {
      for (let b = -hd - grow; b <= hd + grow; b += 2) {
        const px = x + a * c + b * s, pz = z - a * s + b * c;
        const key = cellKey(px, pz);
        if (!mark && cells.has(key)) return false;
        keys.push(key);
      }
    }
    if (mark) for (const k of keys) cells.add(k);
    return true;
  };
  const cornersClear = (x: number, z: number, hw: number, hd: number, yaw: number, margin: number) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (const [a, b] of [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1], [0, 1], [0, -1], [1, 0], [-1, 0]] as const) {
      const px = x + a * hw * c + b * hd * s, pz = z - a * hw * s + b * hd * c;
      if (nearRoad(px, pz, margin)) return false;
    }
    return true;
  };
  const lots: Lot[] = [];
  const pads: Pad[] = [];
  const trees: Tree[] = [];
  const lamps: Lamp[] = [];
  const place = (lot: Omit<Lot, 'seed' | 'yard' | 'backs'>, margin = 2.5) => {
    if (!cornersClear(lot.x, lot.z, lot.hw, lot.hd, lot.yaw, margin)) return false;
    if (!footprint(lot.x, lot.z, lot.hw, lot.hd, lot.yaw, 2, false)) return false;
    footprint(lot.x, lot.z, lot.hw, lot.hd, lot.yaw, 2, true);
    footprint(lot.x, lot.z, lot.hw, lot.hd, lot.yaw, 0, true, built);
    lots.push({ ...lot, seed: Math.floor(random() * 1e9), yard: 0, backs: false });
    return true;
  };
  const plant = (x: number, z: number, size: number, wood = false) => {
    // Keep the verges round the start open, where the menu's camera circles the cruiser.
    if (Math.abs(x) < 45 && z > -START_S - 220 && z < -START_S + 160) return;
    if (nearRoad(x, z, 1.2) || !footprint(x, z, 0.5, 0.5, 0, 0, false)) return;
    footprint(x, z, 0.5, 0.5, 0, 0, true);
    trees.push({ x, z, size, kind: random() < 0.7 ? 0 : 1, wood });
  };

  // Strip malls first: they need the most room.
  for (const road of roads) {
    if (road.cls !== 'arterial' || road.path.length < 260) continue;
    const prof = PROFILES.arterial;
    for (const sideSign of [-1, 1]) {
      if (random() > 0.32) continue;
      const length = Math.min(170, road.path.length - 140) * (0.6 + random() * 0.4);
      const s = road.path.length / 2 + (random() - 0.5) * (road.path.length - 140 - length) * 0.8;
      const p = sampleAt(road.path, s);
      const rx = -p.tz * sideSign, rz = p.tx * sideSign;
      const yaw = facing(-rx, -rz);
      const lotDepth = 34, depth = 26;
      const bx = p.x + rx * (prof.walk + lotDepth + depth / 2), bz = p.z + rz * (prof.walk + lotDepth + depth / 2);
      const px = p.x + rx * (prof.walk + lotDepth / 2), pz = p.z + rz * (prof.walk + lotDepth / 2);
      if (!cornersClear(px, pz, length / 2, lotDepth / 2 - 1.5, yaw, -0.5)) continue;
      if (!footprint(px, pz, length / 2, lotDepth / 2, yaw, 0, false)) continue;
      if (place({ kind: 'mall', x: bx, z: bz, hw: length / 2, hd: depth / 2, yaw, height: 6.5 + random() * 2.5,
        colour: MALL_COLOURS[Math.floor(random() * MALL_COLOURS.length)]!, roof: 0x8d8a84 }, 3)) {
        footprint(px, pz, length / 2, lotDepth / 2, yaw, 0, true);
        pads.push({ x: px, z: pz, hw: length / 2, hd: lotDepth / 2, yaw });
      }
    }
  }

  for (const road of roads) {
    const prof = PROFILES[road.cls];
    const node = (id: number) => nodes[id]!;
    const deadEnd = node(road.to).roads.length === 1;
    if (road.cls === 'local') {
      for (const sideSign of [-1, 1]) {
        let s = 20 + random() * 6;
        while (s < road.path.length - (deadEnd ? 12 : 20)) {
          const p = sampleAt(road.path, s);
          const rx = -p.tz * sideSign, rz = p.tx * sideSign;
          const hw = 6 + random() * 2.5, hd = 5 + random() * 1.5, lawn = 5 + random() * 4;
          const out = prof.walk + lawn + hd;
          const x = p.x + rx * out, z = p.z + rz * out;
          const stories = random() < 0.35 ? 2 : 1;
          if (place({ kind: 'house', x, z, hw, hd, yaw: facing(-rx, -rz), height: stories * 3 + 0.4,
            colour: HOUSE_COLOURS[Math.floor(random() * HOUSE_COLOURS.length)]!,
            roof: ROOF_COLOURS[Math.floor(random() * ROOF_COLOURS.length)]! })) {
            if (random() < 0.55) plant(p.x + rx * (prof.walk + 2 + random() * 2) + p.tx * hw * 0.7,
              p.z + rz * (prof.walk + 2 + random() * 2) + p.tz * hw * 0.7, 6 + random() * 4);
            if (random() < 0.6) plant(x + rx * (hd + 6 + random() * 6), z + rz * (hd + 6 + random() * 6), 7 + random() * 5);
          }
          s += hw * 2 + 3 + random() * 3;
        }
      }
      if (deadEnd) {
        const end = sampleAt(road.path, road.path.length);
        for (const angle of [-1.1, 0, 1.1]) {
          const c = Math.cos(angle), sn = Math.sin(angle);
          const dx = end.tx * c - end.tz * sn, dz = end.tx * sn + end.tz * c;
          const hw = 6.5, hd = 5.5, out = 13 + 6 + hd;
          place({ kind: 'house', x: end.x + dx * out, z: end.z + dz * out, hw, hd, yaw: facing(-dx, -dz),
            height: 3.4, colour: HOUSE_COLOURS[Math.floor(random() * HOUSE_COLOURS.length)]!,
            roof: ROOF_COLOURS[Math.floor(random() * ROOF_COLOURS.length)]! });
        }
      }
    } else {
      // Street trees and lamps along the main roads, and lamps in the highway median.
      for (let s = 15; s < road.path.length - 15; s += 26 + random() * 10) {
        const p = sampleAt(road.path, s);
        for (const sideSign of [-1, 1]) {
          const rx = -p.tz * sideSign, rz = p.tx * sideSign;
          if (road.cls === 'arterial') plant(p.x + rx * (prof.walk + 3), p.z + rz * (prof.walk + 3), 7 + random() * 4);
        }
      }
      for (let s = 25; s < road.path.length - 25; s += road.cls === 'highway' ? 70 : 48) {
        const p = sampleAt(road.path, s);
        if (nearNode(p.x, p.z, 24)) continue;
        if (road.cls === 'highway') lamps.push({ x: p.x, z: p.z, yaw: Math.atan2(p.tx, -p.tz) });
        else for (const sideSign of [-1, 1]) {
          const rx = -p.tz * sideSign, rz = p.tx * sideSign;
          lamps.push({ x: p.x + rx * (prof.kerb + 0.7), z: p.z + rz * (prof.kerb + 0.7), yaw: Math.atan2(-rx, -rz) });
        }
      }
    }
  }
  // Parks in the blocks without streets, and stray trees in the larger gaps.
  for (const park of parks) {
    for (let k = 0; k < 140; k++) {
      const a = random() * Math.PI * 2, r = Math.sqrt(random()) * park.r;
      plant(park.x + Math.cos(a) * r, park.z + Math.sin(a) * r, 7 + random() * 6);
    }
  }
  // Added last, so that everything above, which the suspect's routes depend on, stays put.
  // A fenced back yard behind each house, as deep as the room allows: trees may stand in it.
  const yardFits = (l: Omit<Lot, 'seed' | 'yard' | 'backs'>, d: number) => {
    const fx = Math.sin(l.yaw), fz = Math.cos(l.yaw);
    const mid = l.hd + 2 + (d - 2) / 2;
    const x = l.x - fx * mid, z = l.z - fz * mid;
    return cornersClear(x, z, l.hw + 1.2, (d - 2) / 2, l.yaw, 0.6) && footprint(x, z, l.hw, (d - 2) / 2, l.yaw, 0, false, built);
  };
  const yardFor = (l: Omit<Lot, 'seed' | 'yard' | 'backs'>, want: number) =>
    [want, want * 0.75, want * 0.5].find((d) => d >= 4 && yardFits(l, d)) ?? 0;
  for (let i = 0; i < lots.length; i++) {
    const l = lots[i]!;
    if (l.kind === 'house') lots[i] = { ...l, yard: yardFor(l, 8 + random() * 4) };
  }
  // Houses backing onto the main roads and highways, behind their back-yard fences.
  for (const road of roads) {
    if (road.cls === 'local') continue;
    const prof = PROFILES[road.cls];
    for (const sideSign of [-1, 1]) {
      let s = 30 + random() * 10;
      while (s < road.path.length - 30) {
        const p = sampleAt(road.path, s);
        const rx = -p.tz * sideSign, rz = p.tx * sideSign;
        const hw = 6 + random() * 2.5, hd = 5 + random() * 1.5, yard = 9 + random() * 3;
        const out = prof.walk + 4.5 + yard + hd;
        const lot = { kind: 'house' as const, x: p.x + rx * out, z: p.z + rz * out, hw, hd, yaw: facing(rx, rz),
          height: (random() < 0.45 ? 2 : 1) * 3 + 0.4,
          colour: HOUSE_COLOURS[Math.floor(random() * HOUSE_COLOURS.length)]!,
          roof: ROOF_COLOURS[Math.floor(random() * ROOF_COLOURS.length)]! };
        const atStart = Math.abs(lot.x) < 60 && lot.z > -START_S - 220 && lot.z < -START_S + 160;
        if (!atStart && yardFits(lot, yard) && place(lot)) lots[lots.length - 1] = { ...lots[lots.length - 1]!, yard, backs: true };
        s += hw * 2 + 2 + random() * 2;
      }
    }
  }
  // Stands of woods in the open ground left between the neighbourhoods.
  for (let x = -3000; x <= 3000; x += 17) {
    for (let z = -3000 + Z0; z <= 3000 + Z0; z += 17) {
      const density = fbm2(x / 420, z / 420, 3, 77);
      if (density < 0.12 || random() > (density - 0.12) * 5) continue;
      const px = x + (random() - 0.5) * 14, pz = z + (random() - 0.5) * 14;
      if (roadIndex.nearest(px, pz, 22)) continue;
      plant(px, pz, 8 + random() * 7, true);
    }
  }

  // 7. Highway walls: sound walls on the outside and a jersey barrier in the median,
  // open at every junction, including where two highways meet.
  const walls: Wall[] = [];
  for (const road of roads) {
    if (road.cls !== 'highway') continue;
    const gaps = [road.from, road.to].map((id) => {
      const n = nodes[id]!;
      return n.roads.length > 2 ? n.radius + 14 : 0;
    });
    for (const offset of [-15.6, 0, 15.6]) {
      const pts: number[] = [];
      for (let s = gaps[0]!; s <= road.path.length - gaps[1]! + 0.01; s += 6) {
        const p = sampleAt(road.path, Math.min(s, road.path.length - gaps[1]!));
        pts.push(p.x - p.tz * offset, p.z + p.tx * offset);
      }
      if (pts.length >= 4) {
        walls.push(offset === 0 ? { path: makePath(pts), radius: 0.35, height: 0.85, kind: 'jersey' }
          : { path: makePath(pts), radius: 0.3, height: 3.6, kind: 'sound' });
      }
    }
  }
  // At a corner, a tree beside one road can stand against the edge of the other, where cars pass at speed.
  const kerbsides = new SegmentIndex(roads.map((r) => r.path), 40, 30);
  roads.forEach((r) => kerbsides.add(r.id));
  const ends = nodes.filter((n) => n.roads.length === 1);
  const widest = Math.max(...Object.values(PROFILES).map((p) => p.walk)) + EDGE_ROOM;
  const clear = trees.filter((tree) => {
    if (ends.some((n) => Math.hypot(n.x - tree.x, n.z - tree.z) < RING + 0.5)) return false;
    const hit = kerbsides.nearest(tree.x, tree.z, 30);
    // When even the nearest road is this far off, so are the ones it meets.
    return !hit || hit.distance >= widest || !roads.some((r) => (r.from === roads[hit.road]!.from || r.from === roads[hit.road]!.to
      || r.to === roads[hit.road]!.from || r.to === roads[hit.road]!.to)
      && project(r.path, tree.x, tree.z).distance < PROFILES[r.cls].walk + EDGE_ROOM);
  });
  const finished = withSites({ roads, nodes, lots: offStreet(lots, roads, kerbsides, ends), pads: offStreet(pads, roads, kerbsides, ends), trees: clear, meadows: [], lamps, walls });
  const meadows = openGround(finished, kerbsides);
  return { ...finished, meadows, trees: [...finished.trees, ...groves(meadows)] };
}

/** The buildings or lots no street runs under: a long mall can pass the check of its corners and still have one. */
function offStreet<T extends Pad>(rects: readonly T[], roads: readonly Road[], streets: SegmentIndex, ends: readonly TownNode[]): T[] {
  return rects.filter((r) => {
    const size = Math.hypot(r.hw, r.hd);
    if (ends.some((n) => Math.hypot(n.x - r.x, n.z - r.z) < size + CIRCLE
      && rectDistance(n.x, n.z, r.x, r.z, r.hw, r.hd, r.yaw).distance < CIRCLE)) return false;
    // Most are houses with no street anywhere near enough to run under them.
    if (!streets.nearest(r.x, r.z, size + 12)) return true;
    const c = Math.cos(r.yaw), s = Math.sin(r.yaw);
    // Points closer together than a street is wide.
    const across = Math.ceil(r.hw * 2 / 6), deep = Math.ceil(r.hd * 2 / 6);
    for (let i = 0; i <= across; i++) {
      for (let k = 0; k <= deep; k++) {
        const a = r.hw * (2 * i / across - 1), b = r.hd * (2 * k / deep - 1);
        const hit = streets.nearest(r.x + a * c + b * s, r.z - a * s + b * c, 12);
        if (hit && hit.distance < PROFILES[roads[hit.road]!.cls].kerb) return false;
      }
    }
    return true;
  });
}

let built: Town | null = null;
/** The town, generated on first use. */
export function town(): Town {
  return built ??= buildTown();
}

/**
 * How much of its full height a sidewalk has at distance `s` along a road, 0 to 1. It ramps
 * down to the road at each crossing, where the corners are level for wheelchairs, and at the
 * paved ring round a cul-de-sac.
 */
export function kerbShare(t: Town, road: Road, s: number): number {
  if (road.cls === 'highway') return 0;
  const ends = [[road.from, s], [road.to, road.path.length - s]] as const;
  return ends.reduce((share, [id, along]) => {
    const node = t.nodes[id]!;
    if (node.roads.length === 2) return share;
    const flat = node.roads.length === 1 ? 15.6 : node.radius + 4;
    return Math.min(share, smoothstep(flat, flat + RAMP, along));
  }, 1);
}
/** Length of a sidewalk's ramp down to a crossing. */
export const RAMP = 3;

/** Where the patrol starts: on the straight middle column, heading north. */
export const START_S = 100;
export { project };
