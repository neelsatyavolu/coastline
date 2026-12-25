/**
 * Gives a car one light shape for the sun's shadow map in place of its full parts. A dot of
 * that map is 4.5 cm across, so detail finer than CELL cannot show in it, and a car of
 * 100,000 triangles would be drawn a second time for nothing.
 */
import * as THREE from 'three';
import { cellKey, inCar, movesAlone } from './cells';

/** Corners closer together than this become one, m. */
const CELL = 0.03;

const none = (side: THREE.Side) => new THREE.MeshBasicMaterial({ side });
const FRONT = none(THREE.FrontSide), DOUBLE = none(THREE.DoubleSide);

/** Drawn into the shadow map and nowhere else. A class, so that copies of a car keep the behaviour. */
export class ShadowShell extends THREE.Mesh {
  override castShadow = true;

  override onBeforeShadow(): void { this.geometry.setDrawRange(0, Infinity); }

  // The renderer leaves out a range of less than nothing.
  override onAfterShadow(): void { this.geometry.setDrawRange(0, -1); }
}

const isSolid = (material: THREE.Material | THREE.Material[]): material is THREE.Material =>
  !Array.isArray(material) && material.visible && !material.alphaTest && !material.alphaToCoverage;

/** One number for three corners; no car has 200,000 cells. */
const numbered = (a: number, b: number, c: number): number => (a * 200_000 + b) * 200_000 + c;

/** The meshes' triangles in the frame of `node`, with corners in the same cell of the car joined and what that flattens left out. */
export function shellOf(meshes: readonly THREE.Mesh[], node: THREE.Object3D, car: THREE.Object3D): THREE.BufferGeometry {
  const places: number[] = [], index: number[] = [];
  const known = new Map<number, number>();
  const seen = new Set<number>();
  const point = new THREE.Vector3();
  for (const mesh of meshes) {
    const toNode = inCar(mesh, node), toCar = inCar(mesh, car);
    const source = mesh.geometry as THREE.BufferGeometry;
    const position = source.getAttribute('position');
    const corners = Array.from({ length: position.count }, (_, i) => {
      const key = cellKey(point.fromBufferAttribute(position, i).applyMatrix4(toCar), CELL);
      const at = known.get(key) ?? places.length / 3;
      if (!known.has(key)) {
        known.set(key, at);
        point.fromBufferAttribute(position, i).applyMatrix4(toNode);
        places.push(point.x, point.y, point.z);
      }
      return at;
    });
    const flipped = toNode.determinant() < 0;
    const count = source.index?.count ?? position.count;
    for (let i = 0; i + 2 < count; i += 3) {
      const [a, second, third] = [0, 1, 2].map((k) => corners[source.index ? source.index.getX(i + k) : i + k]!) as [number, number, number];
      const [b, c] = flipped ? [third, second] : [second, third];
      if (a === b || b === c || c === a) continue;
      // The same triangle however it is turned, but not its other face.
      const key = a < b && a < c ? numbered(a, b, c) : b < c ? numbered(b, c, a) : numbered(c, a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      index.push(a, b, c);
    }
  }
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
  shell.setIndex(index);
  shell.computeBoundingSphere();
  shell.setDrawRange(0, -1);
  return shell;
}

/** Hands the shadows of everything under `car` to shells: one for each part that moves, and for one- and two-sided surfaces. */
export function shellShadows(car: THREE.Object3D): void {
  car.updateWorldMatrix(true, true);
  const groups = new Map<string, { node: THREE.Object3D; meshes: THREE.Mesh[] }>();
  car.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || object instanceof ShadowShell || !object.castShadow || !object.visible || !object.parent) return;
    if (!isSolid(object.material) || object.children.length) return;
    const node = movesAlone(object) ? object : object.parent;
    const key = `${node.id} ${object.material.side}`;
    groups.set(key, { node, meshes: [...(groups.get(key)?.meshes ?? []), object] });
  });
  for (const { node, meshes } of groups.values()) {
    const first = meshes[0]!;
    const shell = new ShadowShell(shellOf(meshes, node, car), (first.material as THREE.Material).side === THREE.DoubleSide ? DOUBLE : FRONT);
    shell.name = `${node.name}_shadow`;
    node.add(shell);
    for (const mesh of meshes) mesh.castShadow = false;
  }
}
