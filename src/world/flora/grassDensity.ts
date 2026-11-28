/** How much of the grass is drawn with distance, shared by the CPU and the shader. */

/** Full density this close to the camera. */
const NEAR = 11;
/** No blades beyond this distance at full quality. */
export const GRASS_FAR = 56;

/** Share of clumps drawn at `distance`, falling steadily from 1 to 0. */
export function grassKeep(distance: number, reach = 1): number {
  const d = distance / reach;
  const thinning = Math.min(1, Math.pow(NEAR / Math.max(d, 0.001), 1.35));
  const t = Math.min(1, Math.max(0, (d - GRASS_FAR * 0.7) / (GRASS_FAR * 0.3)));
  return thinning * (1 - t * t * (3 - 2 * t));
}

export const GRASS_KEEP_GLSL = /* glsl */ `
float grassKeep(float distance, float reach) {
  float d = distance / reach;
  float thinning = min(1.0, pow(${NEAR}.0 / max(d, 0.001), 1.35));
  return thinning * (1.0 - smoothstep(${(GRASS_FAR * 0.7).toFixed(2)}, ${GRASS_FAR.toFixed(1)}, d));
}
`;
