/** Bakes how much direct sun reaches a point, by marching over the heightfield. */
import { clamp01 } from '../core/math';
import { roadY, toRoadCoords } from './road';
import { narrow } from './lanes';
import { terrainHeight } from './terrain';
import { TUNNEL_COVER, inTunnel } from './tunnels';

export type SunDirection = readonly [number, number, number];

/** The part of the world the sun's shadow map covers: metres to each side of the car, and the depths from a light `back` metres up the sun. */
export const SHADOW_BOX = { reach: 46, back: 120, near: 10, far: 260 } as const;

/**
 * Whether something `radius` metres across the middle, at an offset from the car, can throw
 * a shadow into that map.
 */
export function castsIntoBox(x: number, y: number, z: number, radius: number, [sx, sy, sz]: SunDirection): boolean {
  const { reach, back, near, far } = SHADOW_BOX;
  // Along the sun, level across it, and what is left: the map's three axes.
  const along = x * sx + y * sy + z * sz;
  const across = (x * sz - z * sx) / (Math.hypot(sx, sz) || 1);
  const up = Math.sqrt(Math.max(0, x * x + y * y + z * z - along * along - across * across));
  const depth = back - along;
  return Math.abs(across) < reach + radius && up < reach + radius && depth > near - radius && depth < far + radius;
}

const STEPS = [2.5, 6, 12, 21, 34, 54, 85, 135, 215, 330] as const;

/** 1 in full sun, 0 in the shadow of a hill or cliff. */
export function sunVisibility(x: number, y: number, z: number, sun: SunDirection): number {
  let visibility = 1;
  for (const step of STEPS) {
    const px = x + sun[0] * step;
    const py = y + 0.35 + sun[1] * step;
    const s = -(z + sun[2] * step);
    const u = narrow(s, toRoadCoords(px, -s).u);
    // Under a tunnel's roof the ray is inside the headland.
    const roof = inTunnel(s) && u > -14 && u < 9 ? roadY(s) + TUNNEL_COVER : -Infinity;
    const clearance = Math.min(py - terrainHeight(s, u), py - roof);
    // A soft penumbra that widens with distance from the occluder.
    visibility = Math.min(visibility, clamp01(clearance / (0.35 + step * 0.035) + 0.5));
    if (visibility === 0) break;
  }
  return visibility;
}
