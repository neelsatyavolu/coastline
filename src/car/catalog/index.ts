/** Every car that can be driven. */
import { EMIRA } from './emira';
import { GT3 } from './gt3';
import type { CarEntry } from './types';
import { VANQUISH } from './vanquish';

export const CARS: readonly CarEntry[] = [GT3, VANQUISH, EMIRA];

/** The car with this id, or the GT3: ids may come from old or damaged saved data. */
export function carById(id: string): CarEntry {
  return CARS.find((car) => car.spec.id === id) ?? GT3;
}
