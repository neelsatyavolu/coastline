/**
 * What a town driver sees in the way: the road it is about to drive, round the
 * corner included, held against the true shape of whatever stands on it.
 */
import { clamp } from '../../core/math';

/** A spot on the way ahead, and which way it leads there. */
export interface Step { readonly x: number; readonly z: number; readonly tx: number; readonly tz: number }

export interface Shape {
  readonly x: number; readonly z: number; readonly heading: number;
  readonly halfLength: number; readonly halfWidth: number;
}

/** Metres between the spots looked at. */
export const STRIDE = 1.5;
/** Metres moved across for each metre driven while going round something, unless told otherwise. */
const VEER = 0.3;
/** Right beside something, a driver creeps by with this much room, metres. */
const SNUG = 0.08;

/** How far a body reaches along and across a direction it is turned `angle` from. */
export function reaches(halfLength: number, halfWidth: number, angle: number): { along: number; across: number } {
  const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  return { along: halfLength * c + halfWidth * s, across: halfLength * s + halfWidth * c };
}

/**
 * Metres a car can drive along `way` before it would touch something, moving
 * across from `shift` to `target` as it goes; Infinity if the whole way is clear.
 */
export function clearFor(
  way: readonly Step[], shift: number, target: number, own: { halfLength: number; halfWidth: number },
  things: readonly Shape[], margin: number, veer = VEER,
): number {
  let nearest = Infinity;
  for (const thing of things) {
    for (let i = 0; i < way.length; i++) {
      const d = i * STRIDE;
      if (d >= nearest) break;
      const p = way[i]!;
      const at = shift + clamp(target - shift, -d * veer, d * veer);
      const dx = thing.x - (p.x - p.tz * at), dz = thing.z - (p.z + p.tx * at);
      const reach = own.halfLength + thing.halfLength + own.halfWidth + thing.halfWidth;
      if (dx * dx + dz * dz > reach * reach) continue;
      const along = dx * p.tx + dz * p.tz;
      const across = dz * p.tx - dx * p.tz;
      const size = reaches(thing.halfLength, thing.halfWidth, thing.heading - Math.atan2(p.tx, -p.tz));
      if (Math.abs(along) >= own.halfLength + size.along || Math.abs(across) >= own.halfWidth + size.across + (i < 3 ? (i === 0 ? 0 : SNUG) : margin)) continue;
      // Already touching it, and not with the nose: stopping would not help.
      if (i === 0 && along < own.halfLength) break;
      nearest = d;
      break;
    }
  }
  return nearest;
}
