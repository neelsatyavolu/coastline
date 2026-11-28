/**
 * Mirror glass. The sky's environment map is dark below the horizon, so a true
 * reflection in a door mirror (which looks back and down) came out nearly black.
 * Each mirror is instead shaded like a view behind: sky at the top, road below.
 */

import * as THREE from 'three';

/** Multiplies both colours: white in golden light, set by the conditions to follow the sky. */
export const mirrorTint = new THREE.Color(1, 1, 1);

/** Linear RGB. */
export const MIRROR_SKY = [0.62, 0.68, 0.74];
export const MIRROR_ROAD = [0.16, 0.17, 0.18];
/** Share of the mirror's height, from the bottom, where the horizon sits. */
const HORIZON = 0.45;
const BLEND = 0.12;

const sideOf = (x: number): number => (x < -0.3 ? -1 : x > 0.3 ? 1 : 0);

/** Vertex colours for mirror glass, from its positions (x, y, z triples, car frame). */
export function mirrorColours(positions: ArrayLike<number>): Float32Array {
  const count = positions.length / 3;
  // Each mirror (left, middle, right) is shaded over its own height.
  const low = new Map<number, number>();
  const high = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const side = sideOf(positions[i * 3]!);
    const y = positions[i * 3 + 1]!;
    low.set(side, Math.min(low.get(side) ?? Infinity, y));
    high.set(side, Math.max(high.get(side) ?? -Infinity, y));
  }
  const colours = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const side = sideOf(positions[i * 3]!);
    const span = high.get(side)! - low.get(side)! || 1;
    const t = (positions[i * 3 + 1]! - low.get(side)!) / span;
    const sky = Math.min(1, Math.max(0, (t - HORIZON + BLEND) / (2 * BLEND)));
    for (let c = 0; c < 3; c++) colours[i * 3 + c] = MIRROR_ROAD[c]! + (MIRROR_SKY[c]! - MIRROR_ROAD[c]!) * sky;
  }
  return colours;
}
