import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ShadowShell, shellOf, shellShadows } from '../src/car/shadowShell';

const caster = (geometry: THREE.BufferGeometry, side: THREE.Side = THREE.FrontSide): THREE.Mesh => {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ side }));
  mesh.castShadow = true;
  return mesh;
};
const alone = (meshes: THREE.Mesh[]) => {
  const car = new THREE.Group().add(...meshes);
  car.updateMatrixWorld(true);
  return shellOf(meshes, car, car);
};
const shells = (root: THREE.Object3D) => root.children.filter((o) => o instanceof ShadowShell);

describe('a car\'s shadow shape', () => {
  it('has far fewer triangles than a fine part, and covers the same space', () => {
    const ball = caster(new THREE.SphereGeometry(0.5, 256, 128));
    ball.position.x = 2;
    const shell = alone([ball]);
    expect(shell.index!.count).toBeLessThan((ball.geometry.index!.count) / 2);
    const box = new THREE.Box3().setFromBufferAttribute(shell.getAttribute('position') as THREE.BufferAttribute);
    expect(box.min.x).toBeCloseTo(1.5, 1);
    expect(box.max.x).toBeCloseTo(2.5, 1);
    expect(box.max.y).toBeCloseTo(0.5, 1);
  });

  it('keeps both faces of a thin panel, and faces turned the way they were', () => {
    const panel = new THREE.PlaneGeometry(1, 1), back = new THREE.PlaneGeometry(1, 1).rotateY(Math.PI);
    expect(alone([caster(panel), caster(panel), caster(back)]).index!.count).toBe(12);
    const mirrored = caster(panel);
    mirrored.scale.x = -1;
    const { index, attributes } = alone([mirrored]);
    const [a, b, c] = [0, 1, 2].map((i) => new THREE.Vector3().fromBufferAttribute(attributes.position as THREE.BufferAttribute, index!.getX(i)));
    expect(b!.sub(a!).cross(c!.sub(a!)).z).toBeGreaterThan(0);
  });

  it('goes with a part that moves or hides on its own', () => {
    const car = new THREE.Group(), body = caster(new THREE.BoxGeometry()), roof = caster(new THREE.BoxGeometry());
    roof.name = 'overhead';
    roof.position.set(0, 1, 0);
    car.add(body, roof);
    shellShadows(car);
    expect(shells(car)).toHaveLength(1);
    const [own] = shells(roof) as ShadowShell[];
    own!.geometry.computeBoundingBox();
    expect(own!.geometry.boundingBox!.max.y).toBeCloseTo(0.5);
  });

  it('measures detail in metres, whatever the scale of the group it is in', () => {
    const detail = (scale: number) => {
      const car = new THREE.Group(), group = new THREE.Group();
      group.scale.setScalar(scale);
      group.add(caster(new THREE.SphereGeometry(0.5 / scale, 128, 64)));
      shellShadows(car.add(group));
      return (shells(group)[0] as ShadowShell).geometry.index!.count;
    };
    expect(Math.abs(detail(4) / detail(1) - 1)).toBeLessThan(0.05);
  });

  it('takes over the shadows, one for each kind of side, and is drawn only in the shadow map', () => {
    const car = new THREE.Group();
    const parts = [caster(new THREE.BoxGeometry()), caster(new THREE.BoxGeometry(2)), caster(new THREE.BoxGeometry(), THREE.DoubleSide)];
    const cut = caster(new THREE.BoxGeometry());
    (cut.material as THREE.Material).alphaTest = 0.5;
    car.add(...parts, cut);
    shellShadows(car);
    expect(parts.map((p) => p.castShadow)).toEqual([false, false, false]);
    expect(cut.castShadow).toBe(true);
    expect(shells(car)).toHaveLength(2);
    const [copy] = shells(car.clone(true)) as ShadowShell[];
    expect(copy!.castShadow).toBe(true);
    expect(copy!.geometry.drawRange.count).toBe(-1);
    copy!.onBeforeShadow();
    expect(copy!.geometry.drawRange.count).toBe(Infinity);
    copy!.onAfterShadow();
    expect(copy!.geometry.drawRange.count).toBe(-1);
  });
});
