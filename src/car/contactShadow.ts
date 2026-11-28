/**
 * The darkening where the car meets the road, independent of the sun: a soft
 * shade over the whole footprint and a tight patch under each tyre.
 */
import * as THREE from 'three';
import { smoothstep } from '../core/math';

/** The decal reaches this far past the body so it can feather out. */
const MARGIN_X = 0.41;
const MARGIN_Z = 0.48;
const TEXELS_X = 128;
const TEXELS_Y = 256;

/** A tyre's position in the car's frame: +X right, -Z forward. */
export interface Footprint {
  readonly x: number;
  readonly z: number;
}

/** Half the size of the shaded body outline, in metres. */
export interface Outline {
  readonly halfWidth: number;
  readonly halfLength: number;
}

/** The GT3's outline, around its sills and splitter. */
const GT3_OUTLINE: Outline = { halfWidth: 1.04, halfLength: 2.42 };

/** Opacity of the shadow at a point on the road, in the car's frame. */
export function contactShadowAlpha(
  x: number, z: number, wheels: readonly Footprint[], outline: Outline = GT3_OUTLINE,
): number {
  // Distance outside a rounded rectangle roughly matching the sills and splitter.
  const corner = 0.45;
  const dx = Math.abs(x) - (outline.halfWidth - corner);
  const dz = Math.abs(z + 0.04) - (outline.halfLength - corner);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0) - corner;
  let light = 1 - 0.88 * (1 - smoothstep(-0.24, 0.38, outside));
  for (const wheel of wheels) {
    const reach = Math.hypot((x - wheel.x) / 0.3, (z - wheel.z) / 0.42);
    light *= 1 - 0.94 * (1 - smoothstep(0.4, 1.15, reach));
  }
  return 1 - light;
}

export function createContactShadow(wheels: readonly Footprint[], outline: Outline = GT3_OUTLINE): THREE.Mesh {
  const width = (outline.halfWidth + MARGIN_X) * 2;
  const length = (outline.halfLength + MARGIN_Z) * 2;
  const data = new Uint8Array(TEXELS_X * TEXELS_Y * 4);
  for (let row = 0; row < TEXELS_Y; row++) {
    // Row 0 is v = 0, which the rotated plane puts at the back of the car.
    const z = (0.5 - (row + 0.5) / TEXELS_Y) * length;
    for (let column = 0; column < TEXELS_X; column++) {
      const x = ((column + 0.5) / TEXELS_X - 0.5) * width;
      data[(row * TEXELS_X + column) * 4 + 3] = Math.round(contactShadowAlpha(x, z, wheels, outline) * 255);
    }
  }
  const map = new THREE.DataTexture(data, TEXELS_X, TEXELS_Y);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  const material = new THREE.MeshBasicMaterial({
    map, color: 0x000000, transparent: true, depthWrite: false, fog: false,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, length).rotateX(-Math.PI / 2), material);
  mesh.renderOrder = 1;
  return mesh;
}
