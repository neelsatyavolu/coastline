/**
 * Ground built as one mesh for the whole town (roads, kerbs, walls), of which only the part
 * round the driver is drawn. Its triangles are sorted by map cell once; as the driver moves,
 * the cells in reach are copied into the index the graphics card reads.
 */
import * as THREE from 'three';

const CELL = 120;
/** The index is filled again after the driver moves this far. */
const STEP = 30;

export interface Patch {
  update(x: number, z: number): void;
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
  const sorted = [...cells.values()].map(({ x, z, list }) => ({ x, z, list: Uint32Array.from(list) }));

  const index = new THREE.BufferAttribute(new Uint32Array(total), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  object.frustumCulled = false;

  let lastX = Infinity, lastZ = Infinity;
  return {
    update(x, z) {
      if (Math.hypot(x - lastX, z - lastZ) < STEP) return;
      lastX = x;
      lastZ = z;
      let count = 0;
      for (const cell of sorted) {
        // To the nearest edge of the cell.
        if (Math.hypot(Math.max(0, Math.abs(cell.x - x) - CELL / 2), Math.max(0, Math.abs(cell.z - z) - CELL / 2)) > reach + STEP) continue;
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
