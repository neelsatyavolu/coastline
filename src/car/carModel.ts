/** The AMG GT3 model: materials, wheels, steering wheel, lamps and body motion. */
import * as THREE from 'three';
import type { Loader } from '../core/assets';
import { clamp, damp } from '../core/math';
import { bindAtmosphere } from '../world/atmosphere';
import { surfaceHeight } from '../world/terrain';
import { toRoadCoords } from '../world/road';
import type { CarEntry } from './catalog/types';
import { createContactShadow } from './contactShadow';
import { createDashScreen, type DashReadout } from './dashScreen';
import { speedOf, type CarState } from './physics';

export interface CarModel {
  readonly root: THREE.Group;
  /** Follows the body, for cameras fixed to the car. */
  readonly body: THREE.Group;
  /** Clears the cage padding from in front of the driver's eyes. */
  setCockpitView(on: boolean): void;
  /** World positions of the rear contact patches. */
  readonly rearContacts: readonly [THREE.Vector3, THREE.Vector3];
  update(car: CarState, originS: number, dt: number, extras: CarExtras): void;
}

export interface CarExtras {
  readonly sunVisibility: number;
  readonly offroad: number;
  readonly readout: DashReadout;
}

const WHEELS = ['FL', 'FR', 'RL', 'RR'] as const;
const STEERING_AXIS = new THREE.Vector3(0, 0.26, 0.966).normalize();

interface Spring { position: number; velocity: number }

/** Critically-underdamped spring so the body settles with a little life. */
function settle(spring: Spring, target: number, dt: number, stiffness = 130, damping = 15): number {
  spring.velocity += ((target - spring.position) * stiffness - spring.velocity * damping) * dt;
  spring.position += spring.velocity * dt;
  return spring.position;
}

const CABIN = /Interior|Cockpit_Console|Normalmap_(Seat|Cockpit|Interior|Steering|Pedals)|Net_|stitches|Steering_Wheel/;

function refine(
  source: THREE.MeshStandardMaterial, sun: { value: number },
): THREE.Material {
  const name = source.name;
  let material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial = source;
  if (name.includes('Livery')) {
    material = new THREE.MeshPhysicalMaterial({
      map: source.map, normalMap: source.normalMap, metalness: 0.32, roughness: 0.34,
      clearcoat: 1, clearcoatRoughness: 0.035, envMapIntensity: 1.25, side: source.side,
    });
    // The weave under the paint is only a hint beneath the lacquer.
    material.normalScale.copy(source.normalScale).multiplyScalar(0.16);
  } else if (/windows_Glass|Vehicle_Windows|Lights_Glass/.test(name)) {
    const stickers = name.includes('Vehicle_Windows');
    material = new THREE.MeshStandardMaterial({
      color: stickers ? 0x07080a : 0x131a1f, metalness: 0.2, roughness: 0.035,
      transparent: true, opacity: stickers ? 0.62 : name.includes('Lights') ? 0.16 : 0.2,
      depthWrite: false, envMapIntensity: 1.6,
    });
  } else if (name.includes('Engine_Components_Inst')) {
    // Seen only down the vents, where its bright parts read as stray pink shapes.
    material.map = null;
    material.color.set(0x050506);
    material.metalness = 0;
    material.roughness = 0.9;
    material.envMapIntensity = 0.1;
  } else if (name.includes('Tyre')) {
    material.metalness = 0;
    material.roughness = 0.88;
  } else if (name === 'WorldGridMaterial') {
    // The model's second monitor shipped without a material; make it a dark screen.
    material.color.set(0x05070a);
    material.metalness = 0;
    material.roughness = 0.22;
    material.envMapIntensity = 0.35;
  } else if (name.includes('Rim')) {
    material.envMapIntensity = 1.3;
  } else if (CABIN.test(name)) {
    // Trim, cloth and weave inside a closed cabin: matte, and shaded from the sky.
    material.metalness = 0.08;
    material.roughness = Math.max(0.62, material.roughness);
    material.envMapIntensity = 0.5;
  }
  material.name = name;
  const paint = name.includes('Livery');
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.uniforms.uCarSun = sun;
    // Seen from inside the cabin, the paint's far face is bare carbon, not mirrored lettering.
    if (paint && material.normalMap) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        if (!gl_FrontFacing) outgoingLight = vec3(0.006 + abs(texture2D(normalMap, vNormalMapUv).x - 0.5) * 0.13);
        #include <opaque_fragment>`);
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uCarSun;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= uCarSun;
        reflectedLight.directSpecular *= uCarSun;
        #ifdef USE_CLEARCOAT
          clearcoatSpecularDirect *= uCarSun;
        #endif`);
  };
  material.customProgramCacheKey = () => (paint ? 'car-paint' : 'car');
  return material;
}

export async function createCarModel(loader: Loader, { spec, look }: CarEntry): Promise<CarModel> {
  const scene = await loader.model(look.model);
  const need = (name: string): THREE.Object3D => {
    const found = scene.getObjectByName(name);
    if (!found) throw new Error(`The car model is missing "${name}". Rebuild it with scripts/assets/optimize-car.mjs.`);
    return found;
  };
  const sun = { value: 1 };
  const dash = createDashScreen();
  const lamps: { front: THREE.MeshStandardMaterial[]; rear: THREE.MeshStandardMaterial[] } = { front: [], rear: [] };
  const cache = new Map<THREE.Material, THREE.Material>();

  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const source = object.material as THREE.MeshStandardMaterial;
    const group = object.name || object.parent?.name || '';
    const owner = [object, object.parent].find((o) => o && /^(lightsFront|lightsRear|screen|mirrors)/.test(o.name))?.name ?? group;
    if (owner.startsWith('screen')) {
      object.material = new THREE.MeshBasicMaterial({ map: dash.texture, toneMapped: false, fog: false, side: THREE.DoubleSide });
      return;
    }
    if (owner.startsWith('mirrors')) {
      object.material = new THREE.MeshStandardMaterial({
        color: 0xaab4bb, metalness: 1, roughness: 0.04, side: THREE.DoubleSide,
      });
      return;
    }
    if (owner.startsWith('lights')) {
      const front = owner.startsWith('lightsFront');
      const lamp = new THREE.MeshStandardMaterial({
        map: source.map, normalMap: source.normalMap, metalness: 0.6, roughness: 0.18,
        emissive: new THREE.Color(front ? 0xfff0d8 : 0xff1405), emissiveMap: source.map,
        emissiveIntensity: front ? 1.4 : 0.5, side: THREE.DoubleSide,
      });
      lamps[front ? 'front' : 'rear'].push(lamp);
      object.material = lamp;
      return;
    }
    if (!cache.has(source)) cache.set(source, refine(source, sun));
    object.material = cache.get(source)!;
    const name = source.name;
    object.castShadow = /Livery|Exterior|Tyre|Rim|Grille/.test(name);
    object.receiveShadow = !/Glass|Windows/.test(name);
    if (/Glass|Windows/.test(name)) object.renderOrder = 3;
  });

  const root = new THREE.Group();
  const body = new THREE.Group();
  const car = need('car');
  const wheels = WHEELS.map((key) => {
    const wheel = need(`wheel_${key}`);
    return {
      wheel, spin: need(`spin_${key}`), key, rest: wheel.position.clone(),
      radius: Number(wheel.userData.radius) || spec.wheelRadius, front: key.startsWith('F'),
      angle: 0,
    };
  });
  const steering = need('steering');
  const overhead = need('overhead');
  const steeringRest = steering.quaternion.clone();
  const turn = new THREE.Quaternion();
  // Wheels stay planted on the road while the body moves on its springs.
  for (const { wheel } of wheels) root.add(wheel);
  body.add(car);
  // Closes a small roof opening that the removed cage padding used to cover.
  const plug = new THREE.Mesh(
    new THREE.CircleGeometry(0.038, 20).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x060708, fog: false }),
  );
  plug.position.set(-0.435, 1.172, 0.19);
  plug.visible = false;
  body.add(plug);
  const shadow = createContactShadow(wheels.map(({ rest }) => ({ x: rest.x, z: rest.z })));
  shadow.position.y = 0.025;
  root.add(body, shadow);

  const pitch: Spring = { position: 0, velocity: 0 };
  const roll: Spring = { position: 0, velocity: 0 };
  const heave: Spring = { position: 0, velocity: 0 };
  const rearContacts: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  let time = 0;

  return {
    root,
    body,
    rearContacts,
    setCockpitView(on) {
      overhead.visible = !on;
      plug.visible = on;
    },
    update(state, originS, dt, extras) {
      time += dt;
      const sin = Math.sin(state.heading);
      const cos = Math.cos(state.heading);
      const ground = (forward: number, right: number): number => {
        const x = state.x + sin * forward + cos * right;
        const z = state.z - cos * forward + sin * right;
        const { s, u } = toRoadCoords(x, z);
        return surfaceHeight(s, u);
      };
      const fl = ground(spec.toFront, -0.86);
      const fr = ground(spec.toFront, 0.86);
      const rl = ground(-spec.toRear, -0.86);
      const rr = ground(-spec.toRear, 0.86);
      const height = (fl + fr + rl + rr) / 4;
      const slopePitch = Math.atan2((fl + fr - rl - rr) / 2, spec.wheelbase);
      const slopeRoll = Math.atan2((fr + rr - fl - rl) / 2, 1.72);

      root.position.set(state.x, height, state.z + originS);
      root.rotation.set(slopePitch, -state.heading, slopeRoll, 'YXZ');

      const speed = speedOf(state);
      const rumble = extras.offroad * Math.min(1, speed / 14)
        * (Math.sin(time * 43) * 0.55 + Math.sin(time * 71.3 + 1.7) * 0.45);
      const idle = Math.sin(time * 88) * 0.0012 * Math.max(0, 1 - speed / 6);
      body.rotation.x = settle(pitch, clamp(state.accelForward * 0.0021, -0.028, 0.02), dt);
      body.rotation.z = settle(roll, clamp(state.accelRight * 0.0016, -0.032, 0.032), dt) + rumble * 0.006;
      body.position.y = settle(heave, -Math.min(0.025, speed * speed * 0.000004), dt) + rumble * 0.022 + idle;

      for (const item of wheels) {
        const surface = item.key === 'FL' ? fl : item.key === 'FR' ? fr : item.key === 'RL' ? rl : rr;
        const rolling = state.vf + (item.front ? 0 : state.wheelSpin);
        item.angle = (item.angle - (rolling / item.radius) * dt) % (Math.PI * 2);
        item.spin.rotation.x = item.angle;
        item.wheel.rotation.y = item.front ? -state.steerAngle : 0;
        // Small independent travel so each tyre follows the surface under it.
        const plane = height + (item.front ? 1 : -1) * Math.tan(slopePitch) * spec.wheelbase / 2
          + (item.rest.x > 0 ? 1 : -1) * Math.tan(slopeRoll) * 0.86;
        item.wheel.position.y = item.rest.y + clamp(surface - plane, -0.07, 0.07) + rumble * 0.012;
      }
      turn.setFromAxisAngle(STEERING_AXIS, -state.steerAngle * 5.2);
      steering.quaternion.copy(turn).multiply(steeringRest);

      sun.value = damp(sun.value, extras.sunVisibility, 7, dt);
      for (const lamp of lamps.rear) lamp.emissiveIntensity = state.brake > 0.08 && state.drivetrain.gear > 0 ? 5.5 : 0.55;
      dash.draw(extras.readout);

      root.updateMatrixWorld();
      rearContacts[0].set(-0.86, 0.03, spec.toRear).applyMatrix4(root.matrixWorld);
      rearContacts[1].set(0.86, 0.03, spec.toRear).applyMatrix4(root.matrixWorld);
    },
  };
}
