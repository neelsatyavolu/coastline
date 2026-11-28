/** Tileable textures generated at startup: wind chop and foam. */
import * as THREE from 'three';
import { TAU, clamp01, smoothstep } from '../../core/math';
import { fbm2, hash, randomStream } from '../../core/noise';

function dataTexture(data: Uint8Array, size: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** Slopes (R, G) and height (B) of a wind-blown surface made of many sine waves. */
export function chopData(size = 256, count = 110): Uint8Array {
  const random = randomStream(4117);
  const table = new Float32Array(size * 2);
  for (let i = 0; i < size; i++) {
    table[i] = Math.sin((TAU * i) / size);
    table[i + size] = Math.cos((TAU * i) / size);
  }
  const waves = Array.from({ length: count }, () => {
    const magnitude = 3 * Math.pow(15, random());
    // Mostly along the wind, with a broad spread for cross chop.
    const angle = (random() + random() + random() - 1.5) * 1.7;
    const kx = Math.round(Math.cos(angle) * magnitude);
    const ky = Math.round(Math.sin(angle) * magnitude);
    return { kx, ky, amplitude: Math.pow(Math.max(1, Math.hypot(kx, ky)), -1.75), phase: Math.floor(random() * size) };
  });
  const dx = new Float32Array(size * size);
  const dy = new Float32Array(size * size);
  const h = new Float32Array(size * size);
  const mask = size - 1;
  for (const { kx, ky, amplitude, phase } of waves) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const p = (kx * x + ky * y + phase) & mask;
        const s = table[p]!;
        const c = table[p + size]!;
        // A second harmonic pinches the crests.
        const c2 = c * c - s * s;
        const s2 = 2 * s * c;
        h[i] = h[i]! + amplitude * (c + 0.22 * c2);
        const slope = -amplitude * (s + 0.44 * s2);
        dx[i] = dx[i]! + slope * kx;
        dy[i] = dy[i]! + slope * ky;
      }
    }
  }
  const rms = Math.sqrt(dx.reduce((n, v, i) => n + v * v + dy[i]! * dy[i]!, 0) / dx.length) || 1;
  const peak = h.reduce((n, v) => Math.max(n, Math.abs(v)), 0) || 1;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    data.set([
      127.5 + 127.5 * Math.max(-1, Math.min(1, (dx[i]! / rms) * 0.42)),
      127.5 + 127.5 * Math.max(-1, Math.min(1, (dy[i]! / rms) * 0.42)),
      127.5 + 127.5 * (h[i]! / peak),
      255,
    ], i * 4);
  }
  return data;
}

/** Distance to the two nearest of a wrapping grid of random points. */
function cells(x: number, y: number, count: number, seed: number): [number, number] {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let first = 9;
  let second = 9;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const wx = ((cx % count) + count) % count;
      const wy = ((cy % count) + count) % count;
      const key = wx + wy * count;
      const d = Math.hypot(cx + hash(key, seed) - x, cy + hash(key, seed + 1) - y);
      if (d < first) { second = first; first = d; } else if (d < second) second = d;
    }
  }
  return [first, second];
}

/** Smooth noise that wraps on the unit square. */
function wrapped(u: number, v: number, scale: number, seed: number): number {
  const at = (ox: number, oy: number): number => fbm2((u - ox) * scale, (v - oy) * scale, 4, seed);
  return at(0, 0) * (1 - u) * (1 - v) + at(1, 0) * u * (1 - v) + at(0, 1) * (1 - u) * v + at(1, 1) * u * v;
}

/** Value noise on a lattice of `count` points that wraps on the unit square. */
function lattice(count: number, seed: number): (u: number, v: number) => number {
  const grid = Float32Array.from({ length: count * count }, (_, i) => hash(i, seed));
  return (u, v) => {
    // Never negative: `u` and `v` start a whole tile in.
    const x = (u + 1) * count;
    const y = (v + 1) * count;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const left = x0 % count;
    const right = (x0 + 1) % count;
    const low = (y0 % count) * count;
    const high = ((y0 + 1) % count) * count;
    const top = grid[low + left]! + (grid[low + right]! - grid[low + left]!) * sx;
    return top + (grid[high + left]! + (grid[high + right]! - grid[high + left]!) * sx - top) * sy;
  };
}

/** Foam lace (R), bubbles (G) and broad clumps (B). */
export function foamData(size = 384): Uint8Array {
  // The slow noise is computed coarsely and read back smoothly.
  const coarse = 96;
  const field = (scale: number, seed: number): ((u: number, v: number) => number) => {
    const grid = Float32Array.from({ length: coarse * coarse }, (_, i) =>
      wrapped((i % coarse) / coarse, Math.floor(i / coarse) / coarse, scale, seed));
    return (u, v) => {
      const x = u * coarse;
      const y = v * coarse;
      const x0 = Math.floor(x) % coarse;
      const y0 = Math.floor(y) % coarse;
      const x1 = (x0 + 1) % coarse;
      const y1 = (y0 + 1) % coarse;
      const fx = x - Math.floor(x);
      const fy = y - Math.floor(y);
      const top = grid[y0 * coarse + x0]! * (1 - fx) + grid[y0 * coarse + x1]! * fx;
      const bottom = grid[y1 * coarse + x0]! * (1 - fx) + grid[y1 * coarse + x1]! * fx;
      return top * (1 - fy) + bottom * fy;
    };
  };
  const warpX = field(5, 311);
  const warpY = field(5, 347);
  const clump = field(4, 383);
  const swelling = lattice(7, 401);
  const wideBreak = lattice(13, 409);
  const narrowBreak = lattice(29, 419);
  const [soft, mid, fine] = [lattice(17, 421), lattice(43, 431), lattice(101, 433)];
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const wu = u + warpX(u, v) * 0.09;
      const wv = v + warpY(u, v) * 0.09;
      const [a1, a2] = cells(wu * 9, wv * 9, 9, 5);
      const [b1, b2] = cells(wu * 23, wv * 23, 23, 17);
      const [c1] = cells(wu * 52, wv * 52, 52, 29);
      // Remains of the web left by breaking water: walls that swell, thin out
      // and break off, so no net of closed cells shows.
      const swell = swelling(wu, wv);
      const wide = clamp01(1 - (a2 - a1) * (1.1 + 4.2 * swell)) * smoothstep(0.28, 0.72, wideBreak(wu, wv));
      const narrow = clamp01(1 - (b2 - b1) * (1.5 + 3.5 * (1 - swell))) * smoothstep(0.34, 0.76, narrowBreak(wu, wv));
      const web = Math.max(wide, narrow * 0.85);
      // Soft churn and grain between the walls.
      const churn = soft(wu, wv) * 0.5 + mid(wu, wv) * 0.32 + fine(u, v) * 0.18;
      const lace = clamp01(web * 0.5 + (churn - 0.5) * 1.15 + 0.4 - c1 * 0.1 + clump(u, v) * 0.18);
      const bubbles = clamp01((1 - c1 * 1.25) * 0.8 + (1 - b1) * 0.35);
      data.set([lace * 255, bubbles * 255, clamp01(0.5 + clump(u, v) * 1.15) * 255, 255], (y * size + x) * 4);
    }
  }
  return data;
}

export const chopTexture = (): THREE.DataTexture => dataTexture(chopData(), 256);
export const foamTexture = (): THREE.DataTexture => dataTexture(foamData(), 384);
