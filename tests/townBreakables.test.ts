import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import { createBreakables } from '../src/patrol/town/breakables';
import { createFallen } from '../src/patrol/town/fallen';
import type { Put } from '../src/patrol/town/rings';

describe('things a car goes through', () => {
  it('breaks once, says which way it was hit, and is put back', () => {
    const hidden = new Map<number, boolean>();
    const put = Object.assign(() => 7, { hide: (id: number, on = true) => { hidden.set(id, on); }, count: 1 }) as unknown as Put;
    const broken = vi.fn(), mended = vi.fn();
    const things = createBreakables();
    things.add({ x: 10, z: 0, hw: 0.2, hd: 0.2, yaw: 0, height: 1, colour: 0, kind: 'metal', keep: 0.9, parts: [[put, 7]], broken, mended });
    expect(things.smash(12, 0, 1)).toHaveLength(0);
    expect(things.smash(10.5, 0, 1)).toHaveLength(1);
    expect(things.smash(10.5, 0, 1)).toHaveLength(0);
    expect(hidden.get(7)).toBe(true);
    things.restore();
    expect(hidden.get(7)).toBe(false);
    expect(mended).toHaveBeenCalledOnce();
  });

  it('topples a lamp the way the car was going, flat on the ground, and stays there', () => {
    const group = new THREE.Group();
    const fallen = createFallen(group, new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    const mesh = group.children[0] as THREE.InstancedMesh;
    for (const [vx, vz] of [[20, 0], [0, -30], [-9, 9], [0, 0.02]] as const) {
      fallen.clear();
      fallen.fell(5, 5, 1, vx, vz);
      for (let t = 0; t < 8; t += 1 / 60) fallen.update(1 / 60);
      const m = new THREE.Matrix4();
      mesh.getMatrixAt(0, m);
      const base = new THREE.Vector3().setFromMatrixPosition(m);
      const top = new THREE.Vector3(0, 9, 0).applyMatrix4(m).sub(base);
      expect(Math.abs(top.y)).toBeLessThan(0.6);
      expect(top.normalize().dot(new THREE.Vector3(vx, 0, vz).normalize())).toBeGreaterThan(0.99);
    }
    fallen.clear();
    expect(mesh.visible).toBe(false);
  });
});
