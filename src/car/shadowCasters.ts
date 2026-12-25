/** Which of a car's parts are worth drawing into the sun's shadow map. */
import * as THREE from 'three';

/** Smaller than this share of the wheel round it, a brake disc or a hub is hidden in the wheel's shadow. */
const INNER = 0.72;

const under = (object: THREE.Object3D, name: RegExp): THREE.Object3D | null => {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (name.test(o.name)) return o;
  return null;
};

/** Stops the lamps, and the parts inside the wheels, casting shadows of their own: they fall within the car's. */
export function trimShadows(car: THREE.Object3D): void {
  car.updateMatrixWorld(true);
  const size = new THREE.Vector3();
  const wheels = new Map<string, { mesh: THREE.Mesh; across: number }[]>();
  car.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !object.castShadow) return;
    if (under(object, /^lamps_(head|brake)/)) { object.castShadow = false; return; }
    const wheel = under(object, /^(hub|spin)_(FL|FR|RL|RR)$/);
    if (!wheel) return;
    new THREE.Box3().setFromObject(object).getSize(size);
    const corner = wheel.name.slice(-2);
    wheels.set(corner, [...(wheels.get(corner) ?? []), { mesh: object, across: Math.max(size.y, size.z) }]);
  });
  for (const parts of wheels.values()) {
    const widest = Math.max(...parts.map((p) => p.across));
    for (const { mesh, across } of parts) if (across < widest * INNER) mesh.castShadow = false;
  }
}
