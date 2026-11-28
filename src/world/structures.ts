/** Guardrails and the arched creek bridges, built per chunk. */
import { hash } from '../core/noise';
import { CHUNK_LENGTH, type Lod, type MeshData } from './chunkTypes';
import { WALL_PIER_REACH, railedAt, stoneWallAt, wallCovers } from './landmarks/roadside/schedule';
import { MeshBuilder, type Vec3 } from './meshBuilder';
import { sceneX } from './lanes';
import { roadSurfaceOffset, roadY } from './road';
import { BRIDGE_DEPTH, bridgeInCell, cutHeight, onBridge, terrainHeight, type Bridge } from './terrain';
import { townWeight } from './towns';

export const STEEL_RAIL_U = 6.95;
export const TIMBER_RAIL_U = -7.9;

/** A point in chunk-local space at distance `s`, offset `u`, `lift` above the road. */
function at(s0: number, s: number, u: number, lift: number): Vec3 {
  return [sceneX(s, u), roadY(s) + roadSurfaceOffset(s, u) + lift, -(s - s0)];
}

/** How far below the road surface a post must start to stand on the ground. */
function footing(s: number, u: number): number {
  const ground = terrainHeight(s, u) - roadY(s) - roadSurfaceOffset(s, u) - 0.2;
  return Math.max(-6, Math.min(-0.3, ground));
}

/** Calls `visit` for consecutive spans of length `step` covering the chunk. */
function spans(s0: number, step: number, visit: (a: number, b: number, n: number) => void): void {
  const count = Math.round(CHUNK_LENGTH / step);
  for (let i = 0; i < count; i++) visit(s0 + (i * CHUNK_LENGTH) / count, s0 + ((i + 1) * CHUNK_LENGTH) / count, i);
}

function steelRail(s0: number, lod: Lod): MeshData | null {
  const mesh = new MeshBuilder();
  // The corrugated W profile faces the road.
  const profile: ReadonlyArray<readonly [number, number]> = [
    [0.05, 0.5], [-0.04, 0.56], [0.03, 0.64], [-0.04, 0.72], [0.05, 0.79],
  ];
  const step = lod === 0 ? 2.4 : 12;
  spans(s0, step, (from, to) => {
    const run = railedPart(from, to);
    if (!run) return;
    const [a, b] = run;
    const ring = (s: number): Vec3[] => profile.map(([du, y]) => at(s0, s, STEEL_RAIL_U + du, y));
    mesh.sweep(ring(a), ring(b), false);
    if (lod !== 0) return;
    // An I-section post with a spacer block holding the rail off it, and a bolt.
    // Posts reach down to the ground where it falls away beside a creek.
    const foot = footing(a, STEEL_RAIL_U + 0.2);
    const p = at(s0, a, STEEL_RAIL_U + 0.19, foot);
    mesh.box(p[0], p[1], p[2], 0.035, 0.82 - foot, 0.15);
    for (const dz of [-0.065, 0.065]) mesh.box(p[0] + 0.045, p[1], p[2] + dz, 0.075, 0.82 - foot, 0.018);
    beam(mesh, s0, a - 0.07, a + 0.07, STEEL_RAIL_U + 0.03, STEEL_RAIL_U + 0.17, () => 0.53, () => 0.76);
    beam(mesh, s0, a - 0.02, a + 0.02, STEEL_RAIL_U - 0.065, STEEL_RAIL_U - 0.03, () => 0.625, () => 0.665);
    for (const [end, away] of [[a, -1], [b, 1]] as const) {
      if (railedAt(end + away * 0.3)) continue;
      // Against a parapet the rail ends in a plate bolted to the pier; elsewhere it flares.
      if (wallCovers(end + away * (WALL_PIER_REACH + 0.3))) {
        const [near, far] = away < 0 ? [end, end + 0.34] : [end - 0.34, end];
        beam(mesh, s0, near, far, STEEL_RAIL_U - 0.08, STEEL_RAIL_U + 0.14, () => 0.46, () => 0.83);
      } else terminal(mesh, s0, end, away, profile);
    }
  });
  return mesh.build();
}

/** The stretch of `[from, to]` that carries rail, found to a few centimetres. */
function railedPart(from: number, to: number): [number, number] | null {
  // A short span railed at both ends and the middle is too short to hide a wall.
  if (to - from < 3 && [from + 1e-4, (from + to) / 2, to - 1e-4].every(railedAt)) return [from, to];
  const samples = Math.ceil((to - from) / 0.1);
  let first = Number.NaN;
  let last = Number.NaN;
  for (let i = 0; i <= samples; i++) {
    // Pulled just inside the span, so a joint on its edge belongs to one side.
    const s = from + Math.min(to - from - 1e-4, Math.max(1e-4, (i * (to - from)) / samples));
    if (!railedAt(s)) continue;
    if (Number.isNaN(first)) first = s;
    last = s;
  }
  return last - first > 0.15 ? [first, last] : null;
}

/** Where a run of rail stops, it flares away from the road and is capped. */
function terminal(
  mesh: MeshBuilder, s0: number, end: number, direction: number,
  profile: ReadonlyArray<readonly [number, number]>,
): void {
  const ring = (t: number): Vec3[] => profile.map(([du, y]) =>
    at(s0, end + direction * t * 1.5, STEEL_RAIL_U + du * (1 + t) + t * t * 0.5, y * (1 - 0.16 * t)));
  for (let i = 0; i < 4; i++) {
    const near = ring(i / 4);
    const far = ring((i + 1) / 4);
    mesh.sweep(direction > 0 ? near : far, direction > 0 ? far : near, false);
  }
  const tip = at(s0, end + direction * 1.55, STEEL_RAIL_U + 0.52, -0.2);
  mesh.box(tip[0], tip[1], tip[2], 0.16, 0.9, 0.1);
}

function timberRail(s0: number, lod: Lod): MeshData | null {
  if (lod !== 0) return null;
  const mesh = new MeshBuilder();
  spans(s0, 3, (a, b) => {
    const middle = (a + b) / 2;
    if (onBridge(middle) || cutHeight(middle) > 2.2 || townWeight(middle) > 0) return;
    // Every post settled differently; rails follow the post at each end.
    const key = (s: number): number => Math.round(s / 3);
    const sag = (s: number): number => (hash(key(s), 961) - 0.5) * 0.07;
    for (const lift of [0.34, 0.66]) {
      const tint = hash(key(a), 962 + Math.round(lift * 10));
      mesh.mark = (p) => [tint, p[1] - roadY(s0 - p[2])];
      const ring = (s: number): Vec3[] => {
        const y = lift + sag(s);
        return [
          at(s0, s, TIMBER_RAIL_U - 0.06, y), at(s0, s, TIMBER_RAIL_U + 0.06, y),
          at(s0, s, TIMBER_RAIL_U + 0.06, y + 0.16), at(s0, s, TIMBER_RAIL_U - 0.06, y + 0.16),
        ];
      };
      mesh.sweep(ring(a), ring(b), true);
    }
    const foot = footing(a, TIMBER_RAIL_U - 0.15);
    const p = at(s0, a, TIMBER_RAIL_U - 0.15, foot);
    // Marks of 2 and up tell the shader the grain stands upright.
    const tint = 2 + hash(key(a), 963);
    mesh.mark = (q) => [tint, q[1] - p[1] + foot];
    const height = 0.9 + sag(a) * 1.4 - foot;
    const lean = [(hash(key(a), 964) - 0.5) * 0.09, (hash(key(a), 965) - 0.5) * 0.09] as const;
    mesh.box(p[0], p[1], p[2], 0.2, height, 0.2, lean);
    mesh.box(p[0] + lean[0], p[1] + height, p[2] + lean[1], 0.15, 0.05, 0.15);
  });
  return mesh.build();
}

/** A beam of rectangular section following the road between two heights. */
function beam(
  mesh: MeshBuilder, s0: number, a: number, b: number,
  u0: number, u1: number, bottom: (s: number) => number, top: (s: number) => number,
): void {
  const ring = (s: number): Vec3[] => [
    at(s0, s, u0, bottom(s)), at(s0, s, u1, bottom(s)),
    at(s0, s, u1, top(s)), at(s0, s, u0, top(s)),
  ];
  mesh.sweep(ring(a), ring(b), true);
}

/** Ground depth below the road where the arch leaves the canyon wall. */
const SPRING_DEPTH = BRIDGE_DEPTH * 0.75;
const CROWN_DROP = -2.1;

/** Where one end of the arch meets the ground. */
export interface Spring {
  /** Distance from the bridge's centre. */
  readonly offset: number;
  /** Height of the rib's top there, relative to the road. */
  readonly drop: number;
}

/** Stands in where a chunk is nowhere near an arch, so no rib is drawn. */
const NO_SPRING: Spring = { offset: -1, drop: 0 };

export function archSpring(bridge: Bridge, side: -1 | 1): Spring {
  const depth = (offset: number): number => {
    const s = bridge.centre + side * offset;
    return roadY(s) - Math.max(terrainHeight(s, -4.2), terrainHeight(s, 4.4));
  };
  let offset = bridge.halfSpan * 0.4;
  while (offset < bridge.halfSpan + 8 && depth(offset) > SPRING_DEPTH) offset += 0.25;
  return { offset, drop: 0.4 - depth(offset) };
}

/** Height of the arch relative to the deck on the side that `spring` serves. */
export function archDrop(bridge: Bridge, spring: Spring, s: number): number {
  const t = (s - bridge.centre) / spring.offset;
  return CROWN_DROP + t * t * (spring.drop - CROWN_DROP);
}

function column(
  mesh: MeshBuilder, s0: number, s: number, u: number, bottom: number, top: number,
  size: number, length: number = size,
): void {
  const corners = [
    at(s0, s - length / 2, u - size / 2, 0), at(s0, s - length / 2, u + size / 2, 0),
    at(s0, s + length / 2, u + size / 2, 0), at(s0, s + length / 2, u - size / 2, 0),
  ].map((p): Vec3 => [p[0], p[1] + bottom, p[2]]) as unknown as [Vec3, Vec3, Vec3, Vec3];
  mesh.prism(corners, top - bottom);
}

function bridges(s0: number, lod: Lod): MeshData | null {
  const mesh = new MeshBuilder();
  // The shader weathers concrete by its height above or below the road.
  mesh.mark = (p) => [0, p[1] - roadY(s0 - p[2])];
  const step = lod === 0 ? 2 : 8;
  const nearest = bridgeInCell(Math.floor((s0 + CHUNK_LENGTH / 2) / 2100));
  // Finding the springings samples the terrain, so only chunks near the bridge do it.
  const near = Math.abs(nearest.centre - s0 - CHUNK_LENGTH / 2) < CHUNK_LENGTH / 2 + nearest.halfSpan + 16;
  const springs = near
    ? [archSpring(nearest, -1), archSpring(nearest, 1)] as const
    : [NO_SPRING, NO_SPRING] as const;
  const springAt = (s: number): Spring => springs[s < nearest.centre ? 0 : 1];
  const rib = (s: number): number => archDrop(nearest, springAt(s), s);
  spans(s0, step, (a, b) => {
    const middle = (a + b) / 2;
    // Far away, a plain block stands in for the individually laid parapet.
    if (lod === 1 && stoneWallAt(middle)) beam(mesh, s0, a, b, 6.95, 7.45, () => -0.9, () => 0.78);
    // The ribs run exactly from springing to springing.
    const from = Math.max(a, nearest.centre - springs[0].offset);
    const to = Math.min(b, nearest.centre + springs[1].offset);
    if (to > from) {
      for (const u of [-4.2, 4.4]) {
        beam(mesh, s0, from, to, u - 0.55, u + 0.55, (s) => rib(s) - 1.15, rib);
        // A projecting moulding traces each rib.
        if (lod === 0) beam(mesh, s0, from, to, u - 0.68, u + 0.68, (s) => rib(s) - 0.16, (s) => rib(s) + 0.02);
      }
      // Struts tie the two ribs together.
      if (lod === 0 && Math.floor(a / 8) !== Math.floor(b / 8)) {
        beam(mesh, s0, to - 0.35, to + 0.05, -3.7, 3.9, (s) => rib(s) - 0.8, (s) => rib(s) - 0.25);
      }
    }
    if (!onBridge(middle)) return;
    const bridge = bridgeInCell(Math.floor(middle / 2100));
    // Deck slab and fascia.
    beam(mesh, s0, a, b, -6.6, 6.9, () => -1.15, () => -0.12);
    for (const [u0, u1] of [[-6.55, -6.15], [6.5, 6.9]] as const) {
      beam(mesh, s0, a, b, u0, u1, () => -0.15, () => 0.16);
      beam(mesh, s0, a, b, u0 + 0.02, u1 - 0.02, () => 0.72, () => 0.98);
      if (lod === 0) {
        for (let s = a; s < b - 0.05; s += 0.5) baluster(mesh, s0, s, (u0 + u1) / 2);
        // A rounded coping, a string course and corbels under the deck edge.
        beam(mesh, s0, a, b, u0 + 0.09, u1 - 0.09, () => 0.98, () => 1.05);
        const outer = u0 < 0 ? u0 : u1;
        beam(mesh, s0, a, b, outer - 0.12, outer + 0.12, () => -0.42, () => -0.3);
        column(mesh, s0, a + 1, outer, -0.85, -0.42, 0.3);
      }
    }
    // Stout pedestals every few metres, taller lamp pylons at either end.
    if (lod === 0) pylons(mesh, s0, a, b, bridge);
  });
  if (near) piers(mesh, s0, lod, nearest, springs);
  return mesh.build();
}

/** Lowest ground under a footprint, relative to the road at its middle. */
function lowestGround(s: number, u: number, size: number, length: number): number {
  let low = Infinity;
  for (const ds of [-0.5, 0, 0.5]) {
    for (const du of [-0.5, 0, 0.5]) low = Math.min(low, terrainHeight(s + ds * length, u + du * size));
  }
  return low - roadY(s) - roadSurfaceOffset(s, u);
}

/** Spandrel columns on the arch, the great piers on their abutments, and the approach piers. */
function piers(mesh: MeshBuilder, s0: number, lod: Lod, bridge: Bridge, springs: readonly [Spring, Spring]): void {
  const here = (s: number): boolean => s >= s0 && s < s0 + CHUNK_LENGTH;
  for (const side of [-1, 1] as const) {
    const spring = springs[side < 0 ? 0 : 1];
    for (let k = side < 0 ? 1 : 0; k < 6; k++) {
      const s = bridge.centre + (side * k * spring.offset) / 6;
      const bottom = archDrop(bridge, spring, s) - 0.2;
      if (!here(s) || bottom >= -1.5) continue;
      for (const u of [-4.2, 4.4]) {
        column(mesh, s0, s, u, bottom, -1.0, 0.62);
        column(mesh, s0, s, u, -1.5, -1.12, 1);
      }
    }
    const end = bridge.centre + side * spring.offset;
    if (here(end)) {
      for (const u of [-4.2, 4.4]) {
        column(mesh, s0, end, u, spring.drop - 0.3, -1.0, 2.1);
        column(mesh, s0, end, u, -1.5, -1.12, 2.7);
      }
      // One broad block, dug into the slope, takes the thrust of both ribs.
      const s = end + side * 0.8;
      if (here(s)) abutment(mesh, s0, s, spring.drop);
      else abutment(mesh, s0, end, spring.drop);
    }
    const approach = bridge.centre + side * (spring.offset + bridge.halfSpan + 12) / 2;
    if (!here(approach)) continue;
    for (const u of [-4.2, 4.4]) {
      const ground = lowestGround(approach, u, 1.3, 1.3);
      if (ground > -3.5) continue;
      column(mesh, s0, approach, u, ground - 1, -1.0, 1.1);
      if (lod === 0) column(mesh, s0, approach, u, -1.5, -1.12, 1.6);
    }
  }
}

function abutment(mesh: MeshBuilder, s0: number, s: number, drop: number): void {
  const bottom = lowestGround(s, 0.1, 11.6, 4.4) - 1.5;
  column(mesh, s0, s, 0.1, bottom, drop + 0.3, 11.4, 4.2);
  column(mesh, s0, s, 0.1, drop + 0.3, drop + 0.62, 11.9, 4.7);
}

/** An urn-shaped baluster: foot, swollen waist and neck. */
function baluster(mesh: MeshBuilder, s0: number, s: number, u: number): void {
  column(mesh, s0, s, u, 0.15, 0.25, 0.24);
  column(mesh, s0, s, u, 0.25, 0.5, 0.2);
  column(mesh, s0, s, u, 0.5, 0.74, 0.11);
}

/** A shallow four-sided cap. */
function pyramid(mesh: MeshBuilder, s0: number, s: number, u: number, base: number, size: number, rise: number): void {
  const corner = (ds: number, du: number): Vec3 => at(s0, s + (ds * size) / 2, u + (du * size) / 2, base);
  const ring = [corner(-1, -1), corner(-1, 1), corner(1, 1), corner(1, -1)];
  const apex = at(s0, s, u, base + rise);
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % 4]!;
    mesh.quad(p, q, apex, apex);
  });
}

/** Masonry pedestals along the parapet, capped; the pair at each end stands taller. */
function pylons(mesh: MeshBuilder, s0: number, a: number, b: number, bridge: Bridge): void {
  const end = bridge.halfSpan + 10.5;
  const marks = [-end, -end / 2, 0, end / 2, end];
  for (const offset of marks) {
    const s = bridge.centre + offset;
    if (s < a || s >= b) continue;
    const tall = Math.abs(offset) === end;
    // Outboard of the parapet line, so nothing intrudes past the barriers.
    for (const u of [-6.55, 7.15]) {
      const top = tall ? 1.55 : 1.14;
      const size = tall ? 0.66 : 0.46;
      column(mesh, s0, s, u, Math.min(-0.9, footing(s, u)), top, size);
      column(mesh, s0, s, u, top, top + 0.11, size + 0.14);
      pyramid(mesh, s0, s, u, top + 0.11, size * 0.9, tall ? 0.42 : 0.2);
    }
  }
}

export function buildStructures(s0: number, lod: Lod): {
  steel: MeshData | null; timber: MeshData | null; concrete: MeshData | null;
} {
  return { steel: steelRail(s0, lod), timber: timberRail(s0, lod), concrete: bridges(s0, lod) };
}
