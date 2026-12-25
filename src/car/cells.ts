import type * as THREE from 'three';

/** Cells to each side of the middle that keep numbers of their own: more than any car needs. */
const SPAN = 1024;

/** A number for the cube, `cell` metres across, that a point of a car falls in. */
export const cellKey = ({ x, y, z }: THREE.Vector3, cell: number): number =>
  ((Math.round(x / cell) + SPAN) * 2 * SPAN + Math.round(y / cell) + SPAN) * 2 * SPAN + Math.round(z / cell) + SPAN;
