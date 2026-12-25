import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { castsIntoBox, SHADOW_BOX } from '../src/world/sunShadow';

describe('what the sun\'s shadow map covers', () => {
  const sun = new THREE.Vector3(0.6, 0.3, -0.74).normalize();
  const { reach, back, near, far } = SHADOW_BOX;
  const camera = new THREE.OrthographicCamera(-reach, reach, reach, -reach, near, far);
  camera.position.copy(sun).multiplyScalar(back);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  it('agrees with the camera that draws it', () => {
    const at = new THREE.Vector3();
    let inside = 0;
    for (let n = 0; n < 4000; n++) {
      at.set(Math.sin(n * 12.9) * 260, Math.sin(n * 4.1) * 6, Math.sin(n * 78.2) * 260);
      const casts = castsIntoBox(at.x, at.y, at.z, 0, [sun.x, sun.y, sun.z]);
      at.project(camera);
      const seen = Math.abs(at.x) < 1 && Math.abs(at.y) < 1 && Math.abs(at.z) < 1;
      expect(casts).toBe(seen);
      if (seen) inside++;
    }
    expect(inside).toBeGreaterThan(100);
  });

  it('counts something that only overlaps the edge', () => {
    const side = new THREE.Vector3().crossVectors(sun, new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(reach + 2);
    const light = [sun.x, sun.y, sun.z] as const;
    expect(castsIntoBox(side.x, side.y, side.z, 1, light)).toBe(false);
    expect(castsIntoBox(side.x, side.y, side.z, 3, light)).toBe(true);
  });
});
