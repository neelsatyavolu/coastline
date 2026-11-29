/**
 * A catalog sports car dressed as a police interceptor: black with white doors
 * and roof, and a light bar. It comes out shaped like the police models, so the
 * police renderer draws it the same way: `lamps_*` groups, `bar_red` and
 * `bar_blue` materials, and `hub_*` and `spin_*` wheel nodes.
 */
import * as THREE from 'three';
import { refine } from '../car/carMaterials';
import { bodyAhead, type CarEntry } from '../car/catalog/types';
import { WHEELS } from '../car/modelContract';

const BLACK = new THREE.Color(0x05070a);
const WHITE = new THREE.Color(0xe8ebe6);
/** White doors: this share of the wheelbase either side of the middle of the car, from this height up, metres. */
const DOOR_SHARE = 0.3;
const SILL = 0.3;
/** White roof: within this of the top of the car, metres. */
const ROOF = 0.1;
const BAR = { width: 0.5, height: 0.085, depth: 0.24 };

const GROUPED = /^(lamps_head|lamps_brake|screen|mirrors|overhead_cover)/;
const groupOf = (object: THREE.Object3D): string =>
  [object, object.parent].find((o) => o && GROUPED.test(o.name))?.name.match(GROUPED)?.[1] ?? '';

/** Height of the bodywork over the middle of the cabin, in `root`'s frame. */
function roofHeight(meshes: readonly THREE.Mesh[]): number {
  const point = new THREE.Vector3();
  let top = 0;
  for (const mesh of meshes) {
    const position = mesh.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      if (Math.abs(point.x) < 0.4 && Math.abs(point.z) < 0.5 && point.y > top) top = point.y;
    }
  }
  return top;
}

/** Colours each point of the bodywork black or white by where it is on the car. */
function livery(mesh: THREE.Mesh, doors: number, roof: number): void {
  const geometry = mesh.geometry.clone();
  const position = geometry.getAttribute('position');
  const colours = new Float32Array(position.count * 3);
  const point = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    const door = Math.abs(point.z) < doors && point.y > SILL && Math.abs(point.x) > 0.6;
    const top = point.y > roof - ROOF && Math.abs(point.z) < doors;
    (door || top ? WHITE : BLACK).toArray(colours, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  mesh.geometry = geometry;
}

function lightBar(height: number): THREE.Group {
  const bar = new THREE.Group();
  bar.name = 'light_bar';
  const part = (name: string, colour: number, width: number, x: number, tall: number): void => {
    const material = new THREE.MeshStandardMaterial({ color: colour, roughness: 0.25, metalness: 0.1 });
    material.name = name;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, tall, BAR.depth), material);
    mesh.position.set(x, height + tall / 2, 0);
    bar.add(mesh);
  };
  part('bar_base', 0x0b0d10, BAR.width * 2 + 0.16, 0, 0.035);
  part('bar_red', 0x7a0b06, BAR.width, -BAR.width / 2 - 0.04, BAR.height);
  part('bar_blue', 0x0a1f7a, BAR.width, BAR.width / 2 + 0.04, BAR.height);
  return bar;
}

/** Dresses a freshly loaded catalog model; returns the car centred on its body. */
export function dressInterceptor(scene: THREE.Object3D, { spec, look }: CarEntry): THREE.Group {
  const root = new THREE.Group();
  // The police place a car by the middle of its body, the catalog by its centre of mass.
  scene.position.z += bodyAhead(spec);
  root.add(scene);
  root.updateMatrixWorld(true);

  const sun = { value: 1 };
  const cache = new Map<THREE.Material, ReturnType<typeof refine>>();
  const meshes: THREE.Mesh[] = [];
  const paint: THREE.Mesh[] = [];
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const source = object.material as THREE.MeshStandardMaterial;
    const group = groupOf(object);
    if (group === 'screen' || group === 'mirrors' || group === 'overhead_cover') {
      object.material = new THREE.MeshBasicMaterial({ color: 0x0a0d10, side: THREE.DoubleSide });
      object.visible = group !== 'overhead_cover';
    } else if (group.startsWith('lamps')) {
      // The renderer gives each car its own lamp material, glowing through this map.
      object.material = new THREE.MeshStandardMaterial({
        color: source.map ? 0xffffff : source.color, map: source.map, metalness: 0.6, roughness: 0.18, side: THREE.DoubleSide,
      });
    } else {
      if (!cache.has(source)) cache.set(source, refine(source, look, 0xffffff, sun));
      const { material, role, castShadow } = cache.get(source)!;
      object.material = material;
      object.visible = role !== 'hidden';
      object.castShadow = castShadow;
      object.receiveShadow = role !== 'glass';
      if (role === 'glass') object.renderOrder = 3;
      if (role === 'paint') paint.push(object);
      if (role !== 'hidden') meshes.push(object);
    }
  });

  const roof = roofHeight(meshes);
  for (const mesh of paint) {
    livery(mesh, spec.wheelbase * DOOR_SHARE, roof);
    const material = mesh.material as THREE.MeshStandardMaterial;
    material.map = null;
    material.vertexColors = true;
  }
  root.add(lightBar(roof - 0.01));

  // The renderer turns a wheel about its node's X axis, whatever the model's own nodes hold.
  for (const key of WHEELS) {
    const hub = scene.getObjectByName(`hub_${key}`);
    const spin = scene.getObjectByName(`spin_${key}`);
    if (!hub || !spin) continue;
    const roll = new THREE.Group();
    spin.name = `wheel_${key}`;
    roll.name = `spin_${key}`;
    hub.add(roll);
    roll.add(spin);
  }
  return root;
}
