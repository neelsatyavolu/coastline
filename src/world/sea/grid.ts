/**
 * The water surface: rings around the camera that widen with distance, so
 * triangles stay about the same size on screen all the way to the horizon.
 * Only the arc in front is built; the mesh turns in whole segments so no vertex
 * ever slides across the waves.
 */
import * as THREE from 'three';

export interface GridShape {
  /** Radial steps across the arc. */
  readonly segments: number;
  /** Total angle covered, in radians, centred on -Z. */
  readonly arc: number;
  /** Each ring is this much farther out than the last. */
  readonly growth: number;
  readonly near: number;
  readonly far: number;
}

export const FINE_GRID: GridShape = { segments: 232, arc: 3.84, growth: 1.034, near: 5, far: 15500 };
export const COARSE_GRID: GridShape = { segments: 128, arc: 3.84, growth: 1.062, near: 5, far: 15500 };

export const segmentAngle = (shape: GridShape): number => shape.arc / shape.segments;

/** Vertex spacing per metre of distance, for fading waves the mesh can't carry. */
export const spacingPerMetre = (shape: GridShape): number => Math.max(segmentAngle(shape), shape.growth - 1);

export function ringRadii(shape: GridShape): number[] {
  const radii = [0, shape.near];
  while (radii[radii.length - 1]! < shape.far) {
    radii.push(Math.min(shape.far, radii[radii.length - 1]! * shape.growth + 0.12));
  }
  return radii;
}

/** Turns the mesh towards the camera in whole segments. */
export const snapYaw = (yaw: number, shape: GridShape): number =>
  Math.round(yaw / segmentAngle(shape)) * segmentAngle(shape);

export function waterGeometry(shape: GridShape): THREE.BufferGeometry {
  const radii = ringRadii(shape);
  const columns = shape.segments + 1;
  const position = new Float32Array(radii.length * columns * 3);
  radii.forEach((radius, i) => {
    for (let j = 0; j < columns; j++) {
      const angle = -shape.arc / 2 + j * segmentAngle(shape);
      position.set([Math.sin(angle) * radius, 0, -Math.cos(angle) * radius], (i * columns + j) * 3);
    }
  });
  const index = new Uint32Array((radii.length - 1) * shape.segments * 6);
  let o = 0;
  for (let i = 0; i < radii.length - 1; i++) {
    for (let j = 0; j < shape.segments; j++) {
      const a = i * columns + j;
      // Facing up: across then outward runs counter-clockwise seen from above.
      index.set([a, a + 1, a + columns, a + 1, a + columns + 1, a + columns], o);
      o += 6;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}
