import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { bake } from '../src/police/standing';

describe('standing cruisers', () => {
  it('bake a model into one shape for each material, with every part where it stood', () => {
    const paint = new THREE.MeshStandardMaterial(), rubber = new THREE.MeshStandardMaterial();
    const model = new THREE.Group();
    for (const [x, material] of [[-3, paint], [3, paint], [0, rubber]] as const) {
      const part = new THREE.Mesh(new THREE.BoxGeometry(), material);
      part.position.x = x;
      model.add(part);
    }
    model.position.set(50, 0, 0);
    const baked = bake(model);
    expect(baked).toHaveLength(2);
    const { geometry } = baked.find((b) => b.material === paint)!;
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.min.x).toBeCloseTo(-3.5);
    expect(geometry.boundingBox!.max.x).toBeCloseTo(3.5);
  });
});
