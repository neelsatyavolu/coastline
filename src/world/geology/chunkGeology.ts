/** Everything geological about one chunk, as plain data that a worker can send. */
import { CHUNK_LENGTH, type Lod } from '../chunkTypes';
import { sunVisibility, type SunDirection } from '../sunShadow';
import { FALL_SPACING, cliffFallData, cliffFallInCell, creekData, type CreekData } from './creek';
import { landformGeometry, landformsInChunk } from './landforms';
import { creekNear, rocksForChunk } from './placements';
import type { RockInstance } from './rockInstance';

export interface StackData {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly splat: Float32Array;
  readonly index: Uint32Array;
}

export interface ChunkGeology {
  readonly rocks: readonly RockInstance[];
  /** Baked sun visibility per rock. */
  readonly sun: Float32Array;
  readonly stacks: readonly StackData[];
  /** The bridge creek and any cliff fall; only on detailed chunks. */
  readonly water: readonly CreekData[];
}

export interface GeologyRequest {
  readonly id: number;
  readonly index: number;
  readonly lod: Lod;
  readonly sun: SunDirection;
}

export interface GeologyReply extends ChunkGeology {
  readonly id: number;
}

function stackData(index: number): StackData[] {
  return landformsInChunk(index).map((form) => {
    const geometry = landformGeometry(form, index * CHUNK_LENGTH);
    return {
      position: geometry.getAttribute('position').array as Float32Array,
      normal: geometry.getAttribute('normal').array as Float32Array,
      splat: geometry.getAttribute('splat').array as Float32Array,
      index: new Uint32Array(geometry.index!.array),
    };
  });
}

export function bakeRock(rock: RockInstance, sun: SunDirection): number {
  // Sample just in front of cliff faces so they don't shade themselves.
  const [fx, fz] = rock.face ?? [0, 0];
  const stand = rock.face ? Math.min(3, rock.radius * 0.4) : 0;
  return sunVisibility(
    rock.centre[0] + fx * stand, rock.centre[1] + Math.min(1.5, rock.radius * 0.3),
    rock.centre[2] + fz * stand, sun,
  );
}

/** Each stream belongs to the one chunk holding its middle or its lip. */
function chunkWater(index: number): CreekData[] {
  const s0 = index * CHUNK_LENGTH;
  const owns = (s: number | null): s is number => s !== null && Math.floor(s / CHUNK_LENGTH) === index;
  const creek = creekNear(index);
  const fall = cliffFallInCell(Math.floor(s0 / FALL_SPACING));
  const next = cliffFallInCell(Math.floor((s0 + CHUNK_LENGTH) / FALL_SPACING));
  const spring = owns(fall) ? fall : owns(next) ? next : null;
  return [
    ...(owns(creek) ? [creekData(creek, s0)] : []),
    ...(spring === null ? [] : [cliffFallData(spring, s0)]),
  ];
}

export function chunkGeology(index: number, lod: Lod, sun: SunDirection): ChunkGeology {
  const rocks = rocksForChunk(index, lod);
  return {
    rocks,
    sun: Float32Array.from(rocks, (rock) => bakeRock(rock, sun)),
    stacks: stackData(index),
    water: lod === 0 ? chunkWater(index) : [],
  };
}

/** The buffers of a reply, so they can be handed over without copying. */
export function geologyBuffers(chunk: ChunkGeology): ArrayBuffer[] {
  const stacks = chunk.stacks.flatMap((s) => [s.position, s.normal, s.splat, s.index]);
  const water = chunk.water.flatMap((w) => [w.position, w.flow, w.index]);
  return [chunk.sun, ...stacks, ...water].map((a) => a.buffer as ArrayBuffer);
}
