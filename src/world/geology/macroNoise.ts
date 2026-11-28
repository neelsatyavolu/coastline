/** A small tiling noise texture that breaks up repetition in rock and ground. */
import * as THREE from 'three';
import { hash } from '../../core/noise';

/** Lattice cells across the tile for each of the four channels. */
const CELLS = [4, 8, 16, 32] as const;

const fade = (t: number): number => t * t * (3 - 2 * t);

/** Value noise that repeats every `cells` lattice cells; `x` and `y` in [0, 1). */
export function periodicNoise(x: number, y: number, cells: number, seed: number): number {
  const px = x * cells;
  const py = y * cells;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = fade(px - ix);
  const fy = fade(py - iy);
  const at = (i: number, j: number): number =>
    hash((((i % cells) + cells) % cells) + (((j % cells) + cells) % cells) * 4099, seed);
  const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * fx;
  const bottom = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * fx;
  return top + (bottom - top) * fy;
}

let shared: THREE.DataTexture | null = null;

/** Four independent fractal noises in RGBA, each centred on 0.5. */
export function macroNoise(size = 256): THREE.DataTexture {
  if (shared) return shared;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      CELLS.forEach((cells, c) => {
        let value = 0;
        let total = 0;
        for (let octave = 0, weight = 1; octave < 3; octave++, weight *= 0.55) {
          value += weight * periodicNoise(x / size, y / size, cells << octave, 620 + c * 7 + octave);
          total += weight;
        }
        const stretched = (value / total - 0.5) * 1.5 + 0.5;
        data[(y * size + x) * 4 + c] = Math.max(0, Math.min(255, Math.round(stretched * 255)));
      });
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  shared = texture;
  return texture;
}
