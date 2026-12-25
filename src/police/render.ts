/**
 * Draws the police: their cars (two police models, and three catalog cars
 * dressed as interceptors), the red and blue light bars, a wash of the same
 * colours on the road round each car, and their lamps after dark. Models load
 * in the background as the wanted level nears them (see the feature), and are
 * drawn only once their shaders and textures are ready.
 */
import * as THREE from 'three';
import { EMIRA } from '../car/catalog/emira';
import { JESKO } from '../car/catalog/jesko';
import { LT765 } from '../car/catalog/765lt';
import type { CarEntry } from '../car/catalog/types';
import { trimShadows } from '../car/shadowCasters';
import { shellShadows } from '../car/shadowShell';
import type { Loader } from '../core/assets';
import { clamp } from '../core/math';
import { surfaceHeight } from '../world/terrain';
import { lateralX } from '../world/road';
import { drawVehicleLamps, lampsOf, type LampLayout } from '../world/conditions/headlights';
import { lens } from '../world/conditions/lens';
import { warmUp } from '../render/warm';
import { glowMaterial } from './glow';
import { UNIT_SIZE, worldHeading, type Unit, type UnitKind } from './driver';
import { dressInterceptor } from './interceptor';

const MODELS: Readonly<Record<UnitKind, string | CarEntry>> = {
  cruiser: 'models/cars/police_cruiser.glb',
  suv: 'models/cars/police_suv.glb',
  emira: EMIRA,
  '765lt': LT765,
  jesko: JESKO,
};
const WHEEL_KEYS = ['FL', 'FR', 'RL', 'RR'] as const;
const WASH_CAPACITY = 24;
const BUNCH = 45;
const RED = new THREE.Color(1, 0.04, 0.02);
const BLUE = new THREE.Color(0.05, 0.22, 1);

/** Light-bar brightness of each colour at `t` seconds: red double flash, then blue. */
export function flash(t: number): { red: number; blue: number } {
  const p = ((t % 0.8) + 0.8) % 0.8;
  const pulse = (start: number): number => (p >= start && p < start + 0.075) || (p >= start + 0.14 && p < start + 0.215) ? 1 : 0;
  return { red: pulse(0), blue: pulse(0.4) };
}

interface Template {
  readonly scene: THREE.Object3D;
  readonly layout: LampLayout;
}

interface Drawn {
  readonly root: THREE.Object3D;
  readonly red: THREE.MeshStandardMaterial[];
  readonly blue: THREE.MeshStandardMaterial[];
  readonly brake: THREE.MeshStandardMaterial[];
  readonly head: THREE.MeshStandardMaterial[];
  readonly wheels: ReadonlyArray<{ readonly spin: THREE.Object3D; readonly hub: THREE.Object3D; readonly front: boolean; readonly radius: number }>;
  readonly layout: LampLayout;
  angle: number;
}

/** What the drawing needs to know of each unit, beyond where it is. */
export interface Shown {
  readonly unit: Unit;
  /** Light bar running. */
  readonly lights: boolean;
  readonly braking: boolean;
}

export interface PoliceRender {
  readonly group: THREE.Group;
  /** Starts loading these kinds and compiling their shaders for `scene`; harmless to call again. */
  prepare(scene: THREE.Object3D | null, kinds: readonly UnitKind[]): void;
  /** Whether this kind can be drawn yet. */
  readonly has: (kind: UnitKind) => boolean;
  /** `near` is the player's distance down the road: cars within BUNCH of it show no beams. */
  update(shown: readonly Shown[], originS: number, time: number, dt: number, near?: number): void;
  dispose(): void;
}

function glassOf(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0x10161b, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.55, depthWrite: false, envMapIntensity: 1.5,
  });
}

/** Sets up shared materials once per model: glass, lamps, and shadows. */
export function prepareTemplate(scene: THREE.Object3D): Template {
  const glass = new Map<THREE.Material, THREE.Material>();
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const material = object.material as THREE.MeshStandardMaterial;
    const name = material.name;
    object.castShadow = true;
    object.receiveShadow = true;
    if (/glass|transparent/i.test(name)) {
      if (!glass.has(material)) glass.set(material, glassOf());
      object.material = glass.get(material)!;
      object.castShadow = false;
      object.renderOrder = 3;
    }
  });
  trimShadows(scene);
  const layout = lampsOf(scene);
  return { scene, layout };
}

/** A copy of one model with its own light-bar and lamp materials. */
function instance(template: Template): Drawn {
  const root = template.scene.clone(true);
  const red: THREE.MeshStandardMaterial[] = [];
  const blue: THREE.MeshStandardMaterial[] = [];
  const brake: THREE.MeshStandardMaterial[] = [];
  const head: THREE.MeshStandardMaterial[] = [];
  const own = (mesh: THREE.Mesh, colour: THREE.Color, list: THREE.MeshStandardMaterial[]): void => {
    const source = mesh.material as THREE.MeshStandardMaterial;
    const material = source.clone();
    material.emissive = colour.clone();
    material.emissiveMap = source.map;
    material.emissiveIntensity = 0;
    mesh.material = material;
    list.push(material);
  };
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const name = (object.material as THREE.Material).name;
    const path = `${object.parent?.name ?? ''}/${object.name}`;
    if (name === 'bar_red') own(object, RED, red);
    else if (name === 'bar_blue') own(object, BLUE, blue);
    else if (/lamps_brake/.test(path) || hasAncestor(object, 'lamps_brake')) own(object, new THREE.Color(1, 0.05, 0.02), brake);
    else if (/lamps_head/.test(path) || hasAncestor(object, 'lamps_head')) own(object, new THREE.Color(1, 0.95, 0.85), head);
  });
  const wheels = WHEEL_KEYS.flatMap((key) => {
    const hub = root.getObjectByName(`hub_${key}`);
    const spin = root.getObjectByName(`spin_${key}`);
    if (!hub || !spin) return [];
    return [{ hub, spin, front: key.startsWith('F'), radius: Number(hub.userData.radius) || 0.35 }];
  });
  return { root, red, blue, brake, head, wheels, layout: template.layout, angle: 0 };
}

function hasAncestor(object: THREE.Object3D, name: string): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (o.name === name) return true;
  return false;
}

/** How dark the scene is: 0 in golden light, 1 at night. */
const darkness = (): number => clamp((lens.uExposure.value - 1) / 0.9, 0, 1);

export function createPoliceRender(loader: Loader, renderer?: THREE.WebGLRenderer): PoliceRender {
  const group = new THREE.Group();
  group.name = 'police cars';
  const templates = new Map<UnitKind, Template>();
  const pool = new Map<number, Drawn>();
  const spare = new Map<UnitKind, Drawn[]>();
  const kindOf = new Map<number, UnitKind>();
  const asked = new Set<UnitKind>();

  const wash = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    glowMaterial('round', 0xffffff, 1),
    WASH_CAPACITY,
  );
  wash.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(WASH_CAPACITY * 3), 3);
  wash.frustumCulled = false;
  wash.count = 0;
  wash.renderOrder = 2;
  group.add(wash);

  const shadows = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    glowMaterial('rectangle', 0x000000, 0.8),
    WASH_CAPACITY,
  );
  shadows.frustumCulled = false;
  shadows.count = 0;
  shadows.renderOrder = 1;
  group.add(shadows);

  const matrix = new THREE.Matrix4();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const colour = new THREE.Color();
  const scale = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const position = new THREE.Vector3();

  const take = (unit: Unit): Drawn | null => {
    const known = pool.get(unit.id);
    if (known && kindOf.get(unit.id) === unit.kind) return known;
    const template = templates.get(unit.kind);
    if (!template) return null;
    const drawn = spare.get(unit.kind)?.pop() ?? instance(template);
    group.add(drawn.root);
    pool.set(unit.id, drawn);
    kindOf.set(unit.id, unit.kind);
    return drawn;
  };

  const release = (id: number): void => {
    const drawn = pool.get(id);
    const kind = kindOf.get(id);
    if (!drawn || !kind) return;
    group.remove(drawn.root);
    spare.set(kind, [...(spare.get(kind) ?? []), drawn]);
    pool.delete(id);
    kindOf.delete(id);
  };

  /** Compiles the cars' shaders and uploads their textures before the first one is seen, so the chase does not start with a stall. */
  const warm = async (scene: THREE.Object3D | null, template: Template): Promise<void> => {
    if (!renderer || !(scene instanceof THREE.Scene)) return;
    const copies = new THREE.Group();
    copies.position.set(0, -500, 0);
    copies.add(instance(template).root);
    await warmUp(renderer, copies, scene).catch((error: unknown) => console.warn('Police shaders compile on first sight instead.', error));
  };

  const load = async (kind: UnitKind): Promise<Template> => {
    const model = MODELS[kind];
    if (typeof model === 'string') return prepareTemplate(await loader.model(model));
    const dressed = dressInterceptor(await loader.model(model.look.model), model);
    return { scene: dressed, layout: lampsOf(dressed) };
  };

  const render: PoliceRender = {
    group,
    has: (kind) => templates.has(kind),
    prepare(scene, kinds) {
      for (const kind of kinds) {
        if (asked.has(kind)) continue;
        asked.add(kind);
        // Drawn only once warmed, or the first to show would stall the frame. A kind
        // that fails to load is never sent: the tier below comes instead.
        load(kind).then(async (template) => {
          shellShadows(template.scene);
          await warm(scene, template);
          templates.set(kind, template);
        }).catch((error: unknown) => console.error(`The police ${kind} could not be loaded.`, error));
      }
    },
    update(shown, originS, time, dt, near = Infinity) {
      const live = new Set(shown.map((s) => s.unit.id));
      for (const id of [...pool.keys()]) if (!live.has(id)) release(id);
      const dark = darkness();
      let washes = 0;
      let shaded = 0;
      for (const { unit, lights, braking } of shown) {
        const drawn = take(unit);
        const size = UNIT_SIZE[unit.kind];
        const heading = worldHeading(unit);
        const fs = Math.cos(unit.yaw) * size.halfLength * 0.55;
        const fu = Math.sin(unit.yaw) * size.halfLength * 0.55;
        const front = surfaceHeight(unit.s + fs, unit.u + fu);
        const rear = surfaceHeight(unit.s - fs, unit.u - fu);
        const pitch = Math.atan2(front - rear, size.halfLength * 1.1);
        const x = lateralX(unit.s, unit.u);
        const y = (front + rear) / 2;
        const z = originS - unit.s;
        const beat = flash(time + unit.id * 0.37);
        if (drawn) {
          drawn.root.position.set(x, y, z);
          drawn.root.rotation.set(pitch, -heading, 0, 'YXZ');
          const glow = lights ? 9 : 0;
          for (const m of drawn.red) m.emissiveIntensity = glow * beat.red + (lights ? 0.25 : 0);
          for (const m of drawn.blue) m.emissiveIntensity = glow * beat.blue + (lights ? 0.25 : 0);
          for (const m of drawn.brake) m.emissiveIntensity = braking ? 5 : 0.4 + dark * 0.8;
          for (const m of drawn.head) m.emissiveIntensity = 0.3 + dark * 1.6;
          drawn.angle = (drawn.angle - (unit.v * dt) / 0.35) % (Math.PI * 2);
          for (const wheel of drawn.wheels) {
            wheel.spin.rotation.x = drawn.angle;
            wheel.hub.rotation.y = wheel.front ? -unit.steer : 0;
          }
          drawn.root.updateMatrixWorld();
          if (shaded < WASH_CAPACITY) {
            quaternion.setFromEuler(euler.set(pitch, -heading, 0, 'YXZ'));
            matrix.compose(position.set(x, y + 0.03, z), quaternion, scale.set(size.halfWidth * 2 + 0.7, 1, size.halfLength * 2 + 0.9));
            shadows.setMatrixAt(shaded++, matrix);
          }
          // The night beam pools are flat quads on the road; one tailing the player floods the
          // chase view white, so close by the light bar alone lights the scene.
          if (Math.abs(unit.s - near) > BUNCH) drawVehicleLamps(drawn.root.matrixWorld, drawn.layout, braking ? 1 : 0);
        }
        if (lights && washes < WASH_CAPACITY - 1) {
          // One wash a side of the bar, each flashing with its own colour.
          for (const [side, tint, on] of [[1, RED, beat.red], [-1, BLUE, beat.blue]] as const) {
            // Night grading lifts faint light a long way: far less is needed after dark.
            const strength = on * (0.22 + (0.035 - 0.22) * dark);
            const wx = x + Math.cos(heading) * side * 2.2;
            const wz = z + Math.sin(heading) * side * 2.2;
            quaternion.setFromEuler(euler.set(0, -heading, 0, 'YXZ'));
            position.set(wx, surfaceHeight(unit.s, unit.u) + 0.04, wz);
            matrix.compose(position, quaternion, scale.set(9, 1, 12));
            wash.setMatrixAt(washes, matrix);
            wash.setColorAt(washes, colour.copy(tint).multiplyScalar(strength));
            washes++;
          }
        }
      }
      wash.count = washes;
      shadows.count = shaded;
      shadows.instanceMatrix.needsUpdate = true;
      wash.instanceMatrix.needsUpdate = true;
      if (wash.instanceColor) wash.instanceColor.needsUpdate = true;
    },
    dispose() {
      for (const id of [...pool.keys()]) release(id);
      for (const mesh of [wash, shadows]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
    },
  };
  return render;
}
