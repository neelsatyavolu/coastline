import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { mergeParts } from '../src/car/mergeParts';

const part = (name: string, material: THREE.Material, x = 0): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material);
  mesh.name = name;
  mesh.position.x = x;
  return mesh;
};
const plain = (color: number, roughness = 0.5, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const meshes = (root: THREE.Object3D) => { const all: THREE.Mesh[] = []; root.traverse((o) => { if (o instanceof THREE.Mesh) all.push(o); }); return all; };

describe('joining the plain parts of a car', () => {
  it('makes one mesh of the parts that move together, each keeping its place, colour and finish', () => {
    const body = new THREE.Group();
    const red = plain(0xff0000, 0.2, 1);
    body.add(part('a', red, 3), part('b', plain(0x0000ff, 0.9), -3));
    expect(mergeParts(body, () => '')).toHaveLength(1);
    const [joined, ...rest] = meshes(body);
    expect(rest).toHaveLength(0);
    const { position, color, aSurface } = joined!.geometry.attributes;
    for (let i = 0; i < position!.count; i++) {
      const right = position!.getX(i) > 0;
      expect(color!.getX(i)).toBe(right ? 1 : 0);
      expect(aSurface!.getX(i)).toBeCloseTo(right ? 0.2 : 0.9);
      expect(aSurface!.getY(i)).toBe(right ? 1 : 0);
    }
    expect(joined!.geometry.index!.count).toBe(72);
  });

  it('keeps apart wheels, shadows, one- and two-sided parts, and those told apart', () => {
    const root = new THREE.Group(), wheel = new THREE.Group();
    const shaded = part('c', plain(3));
    shaded.castShadow = true;
    wheel.add(part('tyre', plain(4)));
    root.add(wheel, part('a', plain(1)), part('b', plain(2)), shaded,
      part('d', new THREE.MeshStandardMaterial({ side: THREE.DoubleSide })), part('cabin', plain(5)));
    mergeParts(root, (mesh) => (mesh.name === 'cabin' ? 'cabin' : ''));
    expect(meshes(root)).toHaveLength(5);
  });

  it('leaves out a part that moves or hides on its own', () => {
    const car = new THREE.Group();
    car.add(part('body', plain(1)), part('seats', plain(2)), part('steering', plain(3)), part('spin_FL', plain(4)));
    mergeParts(car, () => '');
    expect(meshes(car).map((m) => m.name).sort()).toEqual(['_joined', 'spin_FL', 'steering']);
  });

  it('leaves glass, lamps, textures and lacquer alone', () => {
    const root = new THREE.Group();
    for (const material of [
      new THREE.MeshStandardMaterial({ transparent: true }), new THREE.MeshStandardMaterial({ emissive: 0xff0000 }),
      new THREE.MeshStandardMaterial({ map: new THREE.Texture() }), new THREE.MeshPhysicalMaterial(), new THREE.MeshBasicMaterial(),
    ]) root.add(part('x', material), part('y', material));
    mergeParts(root, () => '');
    expect(meshes(root)).toHaveLength(10);
  });

  it('turns mirrored parts the right way out', () => {
    const root = new THREE.Group();
    const mirrored = part('a', plain(1));
    mirrored.scale.x = -1;
    root.add(mirrored, part('b', plain(2)));
    mergeParts(root, () => '');
    const { attributes, index } = meshes(root)[0]!.geometry;
    const [a, b, c, n] = [0, 0, 0, 0].map(() => new THREE.Vector3()) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
    for (let i = 0; i < index!.count; i += 3) {
      a.fromBufferAttribute(attributes.position!, index!.getX(i));
      b.fromBufferAttribute(attributes.position!, index!.getX(i + 1));
      c.fromBufferAttribute(attributes.position!, index!.getX(i + 2));
      n.fromBufferAttribute(attributes.normal!, index!.getX(i));
      expect(b.sub(a).cross(c.sub(a)).dot(n)).toBeGreaterThan(0);
    }
  });
});
