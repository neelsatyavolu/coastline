/** Close passes in the town, where streets run every way: judged along the way the car is going. */
import type { CarSpec } from '../car/catalog/types';
import { speedOf, type CarState } from '../car/physics';
import { clearance, playerBox, vehicleBox } from '../traffic/sim/collision';
import { NEAR_GAP, NEAR_SPEED } from '../traffic/sim/encounters';
import type { Vehicle } from '../traffic/sim/state';

const WATCH = 12;

export function createNearMisses() {
  /** The smallest gap so far to each car being passed; 0 for one already counted or touched. */
  let passes = new Map<number, number>();
  return {
    /** The cars passed closely in this step: wholly behind now, under NEAR_GAP away at the nearest. */
    step(spec: CarSpec, car: CarState, vehicles: readonly Vehicle[]): number {
      let found = 0;
      const next = new Map<number, number>();
      const fast = speedOf(car) > NEAR_SPEED;
      const own = playerBox(spec, car);
      for (const v of vehicles) {
        const dx = v.u - car.x, dz = -v.s - car.z;
        if (Math.abs(dx) > WATCH || Math.abs(dz) > WATCH) continue;
        const known = passes.get(v.id);
        const ahead = dx * Math.sin(car.heading) - dz * Math.cos(car.heading);
        if (known === undefined && (ahead < 0 || !fast)) continue;
        const gap = v.stun > 0 ? 0 : Math.min(known ?? Infinity, clearance(own, vehicleBox(v)));
        if (ahead < -spec.halfLength - 2 && gap > 0) {
          if (gap < NEAR_GAP && fast) found++;
          next.set(v.id, 0);
        } else next.set(v.id, gap);
      }
      passes = next;
      return found;
    },
    reset() { passes = new Map(); },
  };
}
