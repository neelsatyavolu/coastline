/**
 * Photo mode's filters. They run inside the grading pass, on the finished
 * colours, so what is on screen is what gets saved.
 */
import * as THREE from 'three';

export interface Look {
  /** 0 is black and white, 1 as seen. */
  readonly saturation: number;
  /** How far towards an S-shaped contrast curve, 0..1. */
  readonly punch: number;
  /** Raises the blacks, as on a faded print. */
  readonly lift: number;
  readonly tint: readonly [number, number, number];
  /** Extra darkening of the corners. */
  readonly vignette: number;
}

export type FilterId = 'natural' | 'postcard' | 'faded' | 'mist' | 'mono';

export interface PhotoFilter {
  readonly id: FilterId;
  readonly name: string;
  readonly look: Look;
}

export const FILTERS: readonly PhotoFilter[] = [
  { id: 'natural', name: 'As seen', look: { saturation: 1, punch: 0, lift: 0, tint: [1, 1, 1], vignette: 0 } },
  { id: 'postcard', name: 'Postcard', look: { saturation: 1.3, punch: 0.35, lift: 0, tint: [1.06, 1, 0.92], vignette: 0.15 } },
  { id: 'faded', name: 'Faded', look: { saturation: 0.68, punch: 0, lift: 0.08, tint: [1.04, 1, 0.93], vignette: 0.12 } },
  { id: 'mist', name: 'Sea mist', look: { saturation: 0.8, punch: 0.05, lift: 0.04, tint: [0.9, 1, 1.1], vignette: 0 } },
  { id: 'mono', name: 'Black and white', look: { saturation: 0, punch: 0.5, lift: 0, tint: [1, 1, 1], vignette: 0.3 } },
];

export const photoUniforms = {
  uPhotoSaturation: { value: 1 },
  uPhotoPunch: { value: 0 },
  uPhotoLift: { value: 0 },
  uPhotoTint: { value: new THREE.Vector3(1, 1, 1) },
  uPhotoVignette: { value: 0 },
};

/** GLSL for the grading pass: `photoLook(colour, fromCentre)`. */
export const PHOTO_GLSL = /* glsl */ `
uniform float uPhotoSaturation;
uniform float uPhotoPunch;
uniform float uPhotoLift;
uniform vec3 uPhotoTint;
uniform float uPhotoVignette;
vec3 photoLook(vec3 c, vec2 fromCentre) {
  c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, uPhotoSaturation);
  c = clamp(c * uPhotoTint, 0.0, 1.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), uPhotoPunch);
  c = uPhotoLift + c * (1.0 - uPhotoLift);
  return c * (1.0 - uPhotoVignette * smoothstep(0.3, 0.9, length(fromCentre)));
}`;

export function setFilter(id: FilterId): void {
  const { look } = FILTERS.find((filter) => filter.id === id) ?? FILTERS[0]!;
  photoUniforms.uPhotoSaturation.value = look.saturation;
  photoUniforms.uPhotoPunch.value = look.punch;
  photoUniforms.uPhotoLift.value = look.lift;
  photoUniforms.uPhotoTint.value.set(...look.tint);
  photoUniforms.uPhotoVignette.value = look.vignette;
}

export function cycleFilter(id: FilterId, step: number): FilterId {
  const at = FILTERS.findIndex((filter) => filter.id === id);
  return FILTERS[(at + step + FILTERS.length) % FILTERS.length]!.id;
}
