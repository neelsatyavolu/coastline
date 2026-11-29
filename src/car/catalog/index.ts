/** Every car that can be driven. */
import { LT765 } from './765lt';
import { EMIRA } from './emira';
import { F296 } from './f296';
import { GT3 } from './gt3';
import { GT3RS } from './gt3rs';
import { JESKO } from './jesko';
import { NEVERA } from './nevera';
import { ONE1 } from './one1';
import { P1 } from './p1';
import { SUPRA } from './supra';
import { TAYCAN } from './taycan';
import type { CarEntry } from './types';
import { VANQUISH } from './vanquish';
import { W1 } from './w1';

export const CARS: readonly CarEntry[] = [GT3, VANQUISH, EMIRA, TAYCAN, P1, LT765, W1, NEVERA, ONE1, JESKO, GT3RS, F296, SUPRA];

/** The car with this id, or the GT3: ids may come from old or damaged saved data. */
export function carById(id: string): CarEntry {
  return CARS.find((car) => car.spec.id === id) ?? GT3;
}
