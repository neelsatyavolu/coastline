/**
 * Photo mode's free camera: where it is, how it moves and zooms, its limits, and
 * putting the game's camera back afterwards.
 */
import * as THREE from 'three';
import { deadzone, type PadLike } from '../core/gamepad';
import { clamp } from '../core/math';
import { setFilter } from './filters';

export type Point = readonly [number, number, number];

export interface PhotoPose {
  readonly position: Point;
  /** Radians: heading, then up and down, then the tilt of the horizon. */
  readonly yaw: number;
  readonly pitch: number;
  readonly roll: number;
  /** Vertical field of view in degrees. */
  readonly fov: number;
}

/** What is being held, each -1..1. `zoom` is negative to go in. */
export interface Move {
  readonly forward: number;
  readonly right: number;
  readonly up: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly roll: number;
  readonly zoom: number;
}

export interface Bounds {
  /** The car, which the camera may not leave far behind. */
  readonly focus: Point;
  /** Height of the ground under a point in the scene. */
  ground(x: number, z: number): number;
}

/** Focal lengths on a full-frame camera, in millimetres. */
export const LENS = { min: 14, max: 135 } as const;
export const MAX_TILT = Math.PI / 4;
const MAX_PITCH = 1.5;
/** Metres from the car. */
export const REACH = 40;
const CLEARANCE = 0.2;
/** Per second: metres, radians looking, radians tilting, zoom steps. */
const SPEED = 6;
const TURN = 1.6;
const TILT = 0.6;
const ZOOM = 8;
const ZOOM_STEP = 1.1;
/** Half the height of a full frame. */
const HALF_FRAME = 12;

export const fovOfLens = (mm: number): number => THREE.MathUtils.radToDeg(2 * Math.atan(HALF_FRAME / mm));
export const lensOfFov = (fov: number): number => HALF_FRAME / Math.tan(THREE.MathUtils.degToRad(fov) / 2);

export function poseFrom(camera: THREE.PerspectiveCamera): PhotoPose {
  const angles = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
  return {
    position: [camera.position.x, camera.position.y, camera.position.z],
    yaw: angles.y, pitch: angles.x, roll: angles.z, fov: camera.fov,
  };
}

export function applyPose(camera: THREE.PerspectiveCamera, pose: PhotoPose): void {
  camera.position.set(...pose.position);
  camera.quaternion.setFromEuler(new THREE.Euler(pose.pitch, pose.yaw, pose.roll, 'YXZ'));
  camera.fov = pose.fov;
  camera.updateProjectionMatrix();
}

export const turn = (pose: PhotoPose, yaw: number, pitch: number): PhotoPose =>
  ({ ...pose, yaw: pose.yaw + yaw, pitch: clamp(pose.pitch + pitch, -MAX_PITCH, MAX_PITCH) });

export const tilt = (pose: PhotoPose, roll: number): PhotoPose =>
  ({ ...pose, roll: clamp(pose.roll + roll, -MAX_TILT, MAX_TILT) });

/** Positive steps pull out, like the wheel in the other views. */
export const zoom = (pose: PhotoPose, steps: number): PhotoPose =>
  ({ ...pose, fov: fovOfLens(clamp(lensOfFov(pose.fov) / ZOOM_STEP ** steps, LENS.min, LENS.max)) });

function fly(pose: PhotoPose, move: Move, dt: number, { focus, ground }: Bounds): PhotoPose {
  const [x, y, z] = pose.position;
  const sin = Math.sin(pose.yaw);
  const cos = Math.cos(pose.yaw);
  const step = SPEED * dt;
  const from = new THREE.Vector3(...focus);
  const offset = new THREE.Vector3(
    x + (move.right * cos - move.forward * sin) * step,
    y + move.up * step,
    z - (move.right * sin + move.forward * cos) * step,
  ).sub(from);
  // A camera that starts further off (a roadside shot) may only come closer.
  offset.clampLength(0, Math.max(REACH, new THREE.Vector3(x, y, z).distanceTo(from)));
  const next = offset.add(from);
  // One that starts below the limit (on the front splitter) may not sink further.
  const floor = (px: number, pz: number): number => ground(px, pz) + CLEARANCE;
  const lowest = y >= floor(x, z) ? floor(next.x, next.z) : y;
  return { ...pose, position: [next.x, Math.max(next.y, lowest), next.z] };
}

/** The pose after `dt` seconds of what is held. */
export function steer(pose: PhotoPose, move: Move, dt: number, bounds: Bounds): PhotoPose {
  let next = pose;
  if (move.yaw || move.pitch) next = turn(next, move.yaw * TURN * dt, move.pitch * TURN * dt);
  if (move.roll) next = tilt(next, move.roll * TILT * dt);
  if (move.zoom) next = zoom(next, move.zoom * ZOOM * dt);
  if (move.forward || move.right || move.up) next = fly(next, move, dt, bounds);
  return next;
}

/** Left stick moves, right stick looks, triggers sink and rise, bumpers tilt, d-pad zooms. */
export function padMove(pad: PadLike | null): Move {
  const axis = (i: number): number => deadzone(pad?.axes[i] ?? 0);
  const button = (i: number): number => deadzone(pad?.buttons[i]?.value ?? 0);
  // `|| 0` turns a negative zero into a plain one.
  return {
    forward: -axis(1) || 0, right: axis(0) || 0, up: button(7) - button(6) || 0,
    yaw: -axis(2) || 0, pitch: -axis(3) || 0, roll: button(4) - button(5) || 0, zoom: button(13) - button(12) || 0,
  };
}

export interface PhotoCamera {
  readonly active: boolean;
  readonly pose: PhotoPose;
  /** Remembers the game's camera and starts from exactly where it is. */
  enter(camera: THREE.PerspectiveCamera): void;
  set(pose: PhotoPose): void;
  /** Metres from where it started. */
  travelled(): number;
  /** Puts the camera and the colours back as they were. */
  leave(camera: THREE.PerspectiveCamera): void;
}

export function createPhotoCamera(): PhotoCamera {
  const saved = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), up: new THREE.Vector3(), fov: 0 };
  let active = false;
  let pose: PhotoPose = { position: [0, 0, 0], yaw: 0, pitch: 0, roll: 0, fov: 55 };
  return {
    get active() { return active; },
    get pose() { return pose; },
    enter(camera) {
      saved.position.copy(camera.position);
      saved.quaternion.copy(camera.quaternion);
      saved.up.copy(camera.up);
      saved.fov = camera.fov;
      pose = poseFrom(camera);
      active = true;
    },
    set(next) { pose = next; },
    travelled: () => saved.position.distanceTo(new THREE.Vector3(...pose.position)),
    leave(camera) {
      if (!active) return;
      active = false;
      camera.position.copy(saved.position);
      camera.quaternion.copy(saved.quaternion);
      camera.up.copy(saved.up);
      camera.fov = saved.fov;
      camera.updateProjectionMatrix();
      setFilter('natural');
    },
  };
}
