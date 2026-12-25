import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { lampsOf } from '../src/world/conditions/headlights';

const box = (name: string, w: number, h: number, d: number, x: number, y: number, z: number): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d));
  mesh.name = name;
  mesh.position.set(x, y, z);
  return mesh;
};

describe('where a car’s lamps glow', () => {
  // A body 1.9 m wide with mirrors out to 2.2 m.
  const car = (...lamps: THREE.Object3D[]) => new THREE.Group().add(box('body', 1.9, 1.2, 4.8, 0, 0.8, 0), box('mirrors', 2.2, 0.1, 0.1, 0, 1, -0.5), ...lamps);

  it('is on its own lamp meshes, not out at the mirrors', () => {
    const { heads, tails } = lampsOf(car(
      box('lamps_brake', 0.3, 0.1, 0.05, -0.7, 0.9, 2.36), box('lamps_brake_1', 0.3, 0.1, 0.05, 0.7, 0.9, 2.36),
      box('lamps_head', 0.3, 0.1, 0.05, -0.7, 0.7, -2.3), box('lamps_head_1', 0.3, 0.1, 0.05, 0.7, 0.7, -2.3),
    ));
    expect(tails.map((p) => [Math.sign(p.x), +p.y.toFixed(2)])).toEqual([[-1, 0.9], [1, 0.9]]);
    for (const p of [...heads, ...tails]) expect(Math.abs(p.x)).toBeLessThan(0.86);
    expect(tails[0]!.z).toBeCloseTo(2.385);
    expect(heads[0]!.z).toBeCloseTo(-2.325);
  });

  it('falls back to the car’s size without them', () => {
    expect(lampsOf(car()).tails).toHaveLength(2);
  });

  it('is one light in the middle for a car with only that', () => {
    const { tails } = lampsOf(car(box('lamps_brake', 0.2, 0.1, 0.05, 0, 0.5, 2.4)));
    expect(tails).toHaveLength(1);
    expect(tails[0]!.x).toBeCloseTo(0);
  });
});
