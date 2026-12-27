/** Draws every vehicle with a handful of instanced meshes and three levels of detail. */
import * as THREE from 'three';
import { isFar, lighter, withShadow } from '../../car/farShape';
import { ownDepth } from '../../render/instancedDepth';
import { patrolRoad } from '../../world/roadProfile';
import type { Quality } from '../../render/quality';
import { roadY, lateralX } from '../../world/road';
import { castsIntoBox, sunVisibility, type SunDirection } from '../../world/sunShadow';
import { VEHICLES, specOf } from '../specs';
import { lampsWithin } from '../../world/conditions/headlights';
import { pulledOver, type Vehicle } from '../sim/state';
import type { TrafficAssets } from './assets';
import { createBikeShadow } from './bikeShadow';
import { createVehicleMaterials } from './material';
import { place, wheelSteer } from './pose';

const CAPACITY = patrolRoad ? 160 : 40;
/** Converted from other models, with open shells drawn from both sides. */
const DOWNLOADED = new Set(['coupe', 'concept', 'jesko', '765lt', 'nevera']);
const NEAR: Record<Quality, number> = { low: 26, auto: 60, high: 90 };
const FAR = 950;
/** The brake value that marks a parked car, its lamps dark. */
const PARKED = -1;
/** Parts that light up. */
const LAMPS = ['headlamp', 'drl', 'taillamp', 'amber'];
const SHADOW_FADE = 190;
/** Vehicles this close are drawn even off screen, for the shadows they cast into view. */
const KEEP = 28;
/** Further back than this a vehicle is a speck in the mirror, and may appear there unnoticed. */
const MIRROR_NOTICE = 220;

export interface Fleet {
  readonly group: THREE.Group;
  /**
   * `mirror` is the camera of the rear-view mirror while one shows. `focus` is what the sun's
   * shadow map is centred on; vehicles that cannot throw a shadow into it are left out of it.
   */
  update(
    cars: readonly Vehicle[], camera: THREE.Camera, originS: number, time: number, dt: number, quality: Quality,
    mirror?: THREE.Camera | null, focus?: THREE.Vector3,
  ): void;
  /** True if a vehicle there would be outside the picture, or too far back in the mirror to be noticed. */
  hidden(s: number, u: number): boolean;
}

interface Batch {
  readonly mesh: THREE.InstancedMesh;
  readonly paint: THREE.InstancedBufferAttribute | null;
  readonly state: THREE.InstancedBufferAttribute | null;
  count: number;
  /** How many of them, drawn first, go into the shadow map too. */
  casting: number;
}

export function createFleet(assets: TrafficAssets, sun: SunDirection): Fleet {
  const materials = createVehicleMaterials(assets);
  const group = new THREE.Group();
  group.name = 'traffic';

  const batch = (source: THREE.BufferGeometry, material: THREE.Material, capacity: number, dressed = true): Batch => {
    const geometry = source;
    let paint: THREE.InstancedBufferAttribute | null = null;
    let state: THREE.InstancedBufferAttribute | null = null;
    if (dressed) {
      paint = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      state = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      paint.setUsage(THREE.DynamicDrawUsage);
      state.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('aPaint', paint);
      geometry.setAttribute('aState', state);
    }
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Instances are culled one by one below.
    mesh.frustumCulled = false;
    // Left visible while empty, so its shader is compiled during loading.
    mesh.count = 0;
    ownDepth(mesh);
    group.add(mesh);
    const made: Batch = { mesh, paint, state, count: 0, casting: 0 };
    mesh.onBeforeShadow = () => { mesh.count = made.casting; };
    mesh.onAfterShadow = () => { mesh.count = made.count; };
    return made;
  };

  const skin = (kind: number): THREE.Material => (DOWNLOADED.has(VEHICLES[kind]!.id) ? materials.shell : materials.body);
  /** Detailed things: their shadows are drawn from the lighter shape kept after the full one. */
  const detailedBatch = (source: THREE.BufferGeometry, material: THREE.Material, capacity: number): Batch => {
    const { geometry, full, light } = withShadow(source);
    const made = batch(geometry, material, capacity);
    const { onBeforeShadow, onAfterShadow } = made.mesh;
    made.mesh.onBeforeShadow = (...args) => { onBeforeShadow(...args); geometry.setDrawRange(full, light); };
    made.mesh.onAfterShadow = (...args) => { onAfterShadow(...args); geometry.setDrawRange(0, full); };
    return made;
  };
  const near = assets.vehicles.map((v, i) => detailedBatch(v.near, skin(i), CAPACITY));
  // Between near and far: the near shape without what is finer than a dot there.
  const lamps = new Set(LAMPS.map((name) => assets.parts.indexOf(name)));
  const middle = assets.vehicles.map((v, i) => {
    const parts = v.near.getAttribute('_surf');
    return batch(lighter(v.near, undefined, false, (corner) => parts !== undefined && lamps.has(Math.round(parts.getY(corner)))), skin(i), CAPACITY);
  });
  // Glows sit on each model's own lamps, at every level of detail.
  const [headlamp, taillamp] = [assets.parts.indexOf('headlamp'), assets.parts.indexOf('taillamp')];
  const lampLayouts = assets.vehicles.map((v) => {
    const parts = v.near.getAttribute('_surf');
    return parts && lampsWithin(v.near, (i) => Math.round(parts.getY(i)) === headlamp, (i) => Math.round(parts.getY(i)) === taillamp);
  });
  const glass = assets.vehicles.map((v) => batch(v.glass, materials.glass, CAPACITY));
  const far = assets.vehicles.map((v, i) => batch(v.far, skin(i), CAPACITY));
  for (const set of [near, middle, far]) set.forEach((b, i) => { b.mesh.geometry.userData.lamps = lampLayouts[i]; });
  const wheels = assets.wheels.map((w) => detailedBatch(w.geometry, materials.body, CAPACITY * 4));
  const middleWheels = assets.wheels.map((w) => batch(lighter(w.geometry), materials.body, CAPACITY * 4));
  const wheelbases = assets.vehicles.map((v) => {
    const axles = v.wheels.map((wheel) => wheel[2]);
    return axles.length ? Math.max(...axles) - Math.min(...axles) : 0;
  });
  const shadows = batch(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), materials.shadow, CAPACITY, false);
  const solid = [...near, ...middle, ...wheels, ...middleWheels];
  for (const b of solid) b.mesh.receiveShadow = true;
  for (const b of glass) b.mesh.renderOrder = 2;
  shadows.mesh.renderOrder = 1;
  const bikeMaterial = materials.shadow.clone();
  bikeMaterial.map = createBikeShadow();
  const bikeShadows = batch(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), bikeMaterial, CAPACITY, false);
  bikeShadows.mesh.renderOrder = 1;
  const all = [...solid, ...glass, ...far, shadows, bikeShadows];

  const frustum = new THREE.Frustum();
  const view = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const eye = new THREE.Vector3();
  const rear = new THREE.Frustum();
  const rearEye = new THREE.Vector3();
  let mirrored = false;
  const ground = new THREE.Matrix4();
  const body = new THREE.Matrix4();
  const wheelMatrix = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const probe = new THREE.Vector3();
  const close = new Set<number>();
  /** Those drawn from the middle shape. */
  const plain = new Set<number>();
  const sunlit = new Map<number, { target: number; value: number }>();
  let origin = 0;
  let frame = 0;

  const push = (b: Batch, matrix: THREE.Matrix4, car: Vehicle, light: number, brake: number): void => {
    if (b.count >= b.mesh.instanceMatrix.count) return;
    const i = b.count++;
    b.mesh.setMatrixAt(i, matrix);
    if (!b.paint || !b.state) return;
    const colour = specOf(car.kind).paints[car.paint]!;
    b.paint.setXYZ(i, colour[0], colour[1], colour[2]);
    b.state.setXYZW(i, light, brake, car.plate % assets.plateRows, car.stun > 0 || pulledOver(car) ? 1 : 0);
  };

  const sunFor = (car: Vehicle, turn: boolean, dt: number): number => {
    if (patrolRoad) return 1;
    let entry = sunlit.get(car.id);
    if (!entry || turn) {
      const target = sunVisibility(lateralX(car.s, car.u), roadY(car.s) + 0.8, -car.s, sun);
      if (entry) entry.target = target;
      else sunlit.set(car.id, entry = { target, value: target });
    }
    entry.value += (entry.target - entry.value) * Math.min(1, dt * 7);
    return entry.value;
  };

  const drawWheels = (car: Vehicle, light: number, sets: readonly Batch[]): void => {
    const model = assets.vehicles[car.kind]!;
    const style = sets[model.style];
    if (!style) return;
    const size = model.radius / assets.wheels[model.style]!.radius;
    const steer = wheelSteer(car, wheelbases[car.kind]!);
    // The roll angle, wrapped so large distances keep their precision.
    const roll = (car.wheel / model.radius) % (Math.PI * 2);
    for (let i = 0; i < model.wheels.length; i++) {
      const [x, y, z] = model.wheels[i]!;
      const flip = x < 0;
      euler.set(flip ? roll : -roll, (flip ? Math.PI : 0) - (z < 0 ? steer : 0), 0, 'YXZ');
      local.compose(position.set(x, y, z), quaternion.setFromEuler(euler), scale.setScalar(size));
      push(style, wheelMatrix.multiplyMatrices(ground, local), car, light, 0);
    }
  };

  return {
    group,
    hidden(s, u) {
      probe.set(lateralX(s, u), roadY(s) + 1, origin - s);
      sphere.set(probe, 4);
      if (mirrored && probe.distanceTo(rearEye) < MIRROR_NOTICE && rear.intersectsSphere(sphere)) return false;
      return !frustum.intersectsSphere(sphere);
    },
    update(vehicles, camera, originS, time, dt, quality, mirror = null, focus) {
      origin = originS;
      frame++;
      materials.time.value = time;
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      eye.setFromMatrixPosition(camera.matrixWorld);
      mirrored = mirror !== null;
      if (mirror) {
        mirror.updateMatrixWorld();
        rear.setFromProjectionMatrix(view.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse));
        rearEye.setFromMatrixPosition(mirror.matrixWorld);
      }
      for (const b of all) b.count = 0;
      const range = NEAR[quality];
      const shade = quality !== 'low';

      // Those that throw a shadow into the map come first, so the shadow pass can stop after them.
      const casting: Vehicle[] = [], others: Vehicle[] = [];
      for (const car of vehicles) {
        const casts = !focus || castsIntoBox(lateralX(car.s, car.u) - focus.x, roadY(car.s) + 1 - focus.y,
          originS - car.s - focus.z, assets.vehicles[car.kind]!.length * 0.75, sun);
        (casts ? casting : others).push(car);
      }
      const cars = casting.concat(others);
      for (let n = 0; n < cars.length; n++) {
        if (n === casting.length) for (const b of all) b.casting = b.count;
        const car = cars[n]!;
        const model = assets.vehicles[car.kind]!;
        probe.set(lateralX(car.s, car.u), roadY(car.s) + 1, originS - car.s);
        const distance = probe.distanceTo(eye);
        if (distance > FAR) continue;
        sphere.set(probe, model.length * 0.75);
        if (distance > KEEP && !frustum.intersectsSphere(sphere) && !(mirrored && rear.intersectsSphere(sphere))) continue;
        const detailed = distance < range * (close.has(car.id) ? 1.18 : 1);
        if (detailed) close.add(car.id);
        else close.delete(car.id);

        const leans = model.style < 0;
        place(car, originS, leans, ground, body);
        const light = sunFor(car, (frame + car.id) % 10 === 0, dt);
        // A parked car (no cruising speed) has its lamps off; the shader reads a negative brake that way.
        const brake = car.cruise === 0 ? PARKED : car.accel < -1.1 || car.stun > 0 || car.v < 0.5 ? 1 : 0;
        if (detailed) {
          const fine = !(camera instanceof THREE.PerspectiveCamera && isFar(distance, camera.fov, plain.has(car.id)));
          if (fine) plain.delete(car.id);
          else plain.add(car.id);
          push((fine ? near : middle)[car.kind]!, body, car, light, brake);
          push(glass[car.kind]!, body, car, light, brake);
          drawWheels(car, light, fine ? wheels : middleWheels);
        } else {
          push(far[car.kind]!, body, car, light, brake);
        }
        if (distance < SHADOW_FADE) {
          const spec = specOf(car.kind);
          local.makeScale(spec.width * (leans ? 1.1 : 1.34), 1, spec.length * 1.18).setPosition(0, 0.025, 0);
          push(leans ? bikeShadows : shadows, wheelMatrix.multiplyMatrices(ground, local), car, light, brake);
        }
      }

      if (!others.length) for (const b of all) b.casting = b.count;
      for (const b of solid) b.mesh.castShadow = shade && b.casting > 0;

      for (const b of all) {
        b.mesh.count = b.count;
        b.mesh.visible = b.count > 0;
        if (b.count === 0) continue;
        for (const attribute of [b.mesh.instanceMatrix, b.paint, b.state]) {
          if (!attribute) continue;
          attribute.clearUpdateRanges();
          attribute.addUpdateRange(0, b.count * attribute.itemSize);
          attribute.needsUpdate = true;
        }
      }
      if (frame % 600 === 0) {
        const alive = new Set(cars.map((c) => c.id));
        for (const id of sunlit.keys()) if (!alive.has(id)) sunlit.delete(id);
        for (const set of [close, plain]) for (const id of set) if (!alive.has(id)) set.delete(id);
      }
    },
  };
}
