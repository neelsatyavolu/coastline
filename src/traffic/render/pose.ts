/** Sits a vehicle on the road: ground contact, body motion and wheel placement. */
import * as THREE from 'three';
import { clamp } from '../../core/math';
import { roadCurvature } from '../../world/road';
import { surfaceHeight } from '../../world/terrain';
import { headingOf, worldX, type Vehicle } from '../sim/state';

const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const tilt = new THREE.Matrix4();

/** Blends two simulation states of one vehicle. */
export function blend(from: Vehicle, to: Vehicle, t: number): Vehicle {
  let turn = to.yaw - from.yaw;
  if (turn > Math.PI) turn -= Math.PI * 2;
  if (turn < -Math.PI) turn += Math.PI * 2;
  return {
    ...to,
    s: from.s + (to.s - from.s) * t,
    u: from.u + (to.u - from.u) * t,
    yaw: from.yaw + turn * t,
    wheel: from.wheel + (to.wheel - from.wheel) * t,
  };
}

/**
 * Writes the matrix of the wheels' plane into `ground` and that of the sprung
 * body into `body`. `leans` is for two-wheelers, which tip into bends.
 */
export function place(
  car: Vehicle, originS: number, leans: boolean, ground: THREE.Matrix4, body: THREE.Matrix4,
): THREE.Matrix4 {
  const reach = 1.4;
  const front = surfaceHeight(car.s + car.dir * reach, car.u);
  const rear = surfaceHeight(car.s - car.dir * reach, car.u);
  const right = surfaceHeight(car.s, car.u + car.dir * 0.8);
  const left = surfaceHeight(car.s, car.u - car.dir * 0.8);
  const pitch = Math.atan2(front - rear, reach * 2);
  const roll = Math.atan2(right - left, 1.6);
  const x = worldX(car);
  const y = (front + rear) / 2;
  const z = originS - car.s;
  ground.makeRotationFromEuler(euler.set(pitch, -headingOf(car), roll, 'YXZ')).setPosition(x, y, z);

  const lateral = car.v * car.v * roadCurvature(car.s) * car.dir;
  if (leans) {
    const lean = car.stun > 0 ? 0 : -Math.atan(lateral / 9.81);
    return body.copy(ground).multiply(tilt.makeRotationZ(clamp(lean, -0.7, 0.7)));
  }
  euler.set(clamp(car.accel * 0.0032, -0.032, 0.022), 0, clamp(lateral * 0.0028, -0.03, 0.03), 'YXZ');
  return body.copy(ground).multiply(tilt.makeRotationFromEuler(euler));
}
