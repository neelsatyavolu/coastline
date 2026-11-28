/**
 * Spike strips: laid across a roadblock's gap from level 4. Driving over one
 * tears the tyres for SPIKE_SECONDS, leaving FLAT_GRIP of the grip.
 */
import { FLAT_GRIP, type CarState } from '../car/physics';
import type { CarSpec } from '../car/catalog/types';
import { overlap, playerBox, type Box } from '../traffic/sim/collision';

export const SPIKE_SECONDS = 12;
export const SPIKE_GRIP = FLAT_GRIP;
/** Depth of the strip along the road, metres. */
export const SPIKE_DEPTH = 0.7;

export const spikeTyres = (car: CarState): CarState => ({ ...car, flat: SPIKE_SECONDS });

/** Whether the car's footprint is over the strip. */
export const onSpikes = (spec: CarSpec, car: CarState, strip: Box): boolean => overlap(playerBox(spec, car), strip) !== null;
