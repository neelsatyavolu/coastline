/** Sits a vehicle on the road: ground contact, body motion and wheel placement. */
import * as THREE from 'three';
import { clamp } from '../../core/math';
import { roadCurvature } from '../../world/road';
import { patrolRoad } from '../../world/roadProfile';
import { surfaceHeight } from '../../world/terrain';
import { headingOf, worldX, type Vehicle } from '../sim/state';

const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const tilt = new THREE.Matrix4();

/** On the grid yaw is a compass heading. Steering follows path curvature. */
export function wheelSteer(car: Vehicle, wheelbase: number): number {
  if (!patrolRoad) return Math.atan(2.8 * roadCurvature(car.s + car.dir * 4) * car.dir) + (car.stun > 0 ? 0 : car.yaw * 0.6);
  if (car.stun || Math.abs(car.v) < 0.5) return 0;
  return clamp(Math.atan(wheelbase * car.yawRate / car.v), -0.55, 0.55);
}

/** Blends two simulation states of one vehicle. */
export function blend(from: Vehicle, to: Vehicle, t: number): Vehicle {
  // A vehicle circling a city block switches its base axis twice per lap.
  const fromYaw = from.yaw + (from.dir === to.dir ? 0 : Math.PI);
  let turn = to.yaw - fromYaw;
  if (turn > Math.PI) turn -= Math.PI * 2;
  if (turn < -Math.PI) turn += Math.PI * 2;
  return {
    ...to,
    s: from.s + (to.s - from.s) * t,
    u: from.u + (to.u - from.u) * t,
    yaw: fromYaw + turn * t,
    yawRate: from.yawRate + (to.yawRate - from.yawRate) * t,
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

  const lateral = patrolRoad ? car.v * car.yawRate : car.v * car.v * roadCurvature(car.s) * car.dir;
  if (leans) {
    const lean = car.stun > 0 ? 0 : -Math.atan(lateral / 9.81);
    return body.copy(ground).multiply(tilt.makeRotationZ(clamp(lean, -0.7, 0.7)));
  }
  euler.set(clamp(car.accel * 0.0032, -0.032, 0.022), 0, clamp(lateral * 0.0028, -0.03, 0.03), 'YXZ');
  return body.copy(ground).multiply(tilt.makeRotationFromEuler(euler));
}
