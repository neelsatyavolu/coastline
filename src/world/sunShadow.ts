/** Bakes how much direct sun reaches a point, by marching over the heightfield. */
import { clamp01 } from '../core/math';
import { roadSlopeX, roadX, roadY } from './road';
import { narrow } from './lanes';
import { terrainHeight } from './terrain';
import { TUNNEL_COVER, inTunnel } from './tunnels';

export type SunDirection = readonly [number, number, number];

const STEPS = [2.5, 6, 12, 21, 34, 54, 85, 135, 215, 330] as const;

/** 1 in full sun, 0 in the shadow of a hill or cliff. */
export function sunVisibility(x: number, y: number, z: number, sun: SunDirection): number {
  let visibility = 1;
  for (const step of STEPS) {
    const px = x + sun[0] * step;
    const py = y + 0.35 + sun[1] * step;
    const s = -(z + sun[2] * step);
    const u = narrow(s, (px - roadX(s)) / Math.hypot(1, roadSlopeX(s)));
    // Under a tunnel's roof the ray is inside the headland.
    const roof = inTunnel(s) && u > -14 && u < 9 ? roadY(s) + TUNNEL_COVER : -Infinity;
    const clearance = Math.min(py - terrainHeight(s, u), py - roof);
    // A soft penumbra that widens with distance from the occluder.
    visibility = Math.min(visibility, clamp01(clearance / (0.35 + step * 0.035) + 0.5));
    if (visibility === 0) break;
  }
  return visibility;
}
