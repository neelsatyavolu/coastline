/** Garage cars and the highway patrol cruisers. */
import { SPIDER720 } from './720s';
import { LT765 } from './765lt';
import { CZINGER } from './czinger';
import { EMIRA } from './emira';
import { P918 } from './918';
import { F296 } from './f296';
import { GT3 } from './gt3';
import { GT3RS } from './gt3rs';
import { HELLCAT } from './hellcat';
import { HUAYRA } from './huayra';
import { JESKO } from './jesko';
import { LAFERRARI } from './laferrari';
import { M4GT3 } from './m4gt3';
import { NEVERA } from './nevera';
import { ONE1 } from './one1';
import { PATROL } from './patrol';
import { P1 } from './p1';
import { REVUELTO } from './revuelto';
import { RB19 } from './rb19';
import { SUPRA } from './supra';
import { TAYCAN } from './taycan';
import type { CarEntry } from './types';
import { VALKYRIE } from './valkyrie';
import { VANQUISH } from './vanquish';
import { W1 } from './w1';

export const CARS: readonly CarEntry[] = [GT3, VANQUISH, EMIRA, TAYCAN, P1, LT765, W1, NEVERA, ONE1, JESKO, GT3RS, F296, SUPRA, CZINGER, VALKYRIE, P918, LAFERRARI, HUAYRA, RB19, M4GT3, SPIDER720, REVUELTO];

/** The cruisers offered in highway patrol, slowest first. */
export const POLICE_CARS: readonly CarEntry[] = [PATROL, HELLCAT];

/** Whether this car is a patrol cruiser, which drives in the patrol city rather than on the coast. */
export const isPolice = (id: string): boolean => POLICE_CARS.some((car) => car.spec.id === id);

/** The car with this id, or the GT3: ids may come from old or damaged saved data. */
export function carById(id: string): CarEntry {
  return CARS.find((car) => car.spec.id === id) ?? POLICE_CARS.find((car) => car.spec.id === id) ?? GT3;
}
