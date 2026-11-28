import { CHUNK_LENGTH, type ChunkData, type Lod } from './chunkTypes';
import { clearForLandmarks } from './landmarks/clearing';
import { buildScatter } from './scatter';
import { buildStructures } from './structures';
import type { SunDirection } from './sunShadow';
import { buildFoam, buildRoad, buildTerrain } from './terrainMesh';

export function buildChunk(index: number, lod: Lod, sun: SunDirection): ChunkData {
  const s0 = index * CHUNK_LENGTH;
  return {
    index,
    lod,
    terrain: buildTerrain(s0, lod, sun),
    road: buildRoad(s0, lod, sun),
    foam: buildFoam(s0, lod),
    ...buildStructures(s0, lod),
    scatter: clearForLandmarks(index, buildScatter(index, lod, sun)),
  };
}

/** Every buffer in a chunk, so a worker can hand it over without copying. */
export function transferables(chunk: ChunkData): ArrayBuffer[] {
  const meshes = [chunk.terrain, chunk.road, chunk.foam, chunk.steel, chunk.timber, chunk.concrete];
  const arrays = meshes.flatMap((m) => (m ? [m.position, m.normal, m.uv, m.data, m.index] : []));
  return [...arrays, ...Object.values(chunk.scatter)]
    .filter((a) => a !== undefined)
    .map((a) => a.buffer as ArrayBuffer);
}
