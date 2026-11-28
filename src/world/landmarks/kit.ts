/**
 * A small modelling kit: primitives are transformed, painted with a surface and
 * merged into one geometry, so a whole building costs one draw call.
 *
 * The builder accumulates by design; it exists only while a model is being made.
 */
import * as THREE from 'three';
import type { Surface } from './surfaces';

export type Point = readonly [number, number, number];
export interface Pose {
  readonly at?: Point;
  /** Euler angles in radians, applied in YXZ order. */
  readonly turn?: Point;
}

interface Store {
  readonly position: number[];
  readonly normal: number[];
  readonly colour: number[];
  readonly uv: number[];
  readonly surf: number[];
  readonly sway: number[];
}

const store = (): Store => ({ position: [], normal: [], colour: [], uv: [], surf: [], sway: [] });

const UP = new THREE.Vector3(0, 1, 0);

export interface Kit {
  /** Adds any geometry. `sway` marks placed vertices an animation may move (0..1). */
  add(geometry: THREE.BufferGeometry, surface: Surface, pose?: Pose, sway?: (p: THREE.Vector3) => number): void;
  /** A box centred on `x, z` standing on `y`. */
  box(surface: Surface, size: Point, at: Point, turn?: Point): void;
  /** A box centred on its position. */
  block(surface: Surface, size: Point, at: Point, turn?: Point): void;
  /** An upright (tapered) cylinder standing on `y`. */
  post(surface: Surface, radius: number, height: number, at: Point, sides?: number, top?: number): void;
  /** A round bar between two points. */
  bar(surface: Surface, from: Point, to: Point, radius: number, sides?: number, endRadius?: number): void;
  /** A flat polygon through three or four points, seen from the counter-clockwise side. */
  face(surface: Surface, points: readonly Point[], both?: boolean): void;
  /** Surface of revolution about Y from `[radius, height]` pairs, bottom first. */
  lathe(surface: Surface, profile: ReadonlyArray<readonly [number, number]>, at: Point, sides?: number): void;
  ball(surface: Surface, scale: Point, at: Point, turn?: Point, detail?: number): void;
  /** Everything added inside `make` is dropped from the distant model. */
  fine(make: () => void): void;
  /** Runs `make` with all its parts moved by `pose`. */
  group(pose: Pose, make: () => void): void;
  build(distant?: boolean): THREE.BufferGeometry;
}

export function createKit(): Kit {
  const coarse = store();
  const detail = store();
  let target = coarse;
  let frame = new THREE.Matrix4();
  const matrix = new THREE.Matrix4();
  const normalMatrix = new THREE.Matrix3();
  const colour = new THREE.Color();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const bitangent = new THREE.Vector3();
  const face = new THREE.Vector3();

  const poseMatrix = (pose: Pose): THREE.Matrix4 => {
    const [x, y, z] = pose.turn ?? [0, 0, 0];
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z, 'YXZ'));
    const [px, py, pz] = pose.at ?? [0, 0, 0];
    return m.setPosition(px, py, pz);
  };

  const add: Kit['add'] = (geometry, surface, pose = {}, sway) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    const position = flat.getAttribute('position');
    const normal = flat.getAttribute('normal');
    // A geometry with its own colours shades the surface from vertex to vertex.
    const shade = flat.getAttribute('color');
    matrix.multiplyMatrices(frame, poseMatrix(pose));
    normalMatrix.getNormalMatrix(matrix);
    colour.setHex(surface.colour);
    const corner = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
    for (let t = 0; t + 2 < position.count; t += 3) {
      for (let k = 0; k < 3; k++) corner[k]!.fromBufferAttribute(position, t + k).applyMatrix4(matrix);
      // One projection per triangle keeps joints and courses level on every face.
      face.subVectors(corner[1], corner[0]).cross(p.subVectors(corner[2], corner[0])).normalize();
      tangent.crossVectors(UP, face);
      // Nearly level ground keeps one direction, or its grain would turn from facet to facet.
      if (tangent.lengthSq() < 0.01) tangent.set(1, 0, 0);
      tangent.normalize();
      bitangent.crossVectors(face, tangent);
      for (let k = 0; k < 3; k++) {
        const v = corner[k]!;
        n.fromBufferAttribute(normal, t + k).applyMatrix3(normalMatrix).normalize();
        target.position.push(v.x, v.y, v.z);
        target.normal.push(n.x, n.y, n.z);
        if (shade) target.colour.push(shade.getX(t + k), shade.getY(t + k), shade.getZ(t + k));
        else target.colour.push(colour.r, colour.g, colour.b);
        target.uv.push(v.dot(tangent) / surface.tile, v.dot(bitangent) / surface.tile);
        target.surf.push(surface.layer + 16 * (surface.slot ?? 0), surface.roughness, surface.metalness, surface.glow);
        target.sway.push(sway ? sway(v) : 0);
      }
    }
    if (flat !== geometry) flat.dispose();
    geometry.dispose();
  };

  const bar: Kit['bar'] = (surface, from, to, radius, sides = 6, endRadius = radius) => {
    const a = new THREE.Vector3(...from);
    const along = new THREE.Vector3(...to).sub(a);
    const length = along.length();
    if (length < 1e-5) return;
    const geometry = new THREE.CylinderGeometry(endRadius, radius, length, sides, 1, false);
    geometry.translate(0, length / 2, 0);
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, along.normalize()));
    add(geometry, surface, { at: from });
  };

  return {
    add,
    bar,
    block(surface, size, at, turn) {
      add(new THREE.BoxGeometry(...size), surface, { at, turn });
    },
    box(surface, size, at, turn) {
      add(new THREE.BoxGeometry(...size).translate(0, size[1] / 2, 0), surface, { at, turn });
    },
    post(surface, radius, height, at, sides = 8, top = radius) {
      add(new THREE.CylinderGeometry(top, radius, height, sides).translate(0, height / 2, 0), surface, { at });
    },
    face(surface, points, both = false) {
      const order = points.length === 3 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3];
      const make = (list: number[]): void => {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(list.flatMap((i) => [...points[i]!]), 3));
        geometry.computeVertexNormals();
        add(geometry, surface);
      };
      make(order);
      if (both) make([...order].reverse());
    },
    lathe(surface, profile, at, sides = 20) {
      const points = profile.map(([r, y]) => new THREE.Vector2(r, y));
      const geometry = new THREE.LatheGeometry(points, sides);
      geometry.computeVertexNormals();
      add(geometry, surface, { at });
    },
    ball(surface, scale, at, turn, level = 1) {
      const geometry = new THREE.IcosahedronGeometry(1, level);
      geometry.scale(...scale);
      geometry.computeVertexNormals();
      add(geometry, surface, { at, turn });
    },
    fine(make) {
      const before = target;
      target = detail;
      make();
      target = before;
    },
    group(pose, make) {
      const before = frame;
      frame = new THREE.Matrix4().multiplyMatrices(before, poseMatrix(pose));
      make();
      frame = before;
    },
    build(distant = false) {
      const parts = distant ? [coarse] : [coarse, detail];
      const geometry = new THREE.BufferGeometry();
      const attribute = (name: keyof Store, size: number): void => {
        const total = parts.reduce((sum, part) => sum + part[name].length, 0);
        const array = new Float32Array(total);
        let offset = 0;
        for (const part of parts) {
          array.set(part[name], offset);
          offset += part[name].length;
        }
        geometry.setAttribute(name === 'colour' ? 'color' : name, new THREE.BufferAttribute(array, size));
      };
      attribute('position', 3);
      attribute('normal', 3);
      attribute('colour', 3);
      attribute('uv', 2);
      attribute('surf', 4);
      attribute('sway', 1);
      geometry.computeBoundingSphere();
      return geometry;
    },
  };
}
