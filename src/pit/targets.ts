/** The vehicles on the road that can be PITted, as the PIT rule sees them. */
import type { PitTarget } from '../car/pit';
import { PIT_MASS } from '../traffic/sim/collision';
import { headingOf, worldX, type Vehicle } from '../traffic/sim/state';
import { specOf } from '../traffic/specs';

/** Heavy vehicles are left out, as is the race rival (whose id is below zero). */
export const pitTargets = (vehicles: readonly Vehicle[]): PitTarget[] =>
  vehicles.filter((v) => v.id > 0 && v.stun === 0 && specOf(v.kind).mass <= PIT_MASS).map((v) => {
    const spec = specOf(v.kind);
    const heading = headingOf(v);
    return {
      id: v.id, x: worldX(v), z: -v.s, heading, halfLength: spec.length / 2, halfWidth: spec.width / 2,
      vx: Math.sin(heading) * v.v, vz: -Math.cos(heading) * v.v,
    };
  });
