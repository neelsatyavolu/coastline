/** Every car that can be driven. */
import { GT3 } from './gt3';
import { JESKO } from './jesko';
import { NEVERA } from './nevera';
import { ONE1 } from './one1';
import type { CarEntry } from './types';

export const CARS: readonly CarEntry[] = [GT3, NEVERA, ONE1, JESKO];

/** The car with this id, or the GT3: ids may come from old or damaged saved data. */
export function carById(id: string): CarEntry {
  return CARS.find((car) => car.spec.id === id) ?? GT3;
}
