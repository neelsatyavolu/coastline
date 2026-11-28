/**
 * The swell: a handful of Gerstner waves shared by the water shader and by
 * anything that floats on it. Wave numbers sit on a 1920 m lattice, so the sea
 * is unchanged when the render origin jumps.
 */
import { TAU, smoothstep } from '../../core/math';

export const WAVE_TILE = 1920;
export const GRAVITY = 9.81;

export interface Wave {
  /** Whole waves per tile along X and Z; the wave travels this way. */
  readonly m: number;
  readonly n: number;
  readonly amplitude: number;
  /** Sideways pull that sharpens crests, as a multiple of the amplitude. */
  readonly steepness: number;
  readonly phase: number;
}

/** Longest first. All run broadly towards the coast (-X). */
export const WAVES: readonly Wave[] = [
  { m: -13, n: 4, amplitude: 0.46, steepness: 1.5, phase: 0.3 },
  { m: -18, n: -11, amplitude: 0.33, steepness: 1.7, phase: 2.1 },
  { m: -31, n: 15, amplitude: 0.23, steepness: 1.9, phase: 4.4 },
  { m: -52, n: -25, amplitude: 0.16, steepness: 2, phase: 1.2 },
  { m: -60, n: 59, amplitude: 0.105, steepness: 2, phase: 5.6 },
  { m: -139, n: -31, amplitude: 0.062, steepness: 1.8, phase: 3.3 },
  { m: -96, n: -172, amplitude: 0.036, steepness: 1.5, phase: 0.9 },
];

export interface WaveNumbers {
  readonly kx: number;
  readonly kz: number;
  readonly k: number;
  readonly omega: number;
  readonly length: number;
}

export function waveNumbers(wave: Wave): WaveNumbers {
  const kx = (TAU * wave.m) / WAVE_TILE;
  const kz = (TAU * wave.n) / WAVE_TILE;
  const k = Math.hypot(kx, kz);
  return { kx, kz, k, omega: Math.sqrt(GRAVITY * k), length: TAU / k };
}

/** 1 while the mesh is fine enough to carry a wave, 0 once it would alias. */
export const meshFade = (length: number, spacing: number): number =>
  1 - smoothstep(length * 0.22, length * 0.46, spacing);

const SWELL = WAVES.map((wave) => ({ ...wave, ...waveNumbers(wave) }));

/** Swell height at a render-space point, as the mesh draws it. */
export function swellHeight(x: number, z: number, time: number, spacing = 0): number {
  let height = 0;
  for (const { kx, kz, omega, length, amplitude, phase } of SWELL) {
    height += amplitude * meshFade(length, spacing) * Math.cos(kx * x + kz * z - omega * time + phase);
  }
  return height;
}

const number = (v: number): string => v.toFixed(6);

/** Constant arrays for the shaders: (kx, kz, amplitude, omega) and (phase, steepness, length). */
export const WAVE_GLSL = /* glsl */ `
const int WAVE_COUNT = ${WAVES.length};
const vec4 WAVE_A[${WAVES.length}] = vec4[](${WAVES.map((w) => {
  const n = waveNumbers(w);
  return `vec4(${number(n.kx)}, ${number(n.kz)}, ${number(w.amplitude)}, ${number(n.omega)})`;
}).join(', ')});
const vec3 WAVE_B[${WAVES.length}] = vec3[](${WAVES.map((w) =>
  `vec3(${number(w.phase)}, ${number(w.steepness)}, ${number(waveNumbers(w).length)})`).join(', ')});
`;
