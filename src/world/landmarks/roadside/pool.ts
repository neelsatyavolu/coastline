/**
 * A fixed set of instances that is refilled as the car moves on. Nothing is
 * allocated after creation, so refilling never causes a collection pause.
 */
import * as THREE from 'three';

export interface Pool {
  readonly mesh: THREE.InstancedMesh;
  clear(): void;
  /** `data` fills the per-instance attribute, when the pool has one. */
  push(matrix: THREE.Matrix4, ...data: number[]): void;
  commit(): void;
}

export function createPool(
  model: THREE.BufferGeometry, material: THREE.Material, capacity: number,
  attribute?: { name: string; size: number },
): Pool {
  const geometry = new THREE.BufferGeometry();
  geometry.index = model.index;
  Object.assign(geometry.attributes, model.attributes);
  const extra = attribute
    ? new THREE.InstancedBufferAttribute(new Float32Array(capacity * attribute.size), attribute.size)
    : null;
  if (extra) geometry.setAttribute(attribute!.name, extra);
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.count = 0;
  mesh.receiveShadow = true;
  // The pool surrounds the car, so culling it as a whole would never help.
  mesh.frustumCulled = false;
  let overflowed = false;
  return {
    mesh,
    clear() {
      mesh.count = 0;
    },
    push(matrix, ...data) {
      if (mesh.count >= capacity) {
        if (!overflowed) console.warn(`A roadside pool of ${capacity} overflowed; some detail is missing.`);
        overflowed = true;
        return;
      }
      mesh.setMatrixAt(mesh.count, matrix);
      if (extra) extra.array.set(data, mesh.count * extra.itemSize);
      mesh.count++;
    },
    commit() {
      mesh.instanceMatrix.needsUpdate = true;
      if (extra) extra.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.visible = mesh.count > 0;
    },
  };
}
