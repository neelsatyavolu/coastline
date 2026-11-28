import { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
// @ts-expect-error The asset scripts are plain JavaScript.
import { creaseNormals } from '../scripts/assets/car/normals.mjs';

/** Two triangles hinged on the x axis, the second bent `degrees` out of the first's plane. */
function hinge(degrees: number) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const bend = (degrees * Math.PI) / 180;
  const attribute = (values: number[]) =>
    doc.createAccessor().setType('VEC3').setArray(new Float32Array(values)).setBuffer(buffer);
  const primitive = doc.createPrimitive()
    .setAttribute('POSITION', attribute([0, 0, 0, 1, 0, 0, 0, 0, -1, 0, -Math.sin(bend), Math.cos(bend)]))
    // Deliberately wrong, as smeared source normals are.
    .setAttribute('NORMAL', attribute([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array([0, 1, 2, 1, 0, 3])).setBuffer(buffer));
  creaseNormals(primitive, 35);
  const position = primitive.getAttribute('POSITION')!;
  const normal = primitive.getAttribute('NORMAL')!;
  const indices = Array.from(primitive.getIndices()!.getArray()!);
  /** The normals the corners at the origin ended up with. */
  return indices.filter((i) => Math.hypot(...position.getElement(i, [])) < 1e-6).map((i) => normal.getElement(i, []));
}

describe('rebuilt normals', () => {
  it('smooth across a gentle bend', () => {
    const [a, b] = hinge(10);
    expect(Math.hypot(a![0]! - b![0]!, a![1]! - b![1]!, a![2]! - b![2]!)).toBeLessThan(1e-4);
    expect(a![1]).toBeGreaterThan(0.99);
  });

  it('keep a sharp edge sharp', () => {
    const [a, b] = hinge(90);
    const dot = a![0]! * b![0]! + a![1]! * b![1]! + a![2]! * b![2]!;
    expect(Math.abs(dot)).toBeLessThan(1e-4);
  });
});
