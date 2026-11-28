/** Every rock of one chunk, deterministic in its index. */
import { rockClearance } from '../landmarks/clearing';
import { siteInfluence } from '../sites';
import { CHUNK_LENGTH, type Lod } from '../chunkTypes';
import { bridgeInCell } from '../terrain';
import { roadCutRocks, seaCliffRocks, CUT_CLEARANCE } from './placeFaces';
import { looseRocks, washLooseRocks } from './placeLoose';
import type { RockInstance } from './rockInstance';
import { toRoadCoords } from '../road';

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
  const { u } = toRoadCoords(rock.matrix[12]!, rock.matrix[14]!);
  if (u > 0) return rock;
  const over = u + reachTowardsRoad(rock) + CUT_CLEARANCE;
  if (over <= 0) return rock;
  const matrix = [...rock.matrix];
  matrix[12] = matrix[12]! - over;
  return { ...rock, matrix, centre: [rock.centre[0] - over, rock.centre[1], rock.centre[2]] };
}

/** No boulder lands on a building, lawn or lookout. */
function offSites(rock: RockInstance): boolean {
  const { s, u } = toRoadCoords(rock.matrix[12]!, rock.matrix[14]!);
  return siteInfluence(s, u, 1.15 + rock.radius / 12).weight < 0.5;
}

export function rocksForChunk(index: number, lod: Lod): RockInstance[] {
  const clear = rockClearance(index);
  const offTracks = (rock: RockInstance): boolean => {
    const m = rock.matrix;
    const { s, u } = toRoadCoords(m[12]!, m[14]!);
    return clear(s, u, (Math.abs(m[0]!) + Math.abs(m[8]!)) / 2);
  };
  return [
    ...seaCliffRocks(index, lod),
    ...roadCutRocks(index, lod).map(keepClear),
    ...looseRocks(index, lod, creekNear(index)),
  ].filter(offSites).filter(offTracks);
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
