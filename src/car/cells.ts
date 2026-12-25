import * as THREE from 'three';

/** Cells to each side of the middle that keep numbers of their own: more than any car needs. */
const SPAN = 1024;

/** A number for the cube, `cell` metres across, that a point of a car falls in. */
export const cellKey = ({ x, y, z }: THREE.Vector3, cell: number): number =>
  ((Math.round(x / cell) + SPAN) * 2 * SPAN + Math.round(y / cell) + SPAN) * 2 * SPAN + Math.round(z / cell) + SPAN;

/** Nodes of a car that turn or hide on their own. In some models one is a mesh itself, not a group of them. */
const MOVES = /^(overhead|steering|(hub|spin)_(FL|FR|RL|RR))$/;
export const movesAlone = (object: THREE.Object3D): boolean => MOVES.test(object.name);

/** From a part's own frame to the whole car's, so that sizes are in metres whatever scale its groups hold. */
export const inCar = (part: THREE.Object3D, car: THREE.Object3D): THREE.Matrix4 =>
  new THREE.Matrix4().copy(car.matrixWorld).invert().multiply(part.matrixWorld);
