/** Turns a worker's geology data into the stack, water and spray meshes of a chunk. */
import * as THREE from 'three';
import { hash } from '../../core/noise';
import type { StackData } from './chunkGeology';
import type { CreekData } from './creek';
import type { CreekMaterials } from './creekMaterial';

const PUFFS = 14;
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;

function sprayGeometry(points: CreekData['splashes']): THREE.BufferGeometry {
  const position: number[] = [];
  const puff: number[] = [];
  const corner: number[] = [];
  const index: number[] = [];
  points.forEach((point, p) => {
    for (let i = 0; i < PUFFS; i++) {
      const first = position.length / 3;
      const phase = (i + hash(p, i)) / PUFFS;
      const size = 0.8 + hash(i, p + 7) * 1.2;
      for (const c of CORNERS) {
        position.push(point[0], point[1], point[2]);
        puff.push(phase, size);
        corner.push(c[0], c[1]);
      }
      index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('puff', new THREE.Float32BufferAttribute(puff, 2));
  geometry.setAttribute('corner', new THREE.Float32BufferAttribute(corner, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  geometry.boundingSphere!.radius += 5;
  return geometry;
}

export function stackMesh(data: StackData, material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3));
  geometry.setAttribute('splat', new THREE.BufferAttribute(data.splat, 4));
  geometry.setIndex(new THREE.BufferAttribute(data.index, 1));
  geometry.computeBoundingSphere();
  return new THREE.Mesh(geometry, material);
}

export function creekMeshes(data: CreekData, materials: CreekMaterials): THREE.Mesh[] {
  const water = new THREE.BufferGeometry();
  water.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
  water.setAttribute('flow', new THREE.BufferAttribute(data.flow, 3));
  water.setIndex(new THREE.BufferAttribute(data.index, 1));
  water.computeBoundingSphere();
  const meshes = [new THREE.Mesh(water, materials.water)];
  if (data.splashes.length) meshes.push(new THREE.Mesh(sprayGeometry(data.splashes), materials.spray));
  return meshes;
}
