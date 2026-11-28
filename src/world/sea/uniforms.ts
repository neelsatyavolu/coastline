/** State shared between the water, the wash on the rocks and the sea feature. */
import * as THREE from 'three';

/** How many boats can drag a wake across the water. */
export const WAKES = 6;
/** Shore distance and render origins wrap on this, a multiple of every tile. */
export const ORIGIN_WRAP = 30720;

export const seaUniforms = {
  uTime: { value: 0 },
  /** Render origin, wrapped: distance down the road is `uOrigin - z`. */
  uOrigin: { value: 0 },
  /** Render-space Z range for which the shore textures are filled in. */
  uShoreSpan: { value: new THREE.Vector2(1, -1) },
  uShoreLine: { value: null as THREE.Texture | null },
  uShoreField: { value: null as THREE.Texture | null },
  uChop: { value: null as THREE.Texture | null },
  uFoamMap: { value: null as THREE.Texture | null },
  /** Per boat: x, z, heading as an angle in the XZ plane, wake length. */
  uWakes: { value: Array.from({ length: WAKES }, () => new THREE.Vector4()) },
  /** 1 for full detail, 0 on the low quality setting. */
  uDetail: { value: 1 },
};

export const seaSettings = { low: false };
