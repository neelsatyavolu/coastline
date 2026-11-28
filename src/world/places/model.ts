/**
 * The kit model of the towns and gantry signs in one chunk, as plain arrays so
 * the places worker can build it off the main thread. A town chunk takes tens of
 * milliseconds to model, far longer than a frame.
 */
import * as THREE from 'three';
import { CHUNK_LENGTH } from '../chunkTypes';
import { createKit } from '../landmarks/kit';
import { townsBetween } from '../towns';
import { gantriesBetween, gantry } from './gantries';
import { boardGeometry } from './gantrySigns';
import { townInChunk } from './town';

export interface Packed {
  readonly attributes: Readonly<Record<string, { readonly array: Float32Array; readonly size: number }>>;
  readonly centre: readonly [number, number, number];
  readonly radius: number;
}

export interface PlacesModel {
  readonly index: number;
  /** With the fine detail, for near chunks. */
  readonly near: Packed;
  /** Without it, for distant chunks. */
  readonly far: Packed;
  /** The faces of the gantry boards, drawn with the sign texture. */
  readonly boards: Packed | null;
}

/** Whether the chunk at `index` holds any part of a town or a gantry. */
export function hasPlaces(index: number): boolean {
  const s0 = index * CHUNK_LENGTH;
  return townsBetween(s0, s0 + CHUNK_LENGTH).length > 0 || gantriesBetween(s0, s0 + CHUNK_LENGTH).length > 0;
}

function pack(geometry: THREE.BufferGeometry): Packed {
  const attributes: Record<string, { array: Float32Array; size: number }> = {};
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    attributes[name] = { array: (attribute as THREE.BufferAttribute).array as Float32Array, size: attribute.itemSize };
  }
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const sphere = geometry.boundingSphere!;
  return { attributes, centre: [sphere.center.x, sphere.center.y, sphere.center.z], radius: sphere.radius };
}

export function unpack(packed: Packed): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  for (const [name, { array, size }] of Object.entries(packed.attributes)) {
    geometry.setAttribute(name, new THREE.BufferAttribute(array, size));
  }
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(...packed.centre), packed.radius);
  return geometry;
}

/** Models the towns and gantries of the chunk at `index`; null when it has none. */
export function buildPlacesModel(index: number): PlacesModel | null {
  const s0 = index * CHUNK_LENGTH;
  const towns = townsBetween(s0, s0 + CHUNK_LENGTH);
  const gantries = gantriesBetween(s0, s0 + CHUNK_LENGTH);
  if (towns.length === 0 && gantries.length === 0) return null;
  const kit = createKit();
  for (const town of towns) townInChunk(kit, town, s0);
  for (const g of gantries) gantry(kit, s0, g);
  const faces = gantries.length ? boardGeometry(kit, s0, gantries) : null;
  return { index, near: pack(kit.build(false)), far: pack(kit.build(true)), boards: faces ? pack(faces) : null };
}

/** The buffers to hand over with a model posted between threads. */
export function transferables(model: PlacesModel): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>();
  for (const packed of [model.near, model.far, model.boards]) {
    for (const { array } of Object.values(packed?.attributes ?? {})) out.add(array.buffer as ArrayBuffer);
  }
  return [...out];
}
