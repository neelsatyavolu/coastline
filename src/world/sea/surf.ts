/**
 * The rhythm of the surf, shared by the water, the wash on the rocks and the
 * spray so that all three arrive together.
 */
import { TAU, smoothstep } from '../../core/math';

/** Everything along the coast repeats on this distance, which keeps it continuous. */
export const SURF_TILE = 7680;
/** Seconds between breakers. */
export const SURF_PERIOD = 7.5;
/** Metres between breaker lines. */
export const SURF_SPACING = 23;

/** How far through the cycle the coast at `s` is running, in whole waves. */
export const surfLag = (s: number): number =>
  0.9 * Math.sin((TAU * 37 * s) / SURF_TILE) + 0.55 * Math.sin((TAU * 101 * s) / SURF_TILE + 1.7)
  + 0.22 * Math.sin((TAU * 331 * s) / SURF_TILE + 0.4);

const fract = (v: number): number => v - Math.floor(v);

/**
 * Position in the breaker cycle `distance` metres off the shore: 0 as a crest
 * passes, rising to 1 as the next one arrives. Crests move shoreward.
 */
export const surfCycle = (distance: number, s: number, time: number): number =>
  fract(distance / SURF_SPACING + time / SURF_PERIOD + surfLag(s));

/** Water running up the rocks after a hit: a quick rush, then a slow drain. */
export const runUp = (cycle: number): number =>
  smoothstep(0, 0.13, cycle) * (1 - smoothstep(0.13, 0.92, cycle));

export const SURF_GLSL = /* glsl */ `
const float SURF_PERIOD = ${SURF_PERIOD.toFixed(3)};
const float SURF_SPACING = ${SURF_SPACING.toFixed(3)};
float surfLag(float s) {
  float a = ${(TAU / SURF_TILE).toFixed(9)} * s;
  return 0.9 * sin(a * 37.0) + 0.55 * sin(a * 101.0 + 1.7) + 0.22 * sin(a * 331.0 + 0.4);
}
float surfCycle(float distance_, float s, float time) {
  return fract(distance_ / SURF_SPACING + time / SURF_PERIOD + surfLag(s));
}
float runUp(float cycle) {
  return smoothstep(0.0, 0.13, cycle) * (1.0 - smoothstep(0.13, 0.92, cycle));
}
`;
