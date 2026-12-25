/** Cruisers left standing for good, with their lamps off: baked together and drawn as instances, for a few draw calls in all. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Loader } from '../core/assets';
import { ownDepth } from '../render/instancedDepth';
import { warmUp } from '../render/warm';
import { surfaceHeight } from '../world/terrain';
import { toRoadCoords } from '../world/road';
import { UNIT_SIZE } from './driver';
import { glowMaterial } from './glow';
import { prepareTemplate } from './render';

const MODEL = 'models/cars/police_cruiser.glb';
/** Parked cars, these among them, are drawn within this distance of the driver, m. */
export const PARKED_REACH = 320;

export interface Place { readonly x: number; readonly z: number; readonly heading: number }

export interface Standing {
  readonly group: THREE.Group;
  /** Shows them when the driver is near enough. The first call loads them. */
  update(x: number, z: number, originS: number): void;
}

/** One shape for each material in a model, as it stands. Only what the car's own shaders read is kept. */
export function bake(model: THREE.Object3D): { geometry: THREE.BufferGeometry; material: THREE.Material }[] {
  model.updateMatrixWorld(true);
  const inverse = model.matrixWorld.clone().invert();
  const shapes = new Map<THREE.Material, THREE.BufferGeometry[]>();
  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
    const source = object.geometry as THREE.BufferGeometry;
    const geometry = new THREE.BufferGeometry();
    // Compressed models store whole numbers, which moving the parts would round off.
    for (const name of ['position', 'normal', 'uv']) {
      const from = source.getAttribute(name);
      const size = name === 'uv' ? 2 : 3;
      const to = new THREE.Float32BufferAttribute(new Float32Array(source.getAttribute('position').count * size), size);
      if (from) for (let i = 0; i < from.count; i++) for (let k = 0; k < size; k++) to.setComponent(i, k, from.getComponent(i, k));
      geometry.setAttribute(name, to);
    }
    geometry.setIndex(source.index ? Array.from(source.index.array) : Array.from({ length: source.getAttribute('position').count }, (_, i) => i));
    geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, object.matrixWorld));
    const list = shapes.get(object.material as THREE.Material) ?? [];
    list.push(geometry);
    shapes.set(object.material as THREE.Material, list);
  });
  return [...shapes].map(([material, list]) => ({ material, geometry: mergeGeometries(list) }));
}

/** Until the cruisers at the station are drawn here, the traffic draws plain ones in their places. */
export const standing = { drawn: false };

export function createStanding(loader: Loader, renderer: THREE.WebGLRenderer | undefined, places: readonly Place[]): Standing {
  const group = new THREE.Group();
  group.name = 'standing cruisers';
  let asked = false;
  const poses = places.map(({ x, z, heading }) => {
    const { s, u } = toRoadCoords(x, z);
    return new THREE.Matrix4().makeRotationY(-heading).setPosition(x, surfaceHeight(s, u), z);
  });
  const middle = places.reduce((sum, p) => ({ x: sum.x + p.x / places.length, z: sum.z + p.z / places.length }), { x: 0, z: 0 });

  const instances = (geometry: THREE.BufferGeometry, material: THREE.Material): THREE.InstancedMesh => {
    const mesh = new THREE.InstancedMesh(geometry, material, poses.length);
    poses.forEach((pose, i) => mesh.setMatrixAt(i, pose));
    return mesh;
  };

  const load = async (scene: THREE.Object3D | null): Promise<void> => {
    const cars = new THREE.Group();
    for (const { geometry, material } of bake(prepareTemplate(await loader.model(MODEL)).scene)) {
      const mesh = instances(geometry, material);
      mesh.castShadow = !material.transparent;
      ownDepth(mesh);
      if (material.transparent) mesh.renderOrder = 3;
      mesh.receiveShadow = true;
      cars.add(mesh);
    }
    const size = UNIT_SIZE.cruiser;
    const shadow = instances(new THREE.PlaneGeometry(size.halfWidth * 2 + 0.7, size.halfLength * 2 + 0.9).rotateX(-Math.PI / 2).translate(0, 0.02, 0),
      glowMaterial('rectangle', 0x000000, 0.8));
    shadow.renderOrder = 1;
    cars.add(shadow);
    if (renderer && scene instanceof THREE.Scene) {
      await warmUp(renderer, cars, scene).catch((error: unknown) => console.warn('The standing cruisers compile on first sight instead.', error));
    }
    group.add(cars);
    standing.drawn = true;
  };

  return {
    group,
    update(x, z, originS) {
      const near = places.length > 0 && Math.hypot(middle.x - x, middle.z - z) < PARKED_REACH;
      group.visible = near;
      group.position.z = originS;
      if (asked || !places.length) return;
      asked = true;
      load(group.parent).catch((error: unknown) => console.error('The cruisers at the station could not be loaded.', error));
    },
  };
}
