/** Draws the spike strip: a dark folding bar studded with steel spikes, laid across the gap. */
import * as THREE from 'three';
import { ownDepth } from '../render/instancedDepth';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Box } from '../traffic/sim/collision';
import { toRoadCoords } from '../world/road';
import { surfaceHeight } from '../world/terrain';

export interface SpikeRender {
  readonly group: THREE.Group;
  update(strip: Box | null, originS: number): void;
  dispose(): void;
}

/** One metre of strip along x, centred, with its spikes. */
function metre(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [new THREE.BoxGeometry(1, 0.05, 0.36).translate(0, 0.025, 0)];
  for (let i = 0; i < 6; i++) {
    for (const z of [-0.1, 0.1]) {
      parts.push(new THREE.ConeGeometry(0.018, 0.07, 5).translate(-0.42 + i * 0.17, 0.085, z + (i % 2 ? 0.04 : -0.04)));
    }
  }
  return mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
}

export function createSpikeRender(): SpikeRender {
  const group = new THREE.Group();
  group.name = 'spike strip';
  const geometry = metre();
  const material = new THREE.MeshStandardMaterial({ color: 0x3a3d42, metalness: 0.75, roughness: 0.35 });
  const CAPACITY = 12;
  const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
  mesh.castShadow = true;
  ownDepth(mesh);
  mesh.frustumCulled = false;
  group.add(mesh);
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3(1, 1, 1);
  return {
    group,
    update(strip, originS) {
      if (!strip) {
        mesh.count = 0;
        return;
      }
      // Laid across the road: the strip's width is its box's half width, its depth along the road.
      const width = strip.halfWidth * 2;
      const count = Math.min(CAPACITY, Math.ceil(width));
      const rx = Math.cos(strip.heading);
      const rz = Math.sin(strip.heading);
      quaternion.setFromEuler(euler.set(0, -strip.heading, 0));
      for (let i = 0; i < count; i++) {
        const along = -width / 2 + (i + 0.5) * (width / count);
        const x = strip.x + rx * along;
        const z = strip.z + rz * along;
        const { s, u } = toRoadCoords(x, z);
        position.set(x, surfaceHeight(s, u) + 0.005, z + originS);
        matrix.compose(position, quaternion, scale.set(width / count, 1, 1));
        mesh.setMatrixAt(i, matrix);
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
