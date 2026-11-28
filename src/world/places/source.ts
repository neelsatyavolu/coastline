/**
 * Keeps the place models of the chunks around the car ready: the worker builds
 * them well before the world asks, so a town arrives without a stall. A chunk
 * asked for before its model is back (at start, or after a jump) is built here.
 */
import { buildPlacesModel, hasPlaces, type PlacesModel } from './model';

/** Chunks modelled ahead of the car: beyond the farthest the world draws (32). */
const AHEAD = 40;
/** Kept behind the car, past where chunks drop to the distant model (-3). */
const BEHIND = 5;

export interface PlacesSource {
  /** The model for a chunk, or null when it has no places. */
  get(index: number): PlacesModel | null;
  /** Call as the car moves: asks for the models coming up and forgets the ones left behind. */
  ahead(centre: number): void;
}

export function createPlacesSource(): PlacesSource {
  const ready = new Map<number, PlacesModel | null>();
  const pending = new Set<number>();
  let worker: Worker | null = null;
  if (typeof Worker !== 'undefined') try {
    worker = new Worker(new URL('./places.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<{ index: number; model: PlacesModel | null }>) => {
      pending.delete(data.index);
      ready.set(data.index, data.model);
    };
    worker.onerror = (event) => {
      // Building on the main thread still works, only with a stall at each town.
      console.error(`Town builder stopped: ${event.message}`);
      worker = null;
      pending.clear();
    };
  } catch (error) {
    console.error('Town builder could not start.', error);
    worker = null;
  }

  return {
    get(index) {
      if (ready.has(index)) return ready.get(index)!;
      const model = buildPlacesModel(index);
      ready.set(index, model);
      return model;
    },
    ahead(centre) {
      for (const index of ready.keys()) if (index < centre - BEHIND || index > centre + AHEAD) ready.delete(index);
      if (!worker) return;
      for (let index = centre - BEHIND; index <= centre + AHEAD; index++) {
        if (ready.has(index) || pending.has(index)) continue;
        if (!hasPlaces(index)) {
          ready.set(index, null);
          continue;
        }
        pending.add(index);
        worker.postMessage(index);
      }
    },
  };
}
