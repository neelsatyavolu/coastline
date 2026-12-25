/**
 * The slice of the map the camera can see, for leaving out scenery behind it. A slice is cut
 * wider than the view, so scenery is only sorted again once the camera has turned some way.
 */
import * as THREE from 'three';
import { wrapAngle } from '../../core/math';

/** Seen from (x, z): everything within `half` radians of `yaw`. */
export interface Sector { readonly x: number; readonly z: number; readonly yaw: number; readonly half: number }

/** Radians a slice is cut wider than the view, each side. */
const MARGIN = 0.35;
/** How far the camera may move before its slice is cut again, m. */
const STEP = 24;
/** Wider than this, or looking this steeply down, everything round the camera is kept. */
const WIDEST = 1.45;
const STEEP = 0.2;

const forward = new THREE.Vector3();
const corner = new THREE.Vector3();

/** What a camera sees of the ground; null when that is all the way round. */
export function sectorOf(camera: THREE.Camera): Sector | null {
  camera.updateMatrixWorld();
  camera.getWorldDirection(forward);
  if (Math.hypot(forward.x, forward.z) < STEEP) return null;
  const { x, z } = camera.position.clone().setFromMatrixPosition(camera.matrixWorld);
  const yaw = Math.atan2(forward.x, -forward.z);
  let half = 0;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      corner.set(sx, sy, 0.5).applyMatrix4(camera.projectionMatrixInverse).transformDirection(camera.matrixWorld);
      if (Math.hypot(corner.x, corner.z) < STEEP) return null;
      half = Math.max(half, Math.abs(wrapAngle(Math.atan2(corner.x, -corner.z) - yaw)));
    }
  }
  return half + MARGIN > WIDEST ? null : { x, z, yaw, half };
}

export const widened = (s: Sector): Sector => ({ ...s, half: s.half + MARGIN });

/** Whether a slice cut earlier still holds all of the view. */
export const covers = (cut: Sector | null, view: Sector | null): boolean => !cut
  || (!!view && Math.hypot(view.x - cut.x, view.z - cut.z) < STEP && Math.abs(wrapAngle(view.yaw - cut.yaw)) + view.half <= cut.half);

/** Whether anything within `radius` of (x, z) can be in the slice, wherever the camera is within a step of where it was cut. */
export function inSector(s: Sector, x: number, z: number, radius: number): boolean {
  const dx = x - s.x, dz = z - s.z;
  const distance = Math.hypot(dx, dz);
  const reach = radius + STEP;
  if (distance <= reach) return true;
  return Math.abs(wrapAngle(Math.atan2(dx, -dz) - s.yaw)) <= s.half + Math.asin(reach / distance);
}
