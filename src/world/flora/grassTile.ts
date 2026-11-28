/** Lays out the grass clumps of one short stretch of verge. Pure, so it runs in a worker. */
import { clamp01, lerp, smoothstep } from '../../core/math';
import { noise2, randomStream } from '../../core/noise';
import { CHUNK_LENGTH } from '../chunkTypes';
import { sceneX } from '../lanes';
import { drivewayFor, onTrack, type Driveway } from '../landmarks/placement';
import { siteInfluence, sitesBetween } from '../sites';
import { sunVisibility, type SunDirection } from '../sunShadow';
import { SHOULDER, canyonFactor, coastShape, terrainHeight } from '../terrain';
import { tunnelCover } from '../tunnels';
import { builtUp } from '../towns';
import { createMeshGround } from '../terrainMesh';
import { canyonGround, onCutFace } from './habitat';

/** Length of a tile along the road. Whole tiles fit in a chunk. */
export const TILE_LENGTH = 12;
/** How far from the shoulder blades are grown. */
export const GRASS_REACH = 23;
/** Spots tried per tile; also the most clumps a tile can hold. */
export const TILE_CANDIDATES = 4000;
/** Half width kept clear along a driveway: the gravel ribbon and a clump's own spread. */
const TRACK_CLEAR = 2.2;
/** x, y, z (metres past the tile start, negated), yaw, height, rank, dryness, sun. */
export const BLADE_STRIDE = 8;

const SUN_CELL = 4;

export interface GrassTile {
  readonly tile: number;
  /** Clumps in order of rank: drawing only the first n thins the field evenly. */
  readonly data: Float32Array;
  /** Bounds in tile space: min x, y, z then max x, y, z. */
  readonly bounds: Float32Array;
}

export function buildGrassTile(tile: number, sun: SunDirection): GrassTile {
  const start = tile * TILE_LENGTH;
  const chunk = Math.floor(start / CHUNK_LENGTH);
  const ground = createMeshGround(chunk * CHUNK_LENGTH, 0);
  const random = randomStream(tile * 4441 + 29);
  const data = new Float32Array(TILE_CANDIDATES * BLADE_STRIDE);
  const bounds = new Float32Array([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
  const lights = new Map<string, number>();
  let count = 0;
  const tracks = sitesBetween(start - 60, start + TILE_LENGTH + 60)
    .map(drivewayFor).filter((t): t is Driveway => t !== null);

  for (let i = 0; i < TILE_CANDIDATES; i++) {
    const s = start + random() * TILE_LENGTH;
    const inland = random() < 0.56;
    const d = 0.32 + GRASS_REACH * Math.pow(random(), 1.7);
    const keepRoll = random();
    const heightRoll = random();
    const yaw = random() * Math.PI * 2;
    const u = (inland ? -1 : 1) * (SHOULDER + d);
    if (!inland && d > coastShape(s).bluff - 0.35) continue;
    if (canyonFactor(s) > 0.08 && !canyonGround(s, u)) continue;
    if (inland && onCutFace(s, d)) continue;
    if (d < 5 && tunnelCover(s) > (inland ? 0.98 : 0)) continue;
    if (builtUp(s, u)) continue;
    // Bare soil shows through in small ragged patches and along the gravel edge.
    const cover = noise2(s / 5.3, u / 4.1, 221) + 0.5 * noise2(s / 1.9, u / 1.7, 222);
    const verge = smoothstep(0.35, 1.7, d);
    if (keepRoll > clamp01(0.78 + cover * 0.9) * lerp(0.35, 1, verge)) continue;
    if (siteInfluence(s, u, 1.15).weight > 0.25) continue;
    if (tracks.some((track) => onTrack(track, s, u, TRACK_CLEAR))) continue;
    if (terrainHeight(s, u) < 1.9) continue;

    const x = sceneX(s, u);
    const y = ground(s, u);
    const key = `${Math.round(s / SUN_CELL)},${Math.round(u / SUN_CELL)}`;
    let lit = lights.get(key);
    if (lit === undefined) lights.set(key, (lit = sunVisibility(x, y + 0.2, -s, sun)));
    const tussock = smoothstep(0.02, 0.5, noise2(s / 8.5, u / 6.5, 223));
    const height = lerp(0.12, 0.22 + tussock * 0.34, verge) * lerp(0.65, 1.3, heightRoll);
    // The same moisture field that colours the ground in terrainMesh.ts.
    const dry = clamp01(0.55 + 0.9 * noise2(x / 74, s / 74, 64) + 0.35 * noise2(x / 19, s / 19, 65)
      + (heightRoll - 0.5) * 0.45 + 0.25 * (1 - verge));
    const z = -(s - start);
    data.set([x, y - 0.015, z, yaw, height, 0, dry, lit], count * BLADE_STRIDE);
    for (const [axis, value] of [x, y, z].entries()) {
      bounds[axis] = Math.min(bounds[axis]!, value - 0.5);
      bounds[axis + 3] = Math.max(bounds[axis + 3]!, value + 0.8);
    }
    count++;
  }
  // Candidates arrive in random order, so their index is an even rank.
  for (let n = 0; n < count; n++) data[n * BLADE_STRIDE + 5] = n / count;
  if (count === 0) bounds.fill(0);
  return { tile, data: data.slice(0, count * BLADE_STRIDE), bounds };
}
