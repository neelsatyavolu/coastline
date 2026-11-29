/**
 * A catalog sports car dressed as a police interceptor: black with white doors
 * and roof, a light bar and tinted windows. Up to six are on screen, so what the
 * tint hides is not drawn and only the bodywork casts a shadow. It comes out shaped like the police models, so the
 * police renderer draws it the same way: `lamps_*` groups, `bar_red` and
 * `bar_blue` materials, and `hub_*` and `spin_*` wheel nodes.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { refine } from '../car/carMaterials';
import { bodyAhead, type CarEntry } from '../car/catalog/types';
import { WHEELS } from '../car/modelContract';

/** Linear colours, as the shader takes them. */
const BLACK = '0.004, 0.005, 0.007';
const WHITE = '0.78, 0.8, 0.77';
/** White doors: this share of the wheelbase either side of the middle of the car, from this height up, metres. */
const DOOR_SHARE = 0.3;
const SILL = 0.3;
/** White roof: within this of the top of the car, metres. */
const ROOF = 0.1;
const BAR = { width: 0.5, height: 0.085, depth: 0.24 };

const GROUPED = /^(lamps_head|lamps_brake|screen|mirrors|overhead_cover)/;
const groupOf = (object: THREE.Object3D): string =>
  [object, object.parent].find((o) => o && GROUPED.test(o.name))?.name.match(GROUPED)?.[1] ?? '';

/** What the body is drawn as: one mesh for each, however many the source model had. */
type Part = 'paint' | 'trim' | 'tint' | 'lamps_head' | 'lamps_brake';

const isWheel = (object: THREE.Object3D): boolean => {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (/^(hub|spin)_/.test(o.name)) return true;
  return false;
};

/** A copy of a mesh's shape in the car's own frame, with plain attributes so that any two can be joined. */
function flattened(mesh: THREE.Mesh): THREE.BufferGeometry {
  const source = mesh.geometry;
  const count = source.getAttribute('position').count;
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) {
    const from = source.getAttribute(name);
    const to = new Float32Array(count * size);
    for (let i = 0; from && i < count; i++) {
      for (let part = 0; part < size; part++) to[i * size + part] = from.getComponent(i, part);
    }
    out.setAttribute(name, new THREE.BufferAttribute(to, size));
  }
  const index = source.index ? Array.from(source.index.array) : Array.from({ length: count }, (_, i) => i);
  out.setIndex(index);
  return out.applyMatrix4(mesh.matrixWorld);
}

/** Height of the bodywork over the middle of the cabin. */
function roofHeight(geometries: readonly THREE.BufferGeometry[]): number {
  let top = 0;
  for (const geometry of geometries) {
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      if (y > top && Math.abs(position.getX(i)) < 0.4 && Math.abs(position.getZ(i)) < 0.5) top = y;
    }
  }
  return top;
}

/** Paints black, with white doors and roof, pixel by pixel so the edges are clean. */
function livery(material: THREE.MeshStandardMaterial, doors: number, roof: number): void {
  material.map = null;
  material.color.set(0xffffff);
  const car = material.onBeforeCompile.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    car(shader, renderer);
    shader.uniforms.uDoors = { value: doors };
    shader.uniforms.uRoof = { value: roof - ROOF };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLivery;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLivery = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLivery;\nuniform float uDoors;\nuniform float uRoof;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        bool middle = abs(vLivery.z) < uDoors;
        bool door = middle && vLivery.y > ${SILL.toFixed(2)} && abs(vLivery.x) > 0.6;
        diffuseColor.rgb = door || (middle && vLivery.y > uRoof) ? vec3(${WHITE}) : vec3(${BLACK});`);
  };
  material.customProgramCacheKey = () => 'police-paint';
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
  const refined = (source: THREE.MeshStandardMaterial) => {
    if (!cache.has(source)) cache.set(source, refine(source, look, 0xffffff, sun));
    return cache.get(source)!;
  };
  // The police renderer swaps any material named for glass for its own, so these are not.
  const tint = new THREE.MeshStandardMaterial({ color: 0x05080b, metalness: 0.6, roughness: 0.06, envMapIntensity: 1.5 });
  tint.name = 'tint';
  const trim = new THREE.MeshStandardMaterial({ color: 0x0b0d0f, metalness: 0.35, roughness: 0.5, side: THREE.DoubleSide });
  trim.name = 'trim';
  const parts = new Map<Part, { material: THREE.Material; shapes: THREE.BufferGeometry[] }>();
  const gather = (part: Part, material: () => THREE.Material, mesh: THREE.Mesh): void => {
    if (!parts.has(part)) parts.set(part, { material: material(), shapes: [] });
    parts.get(part)!.shapes.push(flattened(mesh));
  };

  const meshes: THREE.Mesh[] = [];
  scene.traverse((object) => { if (object instanceof THREE.Mesh) meshes.push(object); });
  for (const mesh of meshes) {
    const source = mesh.material as THREE.MeshStandardMaterial;
    const group = groupOf(mesh);
    const { material, role } = refined(source);
    // The tint hides the cabin, and what it holds.
    const hidden = group === 'screen' || group === 'overhead_cover' || (!group && (role === 'hidden' || role === 'cabin'));
    if (isWheel(mesh) && !hidden) {
      mesh.material = material;
      mesh.castShadow = false;
      continue;
    }
    mesh.removeFromParent();
    if (hidden) continue;
    if (group === 'lamps_head' || group === 'lamps_brake') {
      // The renderer gives each car its own lamp material, glowing through this map.
      gather(group, () => new THREE.MeshStandardMaterial({
        color: source.map ? 0xffffff : source.color, map: source.map, metalness: 0.6, roughness: 0.18, side: THREE.DoubleSide,
      }), mesh);
    } else if (group === 'mirrors' || role === 'glass') gather('tint', () => tint, mesh);
    else if (role === 'paint') gather('paint', () => material, mesh);
    else gather('trim', () => trim, mesh);
  }

  const roof = roofHeight([...parts.values()].flatMap((part) => part.shapes));
  for (const [name, { material, shapes }] of parts) {
    const geometry = mergeGeometries(shapes);
    if (!geometry) throw new Error(`The ${spec.name} interceptor's ${name} could not be joined.`);
    if (name === 'paint') livery(material as THREE.MeshStandardMaterial, spec.wheelbase * DOOR_SHARE, roof);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = name === 'paint';
    mesh.receiveShadow = true;
    root.add(mesh);
  }
  root.add(lightBar(roof - 0.025));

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
