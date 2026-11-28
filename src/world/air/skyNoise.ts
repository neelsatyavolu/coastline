/** A small tileable noise texture for drifting cloud, generated at startup. */
import { hash } from '../../core/noise';

export const NOISE_SIZE = 256;

/** Value noise that repeats every `period` lattice cells. */
export function tiledNoise(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const wrap = (n: number): number => ((n % period) + period) % period;
  const at = (i: number, j: number): number => hash(wrap(x0 + i) + wrap(y0 + j) * 1031, seed);
  const near = at(0, 0) + (at(1, 0) - at(0, 0)) * ux;
  const far = at(0, 1) + (at(1, 1) - at(0, 1)) * ux;
  return near + (far - near) * uy;
}

function layered(u: number, v: number, base: number, octaves: number, seed: number): number {
  let sum = 0;
  let weight = 0;
  for (let i = 0; i < octaves; i++) {
    const period = base << i;
    const amplitude = 0.55 ** i;
    sum += tiledNoise(u * period, v * period, period, seed + i) * amplitude;
    weight += amplitude;
  }
  return sum / weight;
}

/** RGBA: two broad cloud fields, fine breakup and a very broad coverage field. */
export function cloudNoise(size = NOISE_SIZE): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const channels = [
        layered(u, v, 8, 5, 610), layered(u, v, 8, 5, 630), layered(u, v, 32, 3, 650), layered(u, v, 4, 3, 670),
      ];
      // Stretch the middle of the range, where fbm values bunch up.
      channels.forEach((value, c) => {
        data[(y * size + x) * 4 + c] = Math.round(Math.min(1, Math.max(0, (value - 0.5) * 1.5 + 0.5)) * 255);
      });
    }
  }
  return data;
}
