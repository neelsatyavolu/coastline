/** Contact shadow of a motorcycle: a dark patch under each tyre and a faint one between. */
import * as THREE from 'three';

const WIDTH = 32;
const LENGTH = 128;
/** [centre along the length 0..1, half width, half length, darkness], in texture fractions. */
const PATCHES = [[0.22, 0.2, 0.085, 0.8], [0.78, 0.22, 0.095, 0.8], [0.5, 0.34, 0.36, 0.42]] as const;

export function createBikeShadow(): THREE.DataTexture {
  const data = new Uint8Array(WIDTH * LENGTH * 4);
  for (let y = 0; y < LENGTH; y++) {
    for (let x = 0; x < WIDTH; x++) {
      let light = 1;
      for (const [centre, halfWidth, halfLength, dark] of PATCHES) {
        const r = Math.hypot((x / (WIDTH - 1) - 0.5) / halfWidth, (y / (LENGTH - 1) - centre) / halfLength);
        light *= 1 - dark * Math.max(0, 1 - r * r) ** 1.5;
      }
      const value = Math.round(light * 255);
      data.set([value, value, value, 255], (y * WIDTH + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, WIDTH, LENGTH);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
