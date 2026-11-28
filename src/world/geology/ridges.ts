/**
 * The land beyond the streamed chunks: layered mountain ranges inland and a
 * coarse continuation of the coast, so the world never ends at a hard edge.
 */
import { lerp, smoothstep } from '../../core/math';
import { fbm2, noise2, ridged2 } from '../../core/noise';
import { sceneX } from '../lanes';
import { roadY } from '../road';
import { shoreline } from '../terrainMesh';
import { SHOULDER, coastShape, terrainHeight } from '../terrain';

/** The mesh is rebuilt when the car crosses one of these steps. */
export const RIDGE_STEP = 960;
const BEHIND = 2400;
const AHEAD = 9600;
const ALONG = 80;
/**
 * Where the coarse coast begins. Even on the low setting the streamed chunks
 * reach past this, so it starts hidden under them and never leaves a gap.
 */
const COAST_FROM = 2040;
const COAST_ALONG = 120;
/** Neighbouring samples taken so a coarse span never bridges over a canyon. */
const SPREAD = [-60, -30, 0, 30, 60] as const;

/** Lateral offsets of the ranges, from the edge of the near terrain outwards. */
const COLUMNS = [-1330, -1520, -1750, -2000, -2250, -2550, -2900, -3300, -3750, -4300, -4900, -5600, -6500];

/** Height of the far ranges at distance `s`, `u` metres from the road (u < 0). */
export function ridgeHeight(s: number, u: number): number {
  const d = -u;
  const first = Math.exp(-(((d - 2150) / 520) ** 2));
  const second = Math.exp(-(((d - 4100) / 900) ** 2));
  const crest = (scale: number, seed: number): number =>
    // Rounded crests: sharp folds this coarse show as pyramids against the sky.
    ridged2(s / scale + d / (scale * 3.1), d / (scale * 0.9), 4, seed, 0.35) - 0.1;
  const swell = 0.75 + 0.5 * noise2(s / 2600, d / 3000, 98);
  return 40 + swell * (first * (90 + 330 * crest(760, 99)) + second * (170 + 520 * crest(1250, 100)));
}

type Colour = readonly [number, number, number];
const MEADOW: Colour = [0.095, 0.085, 0.028];
const FOREST: Colour = [0.022, 0.036, 0.018];
const STONE: Colour = [0.13, 0.105, 0.082];

const blend = (a: Colour, b: Colour, t: number): Colour =>
  [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

export interface RidgeData {
  readonly position: Float32Array;
  readonly colour: Float32Array;
  readonly index: Uint32Array;
}

type Vertex = readonly [number, number, number, Colour];

interface Grid {
  readonly position: number[];
  readonly colour: number[];
  readonly index: number[];
}

function* grid(out: Grid, rows: number, columns: number, row: (row: number) => (column: number) => Vertex): Generator<void> {
  const first = out.position.length / 3;
  for (let i = 0; i <= rows; i++) {
    const point = row(i);
    for (let j = 0; j < columns; j++) {
      const [x, y, z, c] = point(j);
      out.position.push(x, y, z);
      out.colour.push(...c);
    }
    yield;
  }
  // Columns run towards -X on the ranges and +X on the coast; both face up.
  const flip = out.position[(first + 1) * 3]! < out.position[first * 3]!;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < columns - 1; j++) {
      const a = first + i * columns + j;
      // Same winding as the terrain grid when columns run towards +X, mirrored otherwise.
      const d = a + columns + 1;
      if (flip) out.index.push(a, a + columns, a + 1, a + 1, a + columns, d);
      else out.index.push(a, a + 1, a + columns, a + 1, d, a + columns);
    }
  }
}

/**
 * Geometry for the window starting at `base`, in world space shifted so `base`
 * is z = 0. Yields after each row so the work can be spread over frames.
 */
export function* ridgeSteps(base: number): Generator<void, RidgeData> {
  const out: Grid = { position: [], colour: [], index: [] };
  yield* grid(out, Math.round((BEHIND + AHEAD) / ALONG), COLUMNS.length, (i) => (j) => {
    const s = base - BEHIND + i * ALONG;
    const u = COLUMNS[j]!;
    // The inner edge hides under the near terrain.
    const y = j === 0 ? terrainHeight(s, u) - 30 : roadY(s) + ridgeHeight(s, u);
    const woods = smoothstep(-0.1, 0.35, fbm2(s / 330, u / 260, 3, 101));
    const bare = smoothstep(190, 420, y + noise2(s / 150, u / 150, 102) * 90);
    return [sceneX(s, u), y, -(s - base), blend(blend(MEADOW, FOREST, woods), STONE, bare)];
  });
  // Coast ahead of the last chunk: ridge edge down to the water.
  const reach = [-1330, -800, -420, -190, -60, 0];
  yield* grid(out, Math.round((AHEAD - COAST_FROM) / COAST_ALONG), reach.length + 2, (i) => {
    const s = base + COAST_FROM + i * COAST_ALONG;
    const shore = SHOULDER + shoreline(s);
    const lip = SHOULDER + coastShape(s).bluff;
    return (j) => {
      const u = j < reach.length ? reach[j]! : j === reach.length ? lip - 3 : shore - 4;
      const foot = j === reach.length + 1;
      const y = foot ? -1.5 : Math.min(...SPREAD.map((ds) => terrainHeight(s + ds, u))) - 6;
      const woods = smoothstep(0, 0.4, fbm2(s / 210, u / 160, 3, 103));
      return [sceneX(s, u), y, -(s - base), j >= reach.length ? STONE : blend(MEADOW, FOREST, woods)];
    };
  });
  return {
    position: new Float32Array(out.position), colour: new Float32Array(out.colour), index: new Uint32Array(out.index),
  };
}

/** The whole window at once. */
export function ridgeData(base: number): RidgeData {
  const steps = ridgeSteps(base);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
