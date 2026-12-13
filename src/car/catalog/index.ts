/** Garage cars and the dedicated highway patrol cruiser. */
import { SPIDER720 } from './720s';
import { LT765 } from './765lt';
import { CZINGER } from './czinger';
import { EMIRA } from './emira';
import { P918 } from './918';
import { F296 } from './f296';
import { GT3 } from './gt3';
import { GT3RS } from './gt3rs';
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

/** The car with this id, or the GT3: ids may come from old or damaged saved data. */
export function carById(id: string): CarEntry {
  if (id === 'patrol') return PATROL;
  return CARS.find((car) => car.spec.id === id) ?? GT3;
}
