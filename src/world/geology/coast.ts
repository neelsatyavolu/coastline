/**
 * Small landforms of the coast: strata ledges, sand coves and the creeks under
 * the bridges. Pure functions of road coordinates, shared by the heightfield,
 * its mesh and the rocks that dress it.
 */
import { lerp, smoothstep } from '../../core/math';
import { noise1, noise2 } from '../../core/noise';

/** 0 under a plain cliff, 1 in a cove with a beach at its foot. */
export const coveFactor = (s: number): number => smoothstep(0.16, 0.46, noise1(s / 240, 67));

/** Fraction of the cliff run where a cove's beach meets the rock. */
export const BEACH_FOOT = 0.4;

/** Height of a cove's beach `beyond` metres seaward of its upper edge. */
export function beachHeight(s: number, beyond: number): number {
  const cusps = noise2(s / 11, beyond / 14, 69) * 0.35;
  return 3.1 - Math.max(0, beyond) * 0.12 + cusps;
}

/** Pulls a cliff height towards alternating ledges and risers of tilted strata. */
export function strataLedges(s: number, y: number, amount: number): number {
  const band = 5.2;
  const warp = noise2(s / 41, y / 23, 68) * 2.4 + noise1(s / 170, 70) * 3;
  const at = (y + warp) / band;
  const floor = Math.floor(at);
  const stepped = (floor + smoothstep(0.2, 0.8, at - floor)) * band - warp;
  return lerp(y, stepped, 0.75 * amount);
}

/** Narrow gullies that split the sea cliff, 0 on open face and 1 deep inside one. */
export function cliffCleft(s: number, t: number): number {
  const wander = noise2(s / 29, t * 2.2, 80) * 0.5;
  return smoothstep(0.3, 0.02, Math.abs(noise2(s / 21 + wander, t * 0.9, 79)))
    * smoothstep(0.03, 0.3, t) * smoothstep(0.97, 0.7, t);
}

/** Sideways push of the sea cliff mesh that makes buttresses and undercuts. */
export function cliffJut(s: number, t: number): number {
  const shape = Math.sin(Math.PI * Math.min(0.97, Math.max(0, t)));
  const ragged = (noise2(s / 6.5, t * 7, 61) * 2.4 + noise2(s / 19, t * 11, 66) * 2.1) * shape;
  // Great ribs with sharp noses, standing furthest out low down and fading before the water.
  const rib = 1 - Math.min(1, Math.abs(noise2(s / 34 + t * 0.35, t * 1.4, 78)) * 1.8);
  const mass = (rib * rib - 0.4) * 8.5 * smoothstep(0.02, 0.4, t) * smoothstep(0.99, 0.72, t);
  return ragged + mass - cliffCleft(s, t) * 3.6;
}

/** Distance down the road of the creek bed under a bridge, `u` metres to the side. */
export const creekS = (bridgeCentre: number, u: number): number => bridgeCentre + noise1(u / 23, 71) * 6;

/** Where the inland waterfall of each creek drops, as lateral offsets. */
export const FALLS_TOP = -53;
export const FALLS_FOOT = -46;
export const FALLS_HEIGHT = 11;
