import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { scanTraffic, type Lamps } from '../src/world/conditions/headlights';

it('lights the lamps of cars in traffic and leaves parked ones dark', () => {
  const geometry = new THREE.BoxGeometry(1.8, 1.4, 4.5);
  // The brake is the second value: 0 rolling, 1 braking, -1 parked.
  geometry.setAttribute('aState', new THREE.InstancedBufferAttribute(new Float32Array([1, 0, 1, -1, 1, 1]), 2));
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), 3);
  for (let i = 0; i < 3; i++) mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i * 10, 0, 0));
  const traffic = new THREE.Group().add(mesh);
  const lit: number[] = [];
  const vehicle = vi.fn((matrix: THREE.Matrix4) => { lit.push(matrix.elements[12]!); });
  scanTraffic(traffic, { vehicle } as unknown as Lamps);
  expect(lit).toEqual([0, 20]);
});
