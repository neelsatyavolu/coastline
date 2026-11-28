/** Builds the terrain, road surface and surf strip for one chunk. */
import { clamp, clamp01, lerp, smoothstep } from '../core/math';
import { noise2 } from '../core/noise';
import { CHUNK_LENGTH, type Lod, type MeshData } from './chunkTypes';
import { bendApproach } from './bends';
import { laneCount, laneEndAhead, narrow, openLanes, sceneX, widen } from './lanes';
import { ROAD_HALF_WIDTH, roadSurfaceOffset, roadY } from './road';
import { SURF_TILE } from './sea/surf';
import { WASH_LEVELS, washProfile } from './sea/wash';
import { sunVisibility, type SunDirection } from './sunShadow';
import { SHOULDER, bridgeInCell, canyonFactor, coastShape, cutHeight, terrainHeight } from './terrain';
import { WALL_LAND, WALL_SEA } from './tunnel/shape';
import { inTunnel } from './tunnels';
import { BEACH_FOOT, FALLS_FOOT, FALLS_TOP, cliffCleft, cliffJut, coveFactor, creekS } from './geology/coast';

const INLAND = [
  0, 0.7, 1.5, 2.3, 3.1, 3.7, 4.2, 4.8, 5.4, 6.1, 6.9, 7.7, 8.6, 9.6, 10.7, 12, 14.5, 17.5, 21, 26, 32, 36.5, 40.2, 42.5, 44.8, 47.2, 52, 59, 72,
  88, 108, 132, 162, 198, 232, 270, 312, 358, 415, 490, 640, 840, 1100, 1450,
];
const BLUFF_STEPS = 11;
const CLIFF_T = [
  0.025, 0.05, 0.08, 0.11, 0.145, 0.18, 0.22, 0.26, 0.305, 0.35, 0.4, 0.45, 0.5, 0.56, 0.63, 0.71, 0.8, 0.9, 1,
];
const OFFSHORE = [2.5, 6, 10, 15, 21, 29, 40, 55];

interface Sample {
  /** Lateral offset used for height. */
  readonly u: number;
  /** Extra sideways push that roughens cliff faces. */
  readonly jut: number;
  /** 0 on land, 0..1 down the sea cliff. */
  readonly cliff: number;
}

/** Road cuts get ragged ledges that never reach the barrier: sideways push `d` metres past the shoulder. */
export function cutJut(s: number, d: number): number {
  const crag = clamp01((cutHeight(s) - 1.5) / 3);
  return crag > 0 && d > 3.8 && d < 14 ? clamp(noise2(s / 11, d / 1.9, 59) * 1.1, -1.2, 0.5) * crag : 0;
}

/** Cross-section sample positions at `s`, ordered from far inland to offshore. */
export function crossSection(s: number): Sample[] {
  const { bluff, cliff } = coastShape(s);
  const plain = (u: number): Sample => ({ u, jut: 0, cliff: 0 });
  const land = INLAND.map((d): Sample => ({ u: -(SHOULDER + d), jut: cutJut(s, d), cliff: 0 })).reverse();
  const road = [plain(-2.9), plain(0), plain(2.9)];
  const verge = [0, 0.7, 1.4].map((d) => plain(SHOULDER + d));
  // Extra samples hug the lip, where bare rock shows through the turf.
  const inner = Math.max(1.45, bluff - 3.4);
  const shelf = [
    ...Array.from({ length: BLUFF_STEPS - 2 }, (_, i) =>
      plain(SHOULDER + lerp(1.4, inner, Math.pow((i + 1) / (BLUFF_STEPS - 2), 1.2)))),
    plain(SHOULDER + Math.max(1.5, bluff - 1.4)),
    plain(SHOULDER + bluff),
  ];
  const face = CLIFF_T.map((t): Sample => ({
    u: SHOULDER + bluff + cliff * t,
    jut: faceJut(s, t),
    cliff: t,
  }));
  const sea = OFFSHORE.map((d): Sample => ({ u: SHOULDER + bluff + cliff + d, jut: 0, cliff: 1 }));
  return [...land, ...road, ...verge, ...shelf, ...face, ...sea];
}

/** How stony the ground is because of the creek: rubble banks and the falls' rock step. */
function creekBed(s: number, u: number): { rock: number; rubble: number } {
  if (u > 60 || u < -140 || canyonFactor(s) < 0.2) return { rock: 0, rubble: 0 };
  const channel = Math.abs(s - creekS(bridgeInCell(Math.floor(s / 2100)).centre, u))
    + noise2(s / 3.1, u / 4.3, 72) * 2.5;
  const rubble = smoothstep(8, 2.5, channel);
  const step = smoothstep(FALLS_TOP - 7, FALLS_TOP, u) * smoothstep(FALLS_FOOT + 6, FALLS_FOOT, u);
  return { rock: Math.max(rubble * 0.62, step * smoothstep(17, 8, channel)), rubble };
}

/** Patches of bare stone where the shelf wears thin above the cliff, `d` metres out. */
function lipRock(s: number, d: number): number {
  const edge = coastShape(s).bluff;
  const worn = smoothstep(edge - 3.6, edge - 0.2, d + noise2(s / 4.1, d / 2.9, 76) * 2.2);
  return worn * clamp01(0.88 + noise2(s / 13, d / 7, 77) * 0.8);
}

/**
 * Sideways push at `t` of the way down the sea cliff. Beaches stay smooth: on
 * flat ground it folds the mesh into thin steps, in coves and creek mouths alike.
 */
function faceJut(s: number, t: number): number {
  const cove = coveFactor(s) * smoothstep(BEACH_FOOT * 0.8, BEACH_FOOT * 1.3, t);
  return cliffJut(s, t) * (1 - cove) * (1 - smoothstep(0, 0.35, canyonFactor(s)));
}

/** Sideways displacement of the cliff mesh at a point, for things laid on it. */
export function meshJut(s: number, u: number): number {
  const { bluff, cliff } = coastShape(s);
  const t = (u - SHOULDER - bluff) / cliff;
  return t <= 0 || t >= 1 ? 0 : faceJut(s, t);
}

export function buildTerrain(s0: number, lod: Lod, sun: SunDirection): MeshData {
  const rows = ROWS[lod];
  const step = CHUNK_LENGTH / rows;
  // One extra row on each side so normals match across chunk seams.
  const sections = Array.from({ length: rows + 3 }, (_, i) => {
    const s = s0 + (i - 1) * step;
    return crossSection(s).map((sample) => ({
      ...sample,
      s,
      x: sceneX(s, sample.u) + sample.jut,
      y: terrainHeight(s, sample.u),
    }));
  });
  const columns = sections[0]!.length;
  const count = (rows + 1) * columns;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const data = new Float32Array(count * 4);

  for (let i = 0; i <= rows; i++) {
    const row = sections[i + 1]!;
    for (let j = 0; j < columns; j++) {
      const v = i * columns + j;
      const p = row[j]!;
      const left = row[Math.max(0, j - 1)]!;
      const right = row[Math.min(columns - 1, j + 1)]!;
      const back = sections[i]![j]!;
      const front = sections[i + 2]![j]!;
      const ux = right.x - left.x, uy = right.y - left.y, uz = -(right.s - left.s);
      const sx = front.x - back.x, sy = front.y - back.y, sz = -(front.s - back.s);
      const nx = uy * sz - uz * sy;
      const ny = uz * sx - ux * sz;
      const nz = ux * sy - uy * sx;
      const length = Math.hypot(nx, ny, nz) || 1;
      position.set([p.x, p.y, -(p.s - s0)], v * 3);
      normal.set([nx / length, ny / length, nz / length], v * 3);

      const d = Math.abs(p.u) - SHOULDER;
      const steep = smoothstep(0.86, 0.62, ny / length + noise2(p.x / 9, p.s / 9, 62) * 0.09);
      const cutFace = p.u < 0 ? smoothstep(1.5, 6, cutHeight(p.s)) * smoothstep(3.6, 5.5, d) * smoothstep(20, 9, d) : 0;
      const seaFace = p.cliff > 0 ? smoothstep(0, 0.09, p.cliff) : 0;
      const rock = clamp01(Math.max(steep, cutFace * 0.85, seaFace * 0.92, canyonFactor(p.s) * steep * 1.4));
      // Gravel belongs beside the road, not on the canyon floor far below a bridge.
      const verge = smoothstep(2.4, 0.5, d + noise2(p.x / 2.2, p.s / 2.2, 63) * 0.9)
        * (1 - smoothstep(0.35, 1.6, roadY(p.s) + roadSurfaceOffset(p.s, p.u) - p.y));
      const foot = smoothstep(2.4, 0.4, p.y);
      // Above 1 the second channel marks sand and pebbles of a cove.
      // Sand also fills the mouth of each creek canyon.
      const mouth = p.u > -34 ? canyonFactor(p.s) * smoothstep(-34, -12, p.u) : 0;
      const cove = p.u > 0 && p.cliff > 0 ? coveFactor(p.s) : 0;
      const beach = Math.max(cove, mouth) * smoothstep(5.2, 3.4, p.y);
      const dry = clamp01(0.55 + 0.9 * noise2(p.x / 74, p.s / 74, 64) + 0.35 * noise2(p.x / 19, p.s / 19, 65));
      const open = lod === 0 || j % 2 === 0
        ? sunVisibility(p.x, p.y, -p.s, sun)
        : sunVisibility(p.x, p.y + 1, -p.s, sun);
      // Gullies in the sea cliff keep the low sun out.
      const lit = p.cliff > 0 ? open * (1 - 0.7 * cliffCleft(p.s, p.cliff)) : open;
      const bed = creekBed(p.s, p.u);
      const lip = p.u > 0 && p.cliff === 0 && d > 3 ? lipRock(p.s, d) : 0;
      // Between a tunnel's walls nothing grows: the floor is grit from edge to edge.
      const paved = inTunnel(p.s) && p.u > WALL_LAND - 2 && p.u < WALL_SEA + 2 ? 1 : 0;
      const loose = beach > 0.02 ? 1 + beach : Math.max(verge, foot, bed.rubble * 0.75, paved);
      const stony = Math.max(rock, lip, bed.rock * (1 - beach * 0.7)) * (1 - beach * smoothstep(0.55, 0.85, ny / length));
      data.set([stony, loose, dry, lit], v * 4);
    }
  }
  return { position, normal, data, index: gridIndex(rows, columns) };
}

/** Rows of terrain samples along a chunk at each level of detail. */
const ROWS: Record<Lod, number> = { 0: 50, 1: 10 };

/** A reading of the triangulated terrain between its rows and columns. */
function meshSampler(
  s0: number, lod: Lod, value: (s: number, sample: Sample) => number,
): (s: number, u: number) => number {
  const step = CHUNK_LENGTH / ROWS[lod];
  const sections = new Map<number, Sample[]>();
  const across = (row: number, u: number): number => {
    const s = s0 + row * step;
    let samples = sections.get(row);
    if (!samples) sections.set(row, (samples = crossSection(s)));
    let j = 1;
    while (j < samples.length - 1 && samples[j]!.u < u) j++;
    const a = samples[j - 1]!;
    const b = samples[j]!;
    return lerp(value(s, a), value(s, b), clamp01((u - a.u) / (b.u - a.u || 1)));
  };
  return (s, u) => {
    const at = (s - s0) / step;
    const row = Math.floor(at);
    return lerp(across(row, u), across(row + 1, u), at - row);
  };
}

/** Height of the triangulated ground, which is what objects must stand on. */
export const createMeshGround = (s0: number, lod: Lod): (s: number, u: number) => number =>
  meshSampler(s0, lod, (s, sample) => terrainHeight(s, sample.u));

/** World X of the drawn ground, for things that must cling to a ragged face. */
export const createMeshX = (s0: number): (s: number, u: number) => number =>
  meshSampler(s0, 0, (s, sample) => sceneX(s, sample.u) + sample.jut);

/** Triangles for a (rows+1) x columns grid, facing up. */
export function gridIndex(rows: number, columns: number): Uint32Array {
  const index = new Uint32Array(rows * (columns - 1) * 6);
  let o = 0;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < columns - 1; j++) {
      const a = i * columns + j;
      index.set([a, a + 1, a + columns, a + 1, a + columns + 1, a + columns], o);
      o += 6;
    }
  }
  return index;
}

/** Narrow-road offsets of the road mesh columns; `widen` spreads them over every lane. */
const ROAD_COLUMNS = [-ROAD_HALF_WIDTH - 0.5, -ROAD_HALF_WIDTH, -4.4, -2.9, -1.5, 0, 1.5, 2.9, 4.4, ROAD_HALF_WIDTH, ROAD_HALF_WIDTH + 0.5];
/** Written where no lane ends within range, far from any distance the paint uses. */
const NO_LANE_END = -1000;

/** Approach marks (rumble bands and SLOW) are painted within this of a sharp bend. */
const BEND_MARKS = 150;

/**
 * Where the road has two or more lanes, the distance to the next lane end (for
 * merge arrows); on one lane, the distance to the next sharp bend (for its
 * approach marks). Sections are one lane from LANE_MARGIN out, so the two never meet.
 */
const markAhead = (s: number, dir: 1 | -1): number => {
  const ahead = openLanes(s) >= 2 ? laneEndAhead(s, dir) : bendApproach(s, dir, BEND_MARKS);
  return Number.isFinite(ahead) ? ahead : NO_LANE_END;
};

/**
 * Per vertex: baked sun, lane count per direction, and for traffic travelling
 * up and down the road the distance to the next lane end or sharp bend (see `markAhead`).
 */
export const ROAD_DATA_SIZE = 4;

export function buildRoad(s0: number, lod: Lod, sun: SunDirection): MeshData {
  const rows = lod === 0 ? 60 : 12;
  const columns = ROAD_COLUMNS.length;
  const position = new Float32Array((rows + 1) * columns * 3);
  const normal = new Float32Array((rows + 1) * columns * 3);
  const uv = new Float32Array((rows + 1) * columns * 2);
  const data = new Float32Array((rows + 1) * columns * ROAD_DATA_SIZE);
  // Keeps texture coordinates small enough to stay precise far down the road.
  const wrap = Math.floor(s0 / 512) * 512;
  for (let i = 0; i <= rows; i++) {
    const s = s0 + (i * CHUNK_LENGTH) / rows;
    const grade = (roadY(s + 1) - roadY(s - 1)) / 2;
    const lanes = laneCount(s);
    const up = markAhead(s, 1);
    const down = markAhead(s, -1);
    ROAD_COLUMNS.forEach((column, j) => {
      const v = i * columns + j;
      const skirt = j === 0 || j === columns - 1;
      const u = widen(s, column);
      // Distant chunks sit a touch higher so they never flicker under terrain.
      const y = roadY(s) + roadSurfaceOffset(s, column) + (skirt ? -0.45 : 0) + (lod === 1 ? 0.25 : 0);
      const x = sceneX(s, column);
      const crossSlope = (roadSurfaceOffset(s, narrow(s, u + 0.2)) - roadSurfaceOffset(s, narrow(s, u - 0.2))) / 0.4;
      const length = Math.hypot(crossSlope, 1, grade);
      position.set([x, y, -(s - s0)], v * 3);
      normal.set([-crossSlope / length, 1 / length, grade / length], v * 3);
      uv.set([u, s - wrap], v * 2);
      data.set([sunVisibility(x, y, -s, sun), lanes, up, down], v * ROAD_DATA_SIZE);
    });
  }
  return { position, normal, uv, data, index: gridIndex(rows, columns) };
}

/** Distance from the shoulder at which the cliff or beach reaches the water. */
export function shoreline(s: number): number {
  const { bluff, cliff } = coastShape(s);
  const wet = (d: number): boolean => terrainHeight(s, SHOULDER + d) <= 0.1;
  // March out to the first water, then refine: beaches reach past the cliff.
  let low = bluff + cliff * 0.35;
  let high = low;
  while (high < bluff + cliff + 60 && !wet(high)) {
    low = high;
    high += 3;
  }
  for (let i = 0; i < 7; i++) {
    const d = (low + high) / 2;
    if (wet(d)) high = d;
    else low = d;
  }
  return low;
}

export function buildFoam(s0: number, lod: Lod): MeshData | null {
  if (lod !== 0) return null;
  // The same rows as the terrain, so the wash lies flat on the rock.
  const rows = ROWS[0];
  const columns = WASH_LEVELS.length;
  const position = new Float32Array((rows + 1) * columns * 3);
  const normal = new Float32Array((rows + 1) * columns * 3);
  const uv = new Float32Array((rows + 1) * columns * 2);
  const wrap = Math.floor(s0 / SURF_TILE) * SURF_TILE;
  for (let i = 0; i <= rows; i++) {
    const s = s0 + (i * CHUNK_LENGTH) / rows;
    const face = crossSection(s)
      .filter((sample) => sample.u > SHOULDER + 1)
      .map((sample) => ({ x: sceneX(s, sample.u) + sample.jut, y: terrainHeight(s, sample.u) }));
    washProfile(face).forEach((point, j) => {
      const v = i * columns + j;
      position.set([point.x, point.y, -(s - s0)], v * 3);
      normal.set([0, 1, 0], v * 3);
      uv.set([WASH_LEVELS[j]!, s - wrap], v * 2);
    });
  }
  return { position, normal, uv, index: gridIndex(rows, columns) };
}
