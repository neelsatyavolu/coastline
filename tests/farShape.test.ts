import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createFarShape, isFar, lighter, withShadow } from '../src/car/farShape';

describe('a car far off', () => {
  it('is drawn light only once its detail is finer than a dot, later through a long lens, and does not flicker', () => {
    expect(isFar(20, 55, false)).toBe(false);
    expect(isFar(60, 55, false)).toBe(true);
    expect(isFar(60, 16, false)).toBe(false);
    const edge = Array.from({ length: 100 }, (_, i) => i).find((d) => isFar(d, 55, false))!;
    expect(isFar(edge - 1, 55, false)).toBe(false);
    expect(isFar(edge - 1, 55, true)).toBe(true);
  });

  it('has far fewer triangles, on the same corners', () => {
    const ball = new THREE.SphereGeometry(0.4, 200, 100);
    const light = lighter(ball);
    expect(light.index!.count).toBeLessThan(ball.index!.count / 2);
    expect(light.index!.count).toBeGreaterThan(600);
    expect(light.getAttribute('position')).toBe(ball.getAttribute('position'));
  });

  it('keeps the two faces of a thin panel apart', () => {
    const slab = new THREE.BoxGeometry(1, 1, 0.004);
    expect(lighter(slab).index!.count).toBeGreaterThanOrEqual(12);
  });

  it('keeps seams in a picture and changes of colour', () => {
    const ball = new THREE.SphereGeometry(0.4, 200, 100);
    const count = ball.getAttribute('position').count;
    ball.setAttribute('color', new THREE.BufferAttribute(Float32Array.from({ length: count * 3 }, (_, k) => Math.floor(k / 3) % 2), 3));
    const { index, attributes } = lighter(ball);
    const source = ball.index!;
    const mixed = (list: THREE.BufferAttribute) => { let n = 0; for (let i = 0; i < list.count; i += 3) if (attributes.uv!.getX(list.getX(i)) - attributes.uv!.getX(list.getX(i + 1)) > 0.5) n++; return n; };
    expect(mixed(source as THREE.BufferAttribute)).toBe(0);
    expect(mixed(index!)).toBe(0);
    expect(new Set(Array.from(index!.array, (v) => attributes.color!.getX(v))).size).toBe(2);
  });

  it('leaves lamps as they are', () => {
    const lamp = new THREE.PlaneGeometry(0.02, 0.02, 4, 4);
    lamp.deleteAttribute('uv');
    expect(lighter(lamp).index!.count).toBeLessThan(lamp.index!.count);
    expect(Array.from(lighter(lamp, undefined, false, () => true).index!.array)).toEqual(Array.from(lamp.index!.array));
  });

  it('keeps a light shape after the full one for its shadow, and draws the full one', () => {
    const ball = new THREE.SphereGeometry(0.4, 100, 50);
    const { geometry, full, light } = withShadow(ball);
    expect(full).toBe(ball.index!.count);
    expect(light).toBeLessThan(full);
    expect(geometry.index!.count).toBe(full + light);
    expect(geometry.drawRange).toMatchObject({ start: 0, count: full });
  });

  it('swaps the shapes there and back', () => {
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.4, 100, 50));
    const full = mesh.geometry;
    root.add(mesh);
    const shape = createFarShape(root, () => true);
    shape.show(true);
    expect(mesh.geometry).not.toBe(full);
    shape.show(false);
    expect(mesh.geometry).toBe(full);
  });
});
