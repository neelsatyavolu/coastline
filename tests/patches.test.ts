import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createPatch } from '../src/patrol/town/patches';

/** A strip of 1 m triangles along x, from 0 to `length`. */
function strip(length: number): THREE.BufferGeometry {
  const at: number[] = [];
  for (let x = 0; x < length; x++) at.push(x, 0, 0, x + 1, 0, 0, x, 0, 1);
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
}

const drawn = (g: THREE.BufferGeometry): Set<number> =>
  new Set(Array.from({ length: g.drawRange.count }, (_, n) => g.attributes.position!.getX(g.index!.getX(n))));

describe('a patch of ground', () => {
  it('draws everything in reach and little beyond it', () => {
    const mesh = new THREE.Mesh(strip(3000));
    const patch = createPatch(mesh, 400);
    for (const x of [1500, 1520, 1700, 20]) {
      patch.update(x, 0);
      const seen = drawn(mesh.geometry);
      for (let at = Math.max(0, x - 400); at < Math.min(3000, x + 400); at++) expect(seen.has(at)).toBe(true);
      expect(seen.size).toBeLessThan(400 * 2 + 400);
    }
  });

  it('keeps whole triangles', () => {
    const mesh = new THREE.Mesh(strip(1000));
    createPatch(mesh, 200).update(500, 0);
    const { index, drawRange } = mesh.geometry;
    for (let n = 0; n < drawRange.count; n += 3) {
      expect(index!.getX(n) % 3).toBe(0);
      expect(index!.getX(n + 2)).toBe(index!.getX(n) + 2);
    }
  });
});
