/** Scanned cliff pieces laid over the sea cliffs and the rocky road cuts. */
import { clamp01, lerp } from '../../core/math';
import { randomStream } from '../../core/noise';
import { CHUNK_LENGTH, type Lod } from '../chunkTypes';
import { sceneX } from '../lanes';
import { SHOULDER, canyonFactor, coastShape, cutHeight, terrainHeight } from '../terrain';
import { siteInfluence } from '../sites';
import { cutJut } from '../terrainMesh';
import { cliffJut, coveFactor } from './coast';
import { faceAxes, rockInstance, type RockInstance } from './rockInstance';
import type { RockId } from './rockShapes';

type Point = readonly [number, number, number];

/** Nothing from a road cut may come closer to the centre line than this. */
export const CUT_CLEARANCE = 8.5;

interface Piece {
  readonly model: RockId;
  readonly width: number;
  readonly depth: number;
  /** How far the face of the piece stands proud of the ground. */
  readonly proud: number;
  /** Height as a multiple of the distance between the two ends. */
  readonly overlap: number;
}

/** A point of the ground `across` metres along the coast and `down` the face, 0..1. */
type Surface = (across: number, down: number) => Point;

const SAMPLES_ACROSS = [-0.34, 0, 0.34] as const;
const SAMPLES_DOWN = [0.2, 0.5, 0.8] as const;

/**
 * Lays a piece on a face of the ground. The face is craggy, so the piece is
 * pushed out to stand proud of most of what it covers. Where the ground under
 * it varies by more than `spread` it would hang in the air, so none is laid.
 */
function lay(
  piece: Piece, surface: Surface,
  look: { tint: number; turf: number; reach: number; extra?: boolean },
  spread = Infinity,
): RockInstance | null {
  const top = surface(0, 0);
  const foot = surface(0, 1);
  const back = surface(-piece.width / 2, 0.5);
  const front = surface(piece.width / 2, 0.5);
  const rise: Point = [top[0] - foot[0], top[1] - foot[1], top[2] - foot[2]];
  const axes = faceAxes([front[0] - back[0], front[1] - back[1], front[2] - back[2]], rise);
  const [, y, z] = axes;
  const bulges = SAMPLES_ACROSS.flatMap((a) => SAMPLES_DOWN.map((d) => {
    const p = surface(a * piece.width, d);
    return (p[0] - foot[0]) * z[0] + (p[1] - foot[1]) * z[1] + (p[2] - foot[2]) * z[2];
  })).sort((a, b) => a - b);
  if (bulges[8]! - bulges[0]! > spread) return null;
  const height = Math.hypot(...rise) * piece.overlap;
  const out = bulges[5]! + piece.proud - piece.depth * 0.5;
  const base: Point = [
    foot[0] - y[0] * height * 0.1 + z[0] * out,
    foot[1] - y[1] * height * 0.1 + z[1] * out,
    foot[2] - y[2] * height * 0.1 + z[2] * out,
  ];
  return rockInstance({
    model: piece.model, base, axes, size: [piece.width, height, piece.depth], cliff: true, ...look,
  });
}

/** A point on the sea cliff mesh, `t` of the way from its lip to its foot. */
export function seaFacePoint(s: number, t: number): Point {
  const { bluff, cliff } = coastShape(s);
  const u = SHOULDER + bluff + cliff * t;
  return [sceneX(s, u) + cliffJut(s, t), terrainHeight(s, u), -s];
}

/** The band of the cliff, as shares of the way down, that its foot pieces cover. */
const FOOT_TIER = { top: 0.42, foot: 0.74, step: 17, models: ['ledge', 'blocks', 'slab'] as const };

/** Most the ground may rise and fall under a cliff piece, in metres. */
const FACE_SPREAD = 3.1;

/** Smallest growth of a ledge or block stack that distant coast still shows. */
const FAR_GROW = 1.15;

/**
 * Outcrops along the foot of the sea cliff. Higher up the ground's own relief
 * does the work: pieces there showed only as thin shelves hanging on the face.
 */
export function seaCliffRocks(index: number, lod: Lod): RockInstance[] {
  const s0 = index * CHUNK_LENGTH;
  const rocks: RockInstance[] = [];
  const random = randomStream(index * 389 + 12226);
  const { step, models } = FOOT_TIER;
  for (let at = random() * step; at < CHUNK_LENGTH; at += step * lerp(0.7, 1.25, random())) {
    const s = s0 + at;
    const model = models[Math.floor(Math.pow(random(), 1.3) * models.length)]!;
    const grow = lerp(0.95, 1.55, random());
    const width = (model === 'ledge' ? 21 : model === 'blocks' ? 15 : 9.5) * grow;
    const wander = (random() - 0.5) * 0.07;
    // Buttresses stand out furthest at the foot of the cliff.
    const proud = lerp(0.6, 1.7, random());
    const tint = random();
    // Gaps let the strata of the ground show between outcrops.
    if (random() < 0.18 || canyonFactor(s) > 0.25 || coveFactor(s) > 0.35) continue;
    // Distant coast needs only the larger masses, exactly where they stand up close.
    if (lod === 1 && (model === 'slab' || grow < FAR_GROW)) continue;
    const piece = lay(
      { model, width, depth: model === 'slab' ? 6 : 8, overlap: 1.16, proud },
      (across, down) => seaFacePoint(s + across, lerp(FOOT_TIER.top + wander, FOOT_TIER.foot + wander, down)),
      { tint, turf: 0, reach: 2400 },
      FACE_SPREAD,
    );
    if (piece) rocks.push(piece);
  }
  return rocks;
}

/** A point on the inland cut, `d` metres beyond the shoulder. */
export function cutPoint(s: number, d: number): Point {
  const u = -(SHOULDER + d);
  return [sceneX(s, u) + cutJut(s, d), terrainHeight(s, u), -s];
}

/**
 * Jointed outcrops standing out from the lower part of each road cut. The rest
 * of the face is the terrain's own rock: thin scan edges poking through it read
 * as floating shelves, so pieces are only used where they stand clearly proud.
 */
export function roadCutRocks(index: number, lod: Lod): RockInstance[] {
  const s0 = index * CHUNK_LENGTH;
  const rocks: RockInstance[] = [];
  const random = randomStream(index * 733 + 17);
  const step = 11;
  for (let at = random() * step; at < CHUNK_LENGTH; at += step * lerp(0.7, 1.4, random())) {
    const s = s0 + at;
    const grow = lerp(0.75, 1.35, random());
    const proud = lerp(0.35, 0.95, random());
    const rise = lerp(0.28, 0.55, random());
    const tint = random();
    const cut = cutHeight(s);
    if (cut < 2.6 || canyonFactor(s) > 0.05 || (lod === 1 && grow < 1.05)) continue;
    // Level ground around a landmark takes the cut away.
    if (siteInfluence(s, -(SHOULDER + 8), 2).weight > 0) continue;
    const width = Math.min(9, 2.5 + cut * 0.7) * grow;
    const foot = 3.75;
    const top = lerp(foot, 5.4 + cut * 0.5, rise);
    const piece = lay(
      { model: 'blocks', width, depth: Math.min(4, 1.6 + cut * 0.3), proud: proud * clamp01(cut / 5), overlap: 1.05 },
      (across, down) => cutPoint(s + across, lerp(top, foot, down)),
      { tint, turf: 0.1, reach: 900 },
    );
    if (piece) rocks.push(piece);
  }
  return rocks;
}
