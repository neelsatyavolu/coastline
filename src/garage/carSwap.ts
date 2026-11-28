/**
 * Changing the car on the road. Loads can finish out of order when the player
 * flicks through the garage: only the car asked for last is installed, and
 * every model loaded on the way is freed at once.
 */
import { carById } from '../car/catalog';
import type { CarEntry, CarId } from '../car/catalog/types';

export interface CarSwap {
  /** The car on the road now. */
  readonly current: CarId;
  /** A load is on the way. */
  readonly busy: boolean;
  /**
   * Resolves true once this car is on the road, false when a later request
   * replaced it or it was already there. Rejects if loading it failed and it
   * is still the car asked for last.
   */
  request(entry: CarEntry): Promise<boolean>;
}

export function createCarSwap<Model extends { dispose(): void }>(
  initial: CarId,
  load: (entry: CarEntry) => Promise<Model>,
  install: (entry: CarEntry, model: Model) => void,
  onBusy: (busy: boolean) => void = () => {},
): CarSwap {
  let current = initial;
  let latest = 0;
  let busy = false;
  const setBusy = (next: boolean): void => {
    if (busy === next) return;
    busy = next;
    onBusy(next);
  };

  return {
    get current() { return current; },
    get busy() { return busy; },
    async request(entry) {
      const ticket = ++latest;
      if (entry.spec.id === current) {
        setBusy(false);
        return false;
      }
      setBusy(true);
      let model: Model;
      try {
        model = await load(entry);
      } catch (error) {
        if (ticket !== latest) return false;
        setBusy(false);
        throw error;
      }
      if (ticket !== latest) {
        model.dispose();
        return false;
      }
      install(entry, model);
      current = entry.spec.id;
      setBusy(false);
      return true;
    },
  };
}

/**
 * The car to start in: the chosen one, or the GT3 (the default) when that will
 * not load, so a broken or missing model never stops the game starting.
 */
export async function firstCar<Model>(
  chosen: CarEntry, load: (entry: CarEntry) => Promise<Model>,
): Promise<{ entry: CarEntry; model: Model }> {
  try {
    return { entry: chosen, model: await load(chosen) };
  } catch (error) {
    const fallback = carById('gt3');
    if (chosen === fallback) throw error;
    console.error(`The ${chosen.spec.name} could not be loaded; starting in the ${fallback.spec.name}.`, error);
    return { entry: fallback, model: await load(fallback) };
  }
}
