/**
 * Ground built as one mesh for the whole town (roads, kerbs, walls), of which only the part
 * round the driver is drawn. Its triangles are sorted by map cell once; as the driver moves or
 * the camera turns, the cells in reach and in view are copied into the index the graphics card reads.
 */
import * as THREE from 'three';
import { covers, inSector, widened, type Sector } from './sector';

const CELL = 120;
/** The index is filled again after the driver moves this far. */
const STEP = 30;
/** Drawn all the way round this close by, for the shadows of walls behind the camera, m. */
const ROUND = 120;

export interface Patch {
  /** Without a `view`, the ground all the way round is drawn. */
  update(x: number, z: number, view?: Sector | null): void;
}

/** Limits a mesh or line set to `reach` metres from the driver. */
export function createPatch(object: THREE.Mesh | THREE.LineSegments, reach: number): Patch {
  const { geometry } = object;
  const corners = object instanceof THREE.LineSegments ? 2 : 3;
  const position = geometry.attributes.position!;
  const vertex = geometry.index ? (n: number) => geometry.index!.getX(n) : (n: number) => n;
  const total = geometry.index ? geometry.index.count : position.count;

  const cells = new Map<string, { x: number; z: number; list: number[] }>();
  for (let n = 0; n < total; n += corners) {
    let x = 0, z = 0;
    for (let k = 0; k < corners; k++) {
      x += position.getX(vertex(n + k)) / corners;
      z += position.getZ(vertex(n + k)) / corners;
    }
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL);
    const key = `${i},${j}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, cell = { x: (i + 0.5) * CELL, z: (j + 0.5) * CELL, list: [] });
    for (let k = 0; k < corners; k++) cell.list.push(vertex(n + k));
  }
  const sorted = [...cells.values()].map(({ x, z, list }) => ({
    x, z, list: Uint32Array.from(list),
    /** To the furthest corner of its triangles. */
    radius: list.reduce((most, n) => Math.max(most, Math.hypot(position.getX(n) - x, position.getZ(n) - z)), 0),
  }));

  const index = new THREE.BufferAttribute(new Uint32Array(total), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  object.frustumCulled = false;

  let lastX = Infinity, lastZ = Infinity;
  let cut: Sector | null = null;
  return {
    update(x, z, view = null) {
      if (Math.hypot(x - lastX, z - lastZ) < STEP && covers(cut, view)) return;
      lastX = x;
      lastZ = z;
      cut = view && widened(view);
      let count = 0;
      for (const cell of sorted) {
        // To the nearest edge of the cell.
        const distance = Math.hypot(Math.max(0, Math.abs(cell.x - x) - CELL / 2), Math.max(0, Math.abs(cell.z - z) - CELL / 2));
        if (distance > reach + STEP || (cut && distance > ROUND + STEP && !inSector(cut, cell.x, cell.z, cell.radius))) continue;
        (index.array as Uint32Array).set(cell.list, count);
        count += cell.list.length;
      }
      geometry.setDrawRange(0, count);
      index.clearUpdateRanges();
      index.addUpdateRange(0, count);
      index.needsUpdate = true;
    },
  };
}
