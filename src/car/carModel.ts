/** A drivable car's model: materials, wheels, steering wheel, lamps and body motion. */
import * as THREE from 'three';
import type { Loader } from '../core/assets';
import { clamp, damp } from '../core/math';
import { glowMaterial } from '../police/glow';
import { flash } from '../police/render';
import { surfaceHeight } from '../world/terrain';
import { toRoadCoords } from '../world/road';
import { cabinFill, refine, ruleFor, texturesOf, type Refined } from './carMaterials';
import { bodyAhead, type CarEntry, type CarLook } from './catalog/types';
import { createContactShadow } from './contactShadow';
import { createDashScreen, type DashReadout } from './dashScreen';
import { createFarShape, isFar, type FarShape } from './farShape';
import { trimShadows } from './shadowCasters';
import { shellShadows, ShadowShell } from './shadowShell';
import { mergeParts } from './mergeParts';
import { mirrorColours, mirrorTint } from './mirrorGlass';
import { WHEELS } from './modelContract';
import { speedOf, type CarState } from './physics';
import { isPolice } from './catalog';

/** How much the cabin fill lifts the sky light inside, in the cockpit view. */
const CABIN_FILL = 3.5;

export interface CarModel {
  readonly root: THREE.Group;
  /** Follows the body, for cameras fixed to the car. */
  readonly body: THREE.Group;
  /** Camera mounts and chase distances for this car. */
  readonly look: CarLook;
  /** Clears the cage padding from in front of the driver's eyes. */
  setCockpitView(on: boolean): void;
  /** World positions of the rear contact patches. */
  readonly rearContacts: readonly [THREE.Vector3, THREE.Vector3];
  update(car: CarState, originS: number, dt: number, extras: CarExtras): void;
  /** Makes the lighter version that `seenBy` shows. For cars other than the driver's, before they are shown. */
  prepareFar(): void;
  /** Draws the car lighter when it is too far from this camera for its detail to show. */
  seenBy(camera: THREE.PerspectiveCamera): void;
  /** Repaints the body (sRGB hex); the model is not loaded again. */
  setPaint(colour: number): void;
  /** Frees the GPU resources and takes the model out of the scene. */
  dispose(): void;
}

export interface CarExtras {
  /** Height of the ground under a point; the coast road's unless given. */
  readonly groundHeight?: (x: number, z: number) => number;
  readonly sunVisibility: number;
  readonly offroad: number;
  readonly readout: DashReadout;
}

interface Spring { position: number; velocity: number }

/**
 * Textures of the car last freed. The shadow pass's shared depth material can
 * keep the last car texture it drew in a uniform and upload it again after it
 * was freed; freeing them once more when the next car goes returns that memory,
 * so changing cars any number of times leaves the GPU holding no more than one.
 */
let freedLast: THREE.Texture[] = [];

/** Critically-underdamped spring so the body settles with a little life. */
function settle(spring: Spring, target: number, dt: number, stiffness = 130, damping = 15): number {
  spring.velocity += ((target - spring.position) * stiffness - spring.velocity * damping) * dt;
  spring.position += spring.velocity * dt;
  return spring.position;
}

/** The asset group a mesh belongs to: its own name or its parent's. */
const GROUPED = /^(lamps_head|lamps_brake|screen|mirrors|overhead_cover)/;
const groupOf = (object: THREE.Object3D): string =>
  [object, object.parent].find((o) => o && GROUPED.test(o.name))?.name.match(GROUPED)?.[1] ?? '';

const vector = (value: unknown, fallback: THREE.Vector3): THREE.Vector3 =>
  Array.isArray(value) && value.length === 3 ? new THREE.Vector3(...(value as [number, number, number])).normalize() : fallback;

export async function createCarModel(
  loader: Loader, { spec, look }: CarEntry, paint = look.paints[0]?.colour ?? 0xffffff,
): Promise<CarModel> {
  const scene = await loader.model(look.model);
  const need = (name: string): THREE.Object3D => {
    const found = scene.getObjectByName(name);
    if (!found) throw new Error(`The car model is missing "${name}". Rebuild it with scripts/assets/optimize-car.mjs.`);
    return found;
  };
  const sun = { value: 1 };
  const spill = isPolice(spec.id) ? new THREE.Color(0) : undefined;
  const dash = createDashScreen(look.dash, spec);
  let dashDrawn = false;
  const lamps: { head: THREE.MeshStandardMaterial[]; brake: THREE.MeshStandardMaterial[] } = { head: [], brake: [] };
  const cache = new Map<THREE.Material, Refined>();
  const owned = new Set<THREE.Material>();
  const sources = new Set<THREE.Material>();
  const paints = new Set<THREE.MeshStandardMaterial>();

  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const source = object.material as THREE.MeshStandardMaterial;
    sources.add(source);
    const group = groupOf(object);
    if (group === 'screen') {
      object.material = new THREE.MeshBasicMaterial({ map: dash.texture, toneMapped: false, fog: false, side: THREE.DoubleSide });
    } else if (group === 'mirrors') {
      object.updateWorldMatrix(true, false);
      const position = object.geometry.getAttribute('position');
      const placed = new Float32Array(position.count * 3);
      const point = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) point.fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld).toArray(placed, i * 3);
      object.geometry.setAttribute('color', new THREE.BufferAttribute(mirrorColours(placed), 3));
      const glass = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
      // Shared, so the conditions can dim every mirror with the sky.
      glass.color = mirrorTint;
      object.material = glass;
    } else if (group === 'overhead_cover') {
      object.material = new THREE.MeshBasicMaterial({ color: 0x060708, fog: false });
    } else if (group.startsWith('lamps')) {
      const head = group === 'lamps_head';
      // With no map to darken it, a bright lamp tone maps from red towards yellow.
      const glow = source.map ? 1 : 0.15;
      const lamp = new THREE.MeshStandardMaterial({
        // An untextured lamp keeps its own lens colour when unlit.
        color: source.map ? 0xffffff : source.color,
        map: source.map, normalMap: source.normalMap, metalness: 0.6, roughness: 0.18,
        emissive: new THREE.Color(head ? 0xfff0d8 : 0xff1405).multiplyScalar(glow), emissiveMap: source.map,
        emissiveIntensity: head ? 1.4 : 0.5, side: THREE.DoubleSide,
      });
      lamps[head ? 'head' : 'brake'].push(lamp);
      object.material = lamp;
    } else {
      if (!cache.has(source)) cache.set(source, refine(source, look, paint, sun, spill));
      const { material, role, castShadow } = cache.get(source)!;
      if (role === 'paint') paints.add(material as THREE.MeshStandardMaterial);
      object.material = material;
      object.visible = role !== 'hidden';
      object.castShadow = castShadow;
      object.receiveShadow = role !== 'glass';
      if (role === 'glass') object.renderOrder = 3;
    }
    owned.add(object.material as THREE.Material);
  });
  trimShadows(scene);
  shellShadows(scene);
  // Lamps glow and paint is changed later, and damage leaves the cabin whole.
  for (const material of mergeParts(scene, (mesh, material) => {
    const { role } = ruleFor(look, material.name);
    return groupOf(mesh) || role === 'paint' || /^bar_/.test(material.name) ? null : role === 'cabin' ? 'cabin' : 'body';
  })) owned.add(material);

  const root = new THREE.Group();
  const body = new THREE.Group();
  const car = need('car');
  const wheels = WHEELS.map((key) => {
    const hub = need(`hub_${key}`);
    const spin = need(`spin_${key}`);
    // Rolls about the axle measured from the tyre, so a cambered wheel does not wobble.
    const roll = new THREE.Group();
    hub.add(roll);
    roll.add(spin);
    return {
      hub, roll, key, rest: hub.position.clone(), front: key.startsWith('F'), angle: 0,
      axle: vector(spin.userData.axle, new THREE.Vector3(1, 0, 0)),
      radius: Number(hub.userData.radius) || spec.wheelRadius,
    };
  });
  const steering = scene.getObjectByName('steering');
  const steeringAxis = vector(steering?.userData.axis, new THREE.Vector3(0, 0.26, 0.966).normalize());
  const steeringRest = steering?.quaternion.clone() ?? new THREE.Quaternion();
  // A display built into the wheel turns with it.
  const screen = scene.getObjectByName('screen');
  if (look.screenOnWheel && steering && screen) steering.attach(screen);
  const overhead = need('overhead');
  const cover = scene.getObjectByName('overhead_cover');
  if (cover) cover.visible = false;
  const turn = new THREE.Quaternion();
  // Wheels stay planted on the road while the body moves on its springs.
  for (const { hub } of wheels) root.add(hub);
  body.add(car);
  // The shadow is drawn about the middle of the body.
  const ahead = bodyAhead(spec);
  const shadow = createContactShadow(
    wheels.map(({ rest }) => ({ x: rest.x, z: rest.z + ahead })),
    { halfWidth: spec.halfWidth + 0.02, halfLength: spec.halfLength + 0.1 },
  );
  shadow.position.set(0, 0.025, -ahead);
  root.add(body, shadow);

  // The patrol car's roof, grille and deck lamps share two lens materials.
  const strobes = [...cache.values()].flatMap(({ material }) => {
    if (!(material instanceof THREE.MeshStandardMaterial) || !/^bar_(red|blue)$/.test(material.name)) return [];
    const red = material.name === 'bar_red';
    const colour = red ? 0xff1606 : 0x075aff;
    material.emissive.set(colour);
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(5, 8), glowMaterial('round', colour, 0));
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(red ? -1 : 1, 0.035, 0);
    root.add(pool);
    owned.add(pool.material);
    return [{ material, pool, red }];
  });

  const halfTrack = spec.track / 2;
  const pitch: Spring = { position: 0, velocity: 0 };
  const roll: Spring = { position: 0, velocity: 0 };
  const heave: Spring = { position: 0, velocity: 0 };
  const rearContacts: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  let time = 0;
  let farShape: FarShape | null = null;
  const eye = new THREE.Vector3();
  let far = false;

  return {
    root,
    body,
    look,
    rearContacts,
    setCockpitView(on) {
      cabinFill.value = on ? CABIN_FILL : 0;
      overhead.visible = !on;
      if (cover) cover.visible = on;
    },
    update(state, originS, dt, extras) {
      time += dt;
      const sin = Math.sin(state.heading);
      const cos = Math.cos(state.heading);
      const ground = (forward: number, right: number): number => {
        const x = state.x + sin * forward + cos * right;
        const z = state.z - cos * forward + sin * right;
        if (extras.groundHeight) return extras.groundHeight(x, z);
        const { s, u } = toRoadCoords(x, z);
        return surfaceHeight(s, u);
      };
      const fl = ground(spec.toFront, -halfTrack);
      const fr = ground(spec.toFront, halfTrack);
      const rl = ground(-spec.toRear, -halfTrack);
      const rr = ground(-spec.toRear, halfTrack);
      const height = (fl + fr + rl + rr) / 4;
      const slopePitch = Math.atan2((fl + fr - rl - rr) / 2, spec.wheelbase);
      const slopeRoll = Math.atan2((fr + rr - fl - rl) / 2, spec.track);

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
        item.roll.quaternion.setFromAxisAngle(item.axle, item.angle);
        item.hub.rotation.y = item.front ? -state.steerAngle : 0;
        // Small independent travel so each tyre follows the surface under it.
        const plane = height + (item.front ? 1 : -1) * Math.tan(slopePitch) * spec.wheelbase / 2
          + (item.rest.x > 0 ? 1 : -1) * Math.tan(slopeRoll) * halfTrack;
        item.hub.position.y = item.rest.y + clamp(surface - plane, -0.07, 0.07) + rumble * 0.012;
      }
      if (steering) {
        turn.setFromAxisAngle(steeringAxis, -state.steerAngle * 5.2);
        steering.quaternion.copy(turn).multiply(steeringRest);
      }

      sun.value = damp(sun.value, extras.sunVisibility, 7, dt);
      if (strobes.length) {
        const standby = extras.readout.patrol?.watching;
        const beat = standby ? { red: 0, blue: 0 } : flash(time);
        if (spill) {
          spill.r = damp(spill.r, 0.95 * beat.red, 13, dt);
          spill.b = damp(spill.b, 1.35 * beat.blue, 13, dt);
          spill.g = 0.19 * spill.b + 0.04 * spill.r;
        }
        for (const { material, pool, red } of strobes) {
          const pulse = red ? beat.red : beat.blue;
          material.emissiveIntensity = standby ? 0 : 0.12 + 8 * pulse;
          pool.material.uniforms.uOpacity.value = 0.25 * pulse;
        }
      }
      for (const lamp of lamps.brake) lamp.emissiveIntensity = state.brake > 0.08 && state.drivetrain.gear > 0 ? 5.5 : 0.55;
      // Only upload the large dispatch texture when the driver can see it.
      if (!isPolice(spec.id) || !overhead.visible || !dashDrawn) {
        dash.draw(extras.readout);
        dashDrawn = true;
      }

      root.updateMatrixWorld();
      rearContacts[0].set(-halfTrack, 0.03, spec.toRear).applyMatrix4(root.matrixWorld);
      rearContacts[1].set(halfTrack, 0.03, spec.toRear).applyMatrix4(root.matrixWorld);
    },
    prepareFar() {
      farShape ??= createFarShape(root, (mesh) => !(mesh instanceof ShadowShell) && mesh !== shadow);
    },
    seenBy(camera) {
      far = isFar(eye.setFromMatrixPosition(camera.matrixWorld).distanceTo(root.position), camera.fov, far);
      farShape?.show(far);
    },
    setPaint(colour) {
      for (const material of paints) material.color.set(colour);
    },
    dispose() {
      root.removeFromParent();
      farShape?.dispose();
      const textures = new Set<THREE.Texture>([dash.texture]);
      for (const material of [...owned, ...sources, shadow.material as THREE.Material]) {
        for (const texture of texturesOf(material)) textures.add(texture);
        material.dispose();
      }
      for (const texture of textures) texture.dispose();
      for (const texture of freedLast) texture.dispose();
      freedLast = [...textures];
      root.traverse((object) => { if (object instanceof THREE.Mesh) object.geometry.dispose(); });
      scene.traverse((object) => { if (object instanceof THREE.Mesh) object.geometry.dispose(); });
    },
  };
}
