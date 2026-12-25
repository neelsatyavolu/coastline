import * as THREE from 'three';

const depths = new Map<string, THREE.Material>();

/**
 * Gives an instanced mesh a shadow material shared only with others of its kind. The renderer's own is used for every
 * kind of mesh, and each change from one kind to the next makes it work out the shader again.
 */
export function ownDepth(mesh: THREE.InstancedMesh): void {
  const key = `${!!mesh.instanceColor} ${mesh.geometry.hasAttribute('color')}`;
  const known = depths.get(key) ?? new THREE.MeshDepthMaterial();
  depths.set(key, known);
  mesh.customDepthMaterial = known;
}
