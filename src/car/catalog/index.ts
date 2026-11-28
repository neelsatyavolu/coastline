/** Every car that can be driven. */
import { GT3 } from './gt3';
import { NEVERA } from './nevera';
import type { CarEntry } from './types';

export const CARS: readonly CarEntry[] = [GT3, NEVERA];

/** The car with this id, or the GT3: ids may come from old or damaged saved data. */
export function carById(id: string): CarEntry {
  return CARS.find((car) => car.spec.id === id) ?? GT3;
}
