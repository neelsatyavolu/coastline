/** Every rock of one chunk, deterministic in its index. */
import { rockClearance } from '../landmarks/clearing';
import { siteInfluence } from '../sites';
import { CHUNK_LENGTH, type Lod } from '../chunkTypes';
import { bridgeInCell } from '../terrain';
import { roadCutRocks, seaCliffRocks, CUT_CLEARANCE } from './placeFaces';
import { looseRocks, washLooseRocks } from './placeLoose';
import type { RockInstance } from './rockInstance';
import { sceneCoords } from '../lanes';
import { roadY, toRoadCoords } from '../road';
import { CROWN, WALL_LAND, WALL_SEA } from '../tunnel/shape';
import { tunnelsBetween } from '../tunnels';

/** The creek whose bed reaches into this chunk, if any. */
export function creekNear(index: number): number | null {
  const middle = (index + 0.5) * CHUNK_LENGTH;
  const centre = bridgeInCell(Math.floor(middle / 2100)).centre;
  return Math.abs(centre - middle) < CHUNK_LENGTH ? centre : null;
}

/**
 * Half the sideways extent of a placed rock's box, used to keep road cuts clear
 * of the driving corridor.
 */
function reachTowardsRoad(rock: RockInstance): number {
  const m = rock.matrix;
  return (Math.abs(m[0]!) + Math.abs(m[8]!)) / 2 * 0.82 + Math.max(0, m[4]!);
}

/** Slides an inland cut rock back until it clears the barrier. */
export function keepClear(rock: RockInstance): RockInstance {
  const { u } = sceneCoords(rock.matrix[12]!, rock.matrix[14]!);
  if (u > 0) return rock;
  const over = u + reachTowardsRoad(rock) + CUT_CLEARANCE;
  if (over <= 0) return rock;
  const matrix = [...rock.matrix];
  matrix[12] = matrix[12]! - over;
  return { ...rock, matrix, centre: [rock.centre[0] - over, rock.centre[1], rock.centre[2]] };
}

/** Whether any of a rock's box reaches into the air of a tunnel, between the walls and under the vault. */
function inBore(rock: RockInstance): boolean {
  const m = rock.matrix;
  let [first, last, left, right, low] = [Infinity, -Infinity, Infinity, -Infinity, Infinity];
  for (const a of [-0.5, 0.5]) {
    for (const b of [0, 1]) {
      for (const c of [-0.5, 0.5]) {
        const [x, y, z] = [0, 1, 2].map((k) => m[12 + k]! + m[k]! * a + m[4 + k]! * b + m[8 + k]! * c);
        const { s, u } = toRoadCoords(x!, z!);
        [first, last] = [Math.min(first, s), Math.max(last, s)];
        [left, right] = [Math.min(left, u), Math.max(right, u)];
        low = Math.min(low, y! - roadY(s));
      }
    }
  }
  if (low >= CROWN || right <= WALL_LAND || left >= WALL_SEA) return false;
  return tunnelsBetween(first, last).some((t) => last > t.start && first < t.end);
}

/** No boulder lands on a building, lawn or lookout. */
function offSites(rock: RockInstance): boolean {
  const { s, u } = sceneCoords(rock.matrix[12]!, rock.matrix[14]!);
  return siteInfluence(s, u, 1.15 + rock.radius / 12).weight < 0.5;
}

export function rocksForChunk(index: number, lod: Lod): RockInstance[] {
  const clear = rockClearance(index);
  const offTracks = (rock: RockInstance): boolean => {
    const m = rock.matrix;
    const { s, u } = sceneCoords(m[12]!, m[14]!);
    return clear(s, u, (Math.abs(m[0]!) + Math.abs(m[8]!)) / 2);
  };
  return [
    ...seaCliffRocks(index, lod),
    ...roadCutRocks(index, lod).map(keepClear),
    ...looseRocks(index, lod, creekNear(index)),
  ].filter(offSites).filter(offTracks).filter((rock) => !inBore(rock));
}

/**
 * The part of `rocksForChunk(index, 0)` that can stand in the water. The sea
 * needs it on the main thread, so the classes that never get wet are not made.
 * Beach cobbles are left out too: they are too small to raise foam.
 */
export function washRocks(index: number): RockInstance[] {
  return [
    ...seaCliffRocks(index, 0),
    ...washLooseRocks(index, creekNear(index)),
  ].filter(offSites);
}
