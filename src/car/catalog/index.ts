/** Every car that can be driven. */
import { EMIRA } from './emira';
import { GT3 } from './gt3';
import { TAYCAN } from './taycan';
import { P1 } from './p1';
import { LT765 } from './765lt';
import { W1 } from './w1';
import type { CarEntry } from './types';
import { VANQUISH } from './vanquish';

export const CARS: readonly CarEntry[] = [GT3, VANQUISH, EMIRA, TAYCAN, P1, LT765, W1];

/** The car with this id, or the GT3: ids may come from old or damaged saved data. */
export function carById(id: string): CarEntry {
  return CARS.find((car) => car.spec.id === id) ?? GT3;
}
