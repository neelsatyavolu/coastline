/** Level-of-detail settings shared by the vegetation shaders; the flora feature sets them. */
import * as THREE from 'three';
import type { Quality } from '../../render/quality';

export const floraDetail = {
  /** Distances over which near trees dissolve into impostors. */
  treeRange: { value: new THREE.Vector2(150, 170) },
  /** Scales how far ground cover is drawn. */
  coverReach: { value: 1 },
  /** Chunks around the car that draw near trees and small plants. */
  chunkReach: 2,
};

export function applyFloraQuality(quality: Quality): void {
  if (quality === 'low') {
    // Both ranges stay inside the single chunk of geometry drawn around the car.
    floraDetail.treeRange.value.set(60, 75);
    floraDetail.coverReach.value = 0.5;
    floraDetail.chunkReach = 1;
  } else {
    floraDetail.treeRange.value.set(150, 170);
    floraDetail.coverReach.value = 1;
    floraDetail.chunkReach = 2;
  }
}
