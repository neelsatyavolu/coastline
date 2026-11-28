import { lerp } from './math';

/** Deterministic 32-bit integer hash of up to two integers, mapped to [0, 1). */
export function hash(a: number, b = 0): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul((b | 0) + 0x165667b1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Seeded random stream for placing things inside one chunk. */
export function randomStream(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const quintic = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** Smooth 1D gradient noise in about [-1, 1]. */
export function noise1(x: number, seed = 0): number {
  const i = Math.floor(x);
  const f = x - i;
  const g0 = hash(i, seed) * 2 - 1;
  const g1 = hash(i + 1, seed) * 2 - 1;
  return 2 * lerp(g0 * f, g1 * (f - 1), quintic(f));
}

function grad2(ix: number, iy: number, seed: number, dx: number, dy: number): number {
  const angle = hash(ix + Math.imul(iy, 57113), seed) * Math.PI * 2;
  return Math.cos(angle) * dx + Math.sin(angle) * dy;
}

/** Smooth 2D gradient noise in about [-1, 1]. */
export function noise2(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = quintic(fx);
  const top = lerp(grad2(ix, iy, seed, fx, fy), grad2(ix + 1, iy, seed, fx - 1, fy), u);
  const bottom = lerp(
    grad2(ix, iy + 1, seed, fx, fy - 1),
    grad2(ix + 1, iy + 1, seed, fx - 1, fy - 1),
    u,
  );
  return 1.41 * lerp(top, bottom, quintic(fy));
}

export function fbm2(x: number, y: number, octaves: number, seed = 0): number {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amplitude * noise2(x * frequency, y * frequency, seed + i * 31);
    frequency *= 2.03;
    amplitude *= 0.5;
  }
  return sum;
}

/** Sharp-crested noise in [0, 1], used for ridges and rock. `blunt` rounds the crests off. */
export function ridged2(x: number, y: number, octaves: number, seed = 0, blunt = 0): number {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let total = 0;
  for (let i = 0; i < octaves; i++) {
    const raw = noise2(x * frequency, y * frequency, seed + i * 17);
    const n = 1 - (blunt > 0 ? Math.sqrt(raw * raw + blunt * blunt) - blunt : Math.abs(raw));
    sum += amplitude * n * n;
    total += amplitude;
    frequency *= 2.11;
    amplitude *= 0.5;
  }
  return sum / total;
}
