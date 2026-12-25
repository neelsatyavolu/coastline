/** Mends the cruiser when it stops at the police station or a gas station. */
import { speedOf, type CarState } from '../car/physics';
import { town } from './town/layout';
import type { SiteKind } from './town/sites';

/** Metres from the middle of the site that count as there. */
const REACH: Partial<Record<SiteKind, number>> = { police: 42, gas: 24 };
/** Seconds stopped before it is done. */
const WAIT = 1.2;

export function createRepairs() {
  let stopped = 0;
  let near = false;
  return {
    get near() { return near; },
    /** True once, when the work is done. */
    update(car: CarState, health: number, dt: number): boolean {
      near = town().sites.some((site) => {
        const reach = REACH[site.kind];
        return reach !== undefined && Math.hypot(site.x - car.x, site.z - car.z) < reach;
      });
      stopped = near && speedOf(car) < 1.5 && health < 0.97 ? stopped + dt : 0;
      if (stopped < WAIT) return false;
      stopped = 0;
      return true;
    },
    reset() { stopped = 0; near = false; },
  };
}
