/**
 * A lighter version of a car for when it is far off: corners that fall within the same dot of
 * the screen are joined. It uses the same corners, so it takes no more than a second index.
 */
import * as THREE from 'three';
import { cellKey } from './cells';

/** Corners closer together than this become one, m. The lighter version shows once a dot covers as much. */
const CELL = 0.03;
/** Dots down a large, sharp screen; on a smaller one the change comes later than it could. */
const DOTS = 1600;
/** Share of the switching distance a car comes back in by before its detail returns, so it does not flicker. */
const HOLD = 0.88;
/** Shapes with fewer corners than this are left as they are. */
const SMALL = 1500;

/** Whether a car this far off, m, through a lens this tall, degrees, is drawn light. */
export function isFar(distance: number, fov: number, was: boolean): boolean {
  const dot = (2 * distance * Math.tan(THREE.MathUtils.degToRad(fov) / 2)) / DOTS;
  return dot > (was ? CELL * HOLD : CELL);
}

/** The same corners with the triangles that vanish at that distance left out. */
export function lighter(source: THREE.BufferGeometry, matrix = new THREE.Matrix4()): THREE.BufferGeometry {
  const position = source.getAttribute('position'), normal = source.getAttribute('normal');
  const known = new Map<number, number>();
  const point = new THREE.Vector3();
  const corners = Array.from({ length: position.count }, (_, i) => {
    point.fromBufferAttribute(position, i).applyMatrix4(matrix);
    // Only corners that face the same way, or a panel's two faces and its edges would swap their light.
    const way = normal ? [normal.getX(i), normal.getY(i), normal.getZ(i)].reduce((sum, n) => sum * 8 + Math.round(n * 1.5) + 4, 0) : 0;
    const key = cellKey(point, CELL) * 512 + way;
    if (!known.has(key)) known.set(key, i);
    return known.get(key)!;
  });
  const index: number[] = [];
  const count = source.index?.count ?? position.count;
  for (let i = 0; i + 2 < count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => corners[source.index ? source.index.getX(i + k) : i + k]!) as [number, number, number];
    if (a !== b && b !== c && c !== a) index.push(a, b, c);
  }
  const light = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) light.setAttribute(name, attribute);
  light.setIndex(index);
  if (!source.boundingSphere) source.computeBoundingSphere();
  light.boundingSphere = source.boundingSphere!.clone();
  return light;
}

export interface FarShape {
  /** Shows the light version or the full one. */
  show(far: boolean): void;
  dispose(): void;
}

export function createFarShape(root: THREE.Object3D, include: (mesh: THREE.Mesh) => boolean): FarShape {
  const parts: { mesh: THREE.Mesh; full: THREE.BufferGeometry; light: THREE.BufferGeometry }[] = [];
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !include(object)) return;
    const full = object.geometry as THREE.BufferGeometry;
    if (full.getAttribute('position').count < SMALL || full.groups.length) return;
    parts.push({ mesh: object, full, light: lighter(full, object.matrix) });
  });
  let shown = false;
  return {
    show(far) {
      if (far === shown) return;
      shown = far;
      for (const { mesh, full, light } of parts) mesh.geometry = far ? light : full;
    },
    dispose() {
      for (const { full, light } of parts) {
        full.dispose();
        light.dispose();
      }
    },
  };
}
