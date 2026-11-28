/**
 * Changing the car on the road. Loads can finish out of order when the player
 * flicks through the garage: only the car asked for last is installed, and
 * every model loaded on the way is freed at once.
 */
import type { CarEntry, CarId } from '../car/catalog/types';

export interface CarSwap {
  /** The car on the road now. */
  readonly current: CarId;
  /** A load is on the way. */
  readonly busy: boolean;
  /**
   * Resolves true once this car is on the road, false when a later request
   * replaced it or it was already there. Rejects if loading it failed.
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
        if (ticket === latest) setBusy(false);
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
