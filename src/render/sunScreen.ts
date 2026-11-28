/** Where the sun lands on screen, and how strongly the lens should react to it. */
import { smoothstep } from '../core/math';

export interface SunScreen {
  /** Texture coordinates of the sun; may lie outside 0 to 1. */
  u: number;
  v: number;
  /** 0 when the sun is behind or far outside the frame, 1 when well inside. */
  strength: number;
}

/**
 * Projects a view-space direction with a perspective matrix given as the 16
 * column-major elements. Writes into `out` so nothing is allocated per frame.
 */
export function projectSun(
  x: number, y: number, z: number, projection: ArrayLike<number>, out: SunScreen,
): SunScreen {
  const facing = -z / Math.max(1e-6, Math.hypot(x, y, z));
  if (facing <= 0.15) {
    out.u = out.v = 0.5;
    out.strength = 0;
    return out;
  }
  const ndcX = (projection[0]! * x + projection[8]! * z) / -z;
  const ndcY = (projection[5]! * y + projection[9]! * z) / -z;
  out.u = ndcX * 0.5 + 0.5;
  out.v = ndcY * 0.5 + 0.5;
  const reach = Math.max(Math.abs(ndcX), Math.abs(ndcY));
  out.strength = smoothstep(1.75, 0.75, reach) * smoothstep(0.15, 0.55, facing);
  return out;
}
