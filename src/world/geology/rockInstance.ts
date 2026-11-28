/** One placed rock, and the maths that turns a position and size into its matrix. */
import * as THREE from 'three';
import type { RockId } from './rockShapes';

export interface RockInstance {
  readonly model: RockId;
  /** Column-major world transform (`z = -s`, not shifted by the origin). */
  readonly matrix: readonly number[];
  readonly centre: readonly [number, number, number];
  readonly radius: number;
  /** Not drawn beyond this distance. */
  readonly reach: number;
  /** Horizontal direction a cliff face looks, so hidden backs can be skipped. */
  readonly face: readonly [number, number] | null;
  readonly tint: number;
  /** 0..1: how much turf may grow on top. */
  readonly turf: number;
  /** Dropped on the low quality setting. */
  readonly extra: boolean;
}

type Vec = readonly [number, number, number];

export interface Placed {
  readonly model: RockId;
  /** Where the middle of the model's base goes. */
  readonly base: Vec;
  /** Orthonormal axes: along the face, up the face, out of the face. */
  readonly axes: readonly [Vec, Vec, Vec];
  readonly size: Vec;
  readonly reach: number;
  readonly cliff?: boolean;
  readonly tint: number;
  readonly turf?: number;
  readonly extra?: boolean;
}

export function rockInstance(p: Placed): RockInstance {
  const [x, y, z] = p.axes;
  const [w, h, d] = p.size;
  const matrix = [
    x[0] * w, x[1] * w, x[2] * w, 0,
    y[0] * h, y[1] * h, y[2] * h, 0,
    z[0] * d, z[1] * d, z[2] * d, 0,
    p.base[0], p.base[1], p.base[2], 1,
  ];
  const centre: Vec = [p.base[0] + y[0] * h * 0.5, p.base[1] + y[1] * h * 0.5, p.base[2] + y[2] * h * 0.5];
  const flat = Math.hypot(z[0], z[2]) || 1;
  return {
    model: p.model, matrix, centre,
    radius: Math.hypot(w, h, d) / 2,
    reach: p.reach,
    face: p.cliff ? [z[0] / flat, z[2] / flat] : null,
    tint: p.tint, turf: p.turf ?? 0, extra: p.extra ?? false,
  };
}

/** Axes for a rock turned `yaw` about the vertical, as three.js would turn it. */
export function yawAxes(yaw: number): [Vec, Vec, Vec] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [[c, 0, -s], [0, 1, 0], [s, 0, c]];
}

const turned = new THREE.Matrix4();
const angles = new THREE.Euler();

/** Axes for a fallen rock that has settled at an angle. */
export function tumbleAxes(yaw: number, pitch: number, roll: number): [Vec, Vec, Vec] {
  const e = turned.makeRotationFromEuler(angles.set(pitch, yaw, roll, 'YXZ')).elements;
  return [[e[0]!, e[1]!, e[2]!], [e[4]!, e[5]!, e[6]!], [e[8]!, e[9]!, e[10]!]];
}

const along = new THREE.Vector3();
const up = new THREE.Vector3();
const out = new THREE.Vector3();

/** Axes lying on a slope: `chord` runs along the coast, `rise` up the face. */
export function faceAxes(chord: Vec, rise: Vec): [Vec, Vec, Vec] {
  up.set(...rise).normalize();
  along.set(...chord);
  along.addScaledVector(up, -along.dot(up)).normalize();
  out.crossVectors(along, up).normalize();
  return [along.toArray(), up.toArray(), out.toArray()];
}
