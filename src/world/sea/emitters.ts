/** Where swell meets stone hard enough to throw spray. */
import { clamp } from '../../core/math';
import { hash } from '../../core/noise';
import { CHUNK_LENGTH } from '../chunkTypes';
import { coveFactor } from '../geology/coast';
import { rockEdge, rocksInChunk } from './rocks';
import { waterlineX } from './shoreField';

export interface Emitter {
  /** Stable identity, so a burst is never moved mid-flight. */
  readonly id: number;
  readonly x: number;
  readonly s: number;
  /** Metres off the shore, which sets when the breaker arrives. */
  readonly offshore: number;
  /** Height and reach of the burst, 0 to about 1.6. */
  readonly power: number;
}

const SHORE_STEP = 20;
const cache = new Map<number, readonly Emitter[]>();

export function emittersInChunk(index: number): readonly Emitter[] {
  const known = cache.get(index);
  if (known) return known;
  const s0 = index * CHUNK_LENGTH;
  const cliffs = Array.from({ length: CHUNK_LENGTH / SHORE_STEP }, (_, i): Emitter | null => {
    const key = index * 64 + i;
    if (hash(key, 611) < 0.45) return null;
    const s = s0 + (i + hash(key, 612)) * SHORE_STEP;
    // Swell runs up a beach; it only bursts against stone.
    if (coveFactor(s) > 0.35) return null;
    return { id: key, x: waterlineX(s) + 0.9, s, offshore: 0, power: 0.45 + hash(key, 613) * 0.75 };
  }).filter((e) => e !== null);
  const rocks = rocksInChunk(index).flatMap((rock, i): Emitter[] => {
    if (rock.kind !== 'stack' || rock.radius < 4) return [];
    const offshore = Math.max(0, rock.x - waterlineX(rock.s));
    // Around the seaward face, where the swell arrives first; big rocks take it
    // in several places.
    const angles = rock.radius > 10 ? [-0.85, 0, 0.85] : [0];
    return angles.map((angle, j) => {
      // Just clear of the stone, so the burst is not born inside it.
      const edge = rockEdge(rock, angle) + 0.4;
      const out = Math.cos(angle) * edge;
      return {
        id: index * 64 + 32 + i * 3 + j, x: rock.x + out, s: rock.s + Math.sin(angle) * edge,
        offshore: offshore + out, power: clamp(rock.radius / 9, 0.6, 1.6) * (j === 1 || angles.length === 1 ? 1 : 0.75),
      };
    });
  });
  const found = [...cliffs, ...rocks];
  if (cache.size > 60) cache.delete(cache.keys().next().value!);
  cache.set(index, found);
  return found;
}

/**
 * Hands the emitters nearest the car to a fixed set of slots. A slot keeps its
 * emitter for as long as it stays among the nearest.
 */
export function assignSlots(
  slots: ReadonlyArray<Emitter | null>, candidates: readonly Emitter[], carS: number,
): Array<Emitter | null> {
  // Looking ahead matters more than looking back.
  const score = (e: Emitter): number => (e.s >= carS - 40 ? e.s - carS : (carS - e.s) * 2.5);
  const wanted = [...candidates].sort((a, b) => score(a) - score(b)).slice(0, slots.length);
  const ids = new Set(wanted.map((e) => e.id));
  const kept = slots.map((e) => (e && ids.has(e.id) ? e : null));
  const held = new Set(kept.flatMap((e) => (e ? [e.id] : [])));
  const waiting = wanted.filter((e) => !held.has(e.id));
  return kept.map((e) => e ?? waiting.shift() ?? null);
}
