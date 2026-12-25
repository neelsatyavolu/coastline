/**
 * What a car can hit in the town and what it drives on. Only buildings, highway
 * walls, parked cars and tree trunks are solid; kerbs, sidewalks, lawns and parking lots are not.
 */
import type { Ground } from '../../car/physics';
import { smoothstep } from '../../core/math';
import { KERB, kerbShare, PROFILES, SegmentIndex, town, type Town } from './layout';
import { ENTRANCE, entrancesOf } from './entrances';
import { parkedCars } from './parked';
import { projectSegment, rectDistance } from './path';

export const TOWN_HEIGHT = 30;
/** Clearance reported when nothing solid is near. */
const OPEN = 14;
const CELL = 24;
/** A little more than the furthest a parking lot stands from the sidewalk. */
const WAY_IN = 2;

type Shape =
  | { kind: 'rect'; x: number; z: number; hw: number; hd: number; yaw: number; tall?: boolean }
  | { kind: 'wall'; wall: number; index: number; radius: number }
  | { kind: 'circle'; x: number; z: number; r: number };

interface Index {
  readonly town: Town;
  readonly cells: Map<number, Shape[]>;
  readonly roads: SegmentIndex;
  /** The same roads in small cells, for the height under every wheel. */
  readonly kerbs: SegmentIndex;
}

/** Further from a road's centre line than any sidewalk reaches (highways have none). */
const KERB_REACH = 14;

const key = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);

let built: Index | null = null;
function index(): Index {
  if (built) return built;
  const t = town();
  const cells = new Map<number, Shape[]>();
  const add = (shape: Shape, x0: number, z0: number, x1: number, z1: number) => {
    for (let i = Math.floor((x0 - OPEN) / CELL); i <= Math.floor((x1 + OPEN) / CELL); i++) {
      for (let j = Math.floor((z0 - OPEN) / CELL); j <= Math.floor((z1 + OPEN) / CELL); j++) {
        const k = key(i, j);
        let list = cells.get(k);
        if (!list) cells.set(k, list = []);
        list.push(shape);
      }
    }
  };
  for (const lot of t.lots) {
    const r = Math.hypot(lot.hw, lot.hd);
    add({ kind: 'rect', x: lot.x, z: lot.z, hw: lot.hw, hd: lot.hd, yaw: lot.yaw, tall: true }, lot.x - r, lot.z - r, lot.x + r, lot.z + r);
  }
  t.walls.forEach((wall, w) => {
    const p = wall.path.points;
    for (let i = 0; i < wall.path.cum.length - 1; i++) {
      add({ kind: 'wall', wall: w, index: i, radius: wall.radius }, Math.min(p[2 * i]!, p[2 * i + 2]!),
        Math.min(p[2 * i + 1]!, p[2 * i + 3]!), Math.max(p[2 * i]!, p[2 * i + 2]!), Math.max(p[2 * i + 1]!, p[2 * i + 3]!));
    }
  });
  for (const box of t.sites.flatMap((site) => site.solids)) {
    const r = Math.hypot(box.hw, box.hd);
    // Pumps, posts and swings are low or thin enough for a camera to pass.
    add({ kind: 'rect', ...box, tall: Math.min(box.hw, box.hd) >= 2 }, box.x - r, box.z - r, box.x + r, box.z + r);
  }
  for (const car of parkedCars()) {
    const r = Math.hypot(car.hw, car.hd);
    add({ kind: 'rect', x: car.x, z: car.z, hw: car.hw, hd: car.hd, yaw: car.yaw }, car.x - r, car.z - r, car.x + r, car.z + r);
  }
  for (const tree of t.trees) add({ kind: 'circle', x: tree.x, z: tree.z, r: 0.32 + tree.size * 0.012 }, tree.x, tree.z, tree.x, tree.z);
  const roads = new SegmentIndex(t.roads.map((r) => r.path), 40);
  const kerbs = new SegmentIndex(t.roads.map((r) => r.path), 16, KERB_REACH);
  for (const { id } of t.roads) {
    roads.add(id);
    kerbs.add(id);
  }
  return built = { town: t, cells, roads, kerbs };
}

/** Signed distance to the nearest solid thing, and the angle of the normal pointing away from it. */
export function solid(x: number, z: number): { s: number; u: number } {
  const { cells, town: t } = index();
  const list = cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
  let best = OPEN, angle = 0;
  if (list) {
    for (const shape of list) {
      if (shape.kind === 'rect') {
        const hit = rectDistance(x, z, shape.x, shape.z, shape.hw, shape.hd, shape.yaw);
        if (hit.distance < best) { best = hit.distance; angle = hit.angle; }
      } else if (shape.kind === 'circle') {
        const d = Math.hypot(x - shape.x, z - shape.z);
        if (d - shape.r < best) { best = d - shape.r; angle = Math.atan2(z - shape.z, x - shape.x); }
      } else {
        const path = t.walls[shape.wall]!.path;
        const hit = projectSegment(path, shape.index, x, z);
        const d = hit.distance - shape.radius;
        if (d < best) {
          best = d;
          const p = path.points, i = shape.index;
          const span = Math.hypot(p[2 * i + 2]! - p[2 * i]!, p[2 * i + 3]! - p[2 * i + 1]!) || 1;
          const nx = -(p[2 * i + 3]! - p[2 * i + 1]!) / span, nz = (p[2 * i + 2]! - p[2 * i]!) / span;
          const sign = hit.side >= 0 ? 1 : -1;
          angle = Math.atan2(nz * sign, nx * sign);
        }
      }
    }
  }
  return { s: angle, u: best };
}

export const clearanceAt = (x: number, z: number): number => solid(x, z).u;

/** Room a camera keeps from a wall, and the step it is looked for at, m. */
const LENS_ROOM = 0.4;
const LOOK_STEP = 0.35;

/** Whether a camera above the cars would be in, or right against, a building or a sound wall here. */
function walledIn(x: number, z: number): boolean {
  const { cells, town: t } = index();
  for (const shape of cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
    if (shape.kind === 'rect') {
      if (shape.tall && rectDistance(x, z, shape.x, shape.z, shape.hw, shape.hd, shape.yaw).distance < LENS_ROOM) return true;
    } else if (shape.kind === 'wall') {
      const wall = t.walls[shape.wall]!;
      if (wall.kind === 'sound' && projectSegment(wall.path, shape.index, x, z).distance - shape.radius < LENS_ROOM) return true;
    }
  }
  return false;
}

/** The share of the way from one point to another that a camera can back off before a wall, 0 to 1. */
export function openView(x0: number, z0: number, x1: number, z1: number): number {
  const steps = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / LOOK_STEP);
  for (let i = 1; i <= steps; i++) {
    const f = i / steps;
    if (walledIn(x0 + (x1 - x0) * f, z0 + (z1 - z0) * f)) return (i - 1) / steps;
  }
  return 1;
}

/** The road under or nearest a point, within 30 m. */
export function nearestRoad(x: number, z: number, reach = 30) {
  return index().roads.nearest(x, z, reach);
}

/** The nearest road a car can drive onto from the grass: the highways are walled off. */
export function nearestStreet(x: number, z: number, reach: number) {
  const { roads, town: t } = index();
  return roads.nearest(x, z, reach, -1, (road) => t.roads[road]!.cls !== 'highway');
}

/** 0 on paving (roads, sidewalks, junctions, parking lots), up to 1 on grass. */
export function surface(x: number, z: number): number {
  const { town: t } = index();
  const hit = index().roads.nearest(x, z, 30);
  // A landmark's forecourt can run further back than that.
  const forecourt = (): boolean => t.sites.some((site) => site.paved && Math.abs(site.x - x) < 60 && Math.abs(site.z - z) < 60
    && rectDistance(x, z, site.x, site.z, site.hw, site.hd, site.yaw).distance < 0);
  if (hit) {
    const road = t.roads[hit.road]!;
    const walk = PROFILES[road.cls].walk;
    if (hit.distance < walk) return 0;
    // The turning circle at the end of a cul-de-sac.
    const end = t.nodes[road.to]!;
    if (end.roads.length === 1 && Math.hypot(x - end.x, z - end.z) < 13.5) return 0;
    for (const pad of t.pads) {
      if (Math.abs(pad.x - x) > 120 || Math.abs(pad.z - z) > 120) continue;
      if (rectDistance(x, z, pad.x, pad.z, pad.hw, pad.hd, pad.yaw).distance < 0) return 0;
      // The ways in run on from the front of the lot to the sidewalk.
      const c = Math.cos(pad.yaw), s = Math.sin(pad.yaw), dx = x - pad.x, dz = z - pad.z;
      const along = c * dx - s * dz, out = s * dx + c * dz;
      if (out > 0 && out < pad.hd + WAY_IN && entrancesOf(pad).some((e) => Math.abs(e - along) < ENTRANCE / 2)) return 0;
    }
    if (forecourt()) return 0;
    return 0.25 + 0.5 * smoothstep(walk, walk + 2, hit.distance);
  }
  return forecourt() ? 0 : 0.75;
}

/** How far the ground a car rides on stands above the road: the sidewalks, and the slope off their far edge. */
export function rideHeight(x: number, z: number): number {
  const { town: t, kerbs } = index();
  const hit = kerbs.nearest(x, z, KERB_REACH);
  if (!hit) return 0;
  const road = t.roads[hit.road]!;
  const { kerb, walk } = PROFILES[road.cls];
  if (hit.distance < kerb - 0.12 || hit.distance > walk + 0.5) return 0;
  return KERB * kerbShare(t, road, hit.s) * smoothstep(kerb - 0.12, kerb + 0.12, hit.distance)
    * (1 - smoothstep(walk, walk + 0.5, hit.distance));
}

/** The town's ground for the car physics: the corridor is the distance to solid things. */
export const TOWN_GROUND: Ground = {
  corridor: {
    coords: solid,
    heading: (angle) => angle,
    left: () => 0,
    right: () => Infinity,
  },
  offroad: (_s, _u, x = 0, z = 0) => surface(x, z),
  grade: () => 0,
  strip: () => Infinity,
};
