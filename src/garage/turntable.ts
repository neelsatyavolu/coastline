/**
 * The garage camera: a slow circle round the chosen car, wherever it is on the
 * road, framed in the part of the screen the garage column leaves free.
 */
import * as THREE from 'three';
import type { CarSpec } from '../car/catalog/types';
import { narrow } from '../world/lanes';
import { toRoadCoords } from '../world/road';
import { terrainHeight } from '../world/terrain';

/** Radians a second; a full turn takes about half a minute. */
const TURN_RATE = 0.2;
/** Starts on the front three-quarter view, from the right. */
const START_YAW = 0.75;
const FOV = 34;
/** The car's length on screen as a share of the free width it sits in. */
const FILL = 0.62;
const CLEARANCE = 0.5;

type Point = { readonly x: number; readonly y: number; readonly z: number };
export type Triple = readonly [number, number, number];

/**
 * Where the lens is and what it looks at, `time` seconds into the circle.
 * `aspect` is the free width over the screen height; `ground(x, z)` is the
 * height of the land under a point.
 */
export function turntablePose(
  centre: Point, heading: number, spec: CarSpec, time: number, aspect: number, fov: number,
  ground: (x: number, z: number) => number,
): { eye: Triple; aim: Triple } {
  const half = Math.tan(THREE.MathUtils.degToRad(fov) / 2);
  // Seen at an angle the car is about as wide as it is long.
  const across = (spec.halfLength * 2) / FILL / 2;
  const reach = Math.max(4.5, across / (half * Math.max(0.3, aspect)), 1.4 / half);
  const yaw = heading + START_YAW + time * TURN_RATE;
  const x = centre.x + Math.sin(yaw) * reach;
  const z = centre.z - Math.cos(yaw) * reach;
  const y = Math.max(centre.y + 0.75 + reach * 0.14, ground(x, z) + CLEARANCE);
  return { eye: [x, y, z], aim: [centre.x, centre.y + 0.5, centre.z] };
}

/** The screen area the garage leaves free, in CSS pixels. */
export interface FreeArea { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

export interface Turntable {
  /** Points `camera` at the car; call after the game's camera rig each frame. */
  apply(camera: THREE.PerspectiveCamera, car: THREE.Object3D, heading: number, spec: CarSpec,
    originS: number, dt: number, free: FreeArea): void;
  /** Gives the camera back to the rig. */
  release(camera: THREE.PerspectiveCamera): void;
  readonly active: boolean;
}

export function createTurntable(): Turntable {
  const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const centre = new THREE.Vector3();
  let time = 0;
  let active = false;
  const ground = (originS: number) => (x: number, z: number): number => {
    const { s, u } = toRoadCoords(x, z - originS);
    return terrainHeight(s, narrow(s, u));
  };

  return {
    get active() { return active; },
    apply(camera, car, heading, spec, originS, dt, free) {
      active = true;
      if (!calm) time += dt;
      const width = innerWidth;
      const height = innerHeight;
      car.getWorldPosition(centre);
      const { eye, aim } = turntablePose(centre, heading, spec, time, free.width / height, FOV, ground(originS));
      camera.position.set(...eye);
      camera.lookAt(...aim);
      camera.fov = FOV;
      // Lens shift: the middle of the picture moves to the middle of the free area.
      camera.setViewOffset(width, height, width / 2 - (free.x + free.width / 2), height / 2 - (free.y + free.height / 2), width, height);
      camera.updateProjectionMatrix();
    },
    release(camera) {
      if (!active) return;
      active = false;
      camera.clearViewOffset();
    },
  };
}
