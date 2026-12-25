import * as THREE from 'three';
import { worldX, type Vehicle } from '../traffic/sim/state';
import { specOf } from '../traffic/specs';
import { roadHeading, roadY } from '../world/road';

/** Test the cars where they were drawn when the pointer went down. A nearer
 * body occludes a farther one, even if the nearer car is ineligible. */
export function clickedCar(ray: THREE.Ray, cars: readonly Vehicle[]): number | undefined {
  const local = new THREE.Ray();
  const box = new THREE.Box3();
  const centre = new THREE.Vector3();
  const hit = new THREE.Vector3();
  let nearest = Infinity;
  let id: number | undefined;
  for (const car of cars) {
    const { width, height, length } = specOf(car.kind);
    centre.set(worldX(car), roadY(car.s), -car.s);
    const yaw = roadHeading(car.s) + car.yaw;
    local.copy(ray);
    local.origin.sub(centre).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
    local.direction.applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
    box.min.set(-width / 2, 0, -length / 2);
    box.max.set(width / 2, height, length / 2);
    if (!local.intersectBox(box, hit)) continue;
    const distance = hit.distanceToSquared(local.origin);
    if (distance < nearest) {
      nearest = distance;
      id = car.id;
    }
  }
  return id;
}
