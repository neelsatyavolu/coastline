/**
 * A lighter version of a car for when it is far off: corners that fall within the same dot of
 * the screen are joined. It uses the same corners, so it takes no more than a second index.
 */
import * as THREE from 'three';
import { cellKey, inCar } from './cells';

/** Corners closer together than this become one, m. The lighter version shows once a dot covers as much. */
const CELL = 0.03;
/** The same for a shadow alone, whose edge is blurred over more than this. */
const SHADOW_CELL = 0.07;
/** Dots down a large, sharp screen; on a smaller one the change comes later than it could. */
const DOTS = 1600;
/** Share of the switching distance a car comes back in by before its detail returns, so it does not flicker. */
const HOLD = 0.88;
/** Shapes with fewer corners than this are left as they are. */
const SMALL = 1500;
/** Corners are alike when their normals are within about 45 degrees, and their colours and places in a picture this close. */
const FACING = 0.7;
const LIKE = 0.03;

/** Whether a car this far off, m, through a lens this tall, degrees, is drawn light. */
export function isFar(distance: number, fov: number, was: boolean): boolean {
  const dot = (2 * distance * Math.tan(THREE.MathUtils.degToRad(fov) / 2)) / DOTS;
  return dot > (was ? CELL * HOLD : CELL);
}

/** Whether two corners look alike, so one can stand for both: a panel's two faces, a seam in its picture and a change of colour stay. */
function alike(attributes: readonly (THREE.BufferAttribute | THREE.InterleavedBufferAttribute)[], normal: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined, a: number, b: number): boolean {
  if (normal && normal.getX(a) * normal.getX(b) + normal.getY(a) * normal.getY(b) + normal.getZ(a) * normal.getZ(b) < FACING) return false;
  return attributes.every((attribute) => {
    for (let k = 0; k < attribute.itemSize; k++) if (Math.abs(attribute.getComponent(a, k) - attribute.getComponent(b, k)) > LIKE) return false;
    return true;
  });
}

/** The same corners with the triangles that vanish at that distance left out. `matrix` takes them to the car's frame, in metres. A shadow needs only its `outline`. Corners in `keep` stay as they are, such as those of lamps, which are seen however small. */
export function lighter(source: THREE.BufferGeometry, matrix = new THREE.Matrix4(), outline = false, keep?: (corner: number) => boolean): THREE.BufferGeometry {
  const position = source.getAttribute('position'), normal = source.getAttribute('normal');
  const looks = Object.entries(source.attributes).filter(([name]) => name !== 'position' && name !== 'normal' && name !== 'tangent').map(([, attribute]) => attribute);
  const known = new Map<number, number[]>();
  const point = new THREE.Vector3();
  const corners = Array.from({ length: position.count }, (_, i) => {
    if (keep?.(i)) return i;
    const key = cellKey(point.fromBufferAttribute(position, i).applyMatrix4(matrix), outline ? SHADOW_CELL : CELL);
    const here = known.get(key);
    const same = here?.find((other) => outline || alike(looks, normal, i, other));
    if (same !== undefined) return same;
    if (here) here.push(i);
    else known.set(key, [i]);
    return i;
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

/** The same shape with a lighter one kept after it in the index, for its shadow; says how long each is. */
export function withShadow(source: THREE.BufferGeometry): { geometry: THREE.BufferGeometry; full: number; light: number } {
  const geometry = lighter(source, undefined, true);
  const light = Array.from(geometry.index!.array);
  const all = source.index ? Array.from(source.index.array) : Array.from({ length: source.getAttribute('position').count }, (_, i) => i);
  geometry.setIndex(all.concat(light));
  geometry.setDrawRange(0, all.length);
  return { geometry, full: all.length, light: light.length };
}

export interface FarShape {
  /** Shows the light version or the full one. */
  show(far: boolean): void;
  dispose(): void;
}

export function createFarShape(root: THREE.Object3D, include: (mesh: THREE.Mesh) => boolean): FarShape {
  const parts: { mesh: THREE.Mesh; full: THREE.BufferGeometry; light: THREE.BufferGeometry }[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !include(object)) return;
    const full = object.geometry as THREE.BufferGeometry;
    if (full.getAttribute('position').count < SMALL || full.groups.length) return;
    parts.push({ mesh: object, full, light: lighter(full, inCar(object, root)) });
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
