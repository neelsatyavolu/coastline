/**
 * Draws the police: the two car models, their red and blue light bars, a wash
 * of the same colours on the road round each car, and their lamps after dark.
 * The models load the first time the police are needed, not before Drive.
 */
import * as THREE from 'three';
import type { Loader } from '../core/assets';
import { clamp } from '../core/math';
import { surfaceHeight } from '../world/terrain';
import { lateralX } from '../world/road';
import { boxIn, drawVehicleLamps, layoutLamps, type LampLayout } from '../world/conditions/headlights';
import { lens } from '../world/conditions/lens';
import { UNIT_SIZE, worldHeading, type Unit, type UnitKind } from './driver';

const MODELS: Readonly<Record<UnitKind, string>> = {
  cruiser: 'models/cars/police_cruiser.glb',
  suv: 'models/cars/police_suv.glb',
};
const WHEEL_KEYS = ['FL', 'FR', 'RL', 'RR'] as const;
const WASH_CAPACITY = 24;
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
  /** Starts loading the models; harmless to call again. */
  prepare(): void;
  readonly ready: boolean;
  update(shown: readonly Shown[], originS: number, time: number, dt: number): void;
  dispose(): void;
}

function glassOf(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0x10161b, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.55, depthWrite: false, envMapIntensity: 1.5,
  });
}

/** Sets up shared materials once per model: glass, lamps, and shadows. */
function prepareTemplate(scene: THREE.Object3D): Template {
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
  const layout = layoutLamps(boxIn(scene, scene));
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

/** A soft round glow, white in the middle, for the wash on the road. */
function washTexture(): THREE.Texture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5) / (size / 2);
      const v = Math.round(255 * Math.max(0, 1 - r) ** 2);
      data.set([v, v, v, 255], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.needsUpdate = true;
  return texture;
}

/** A soft rectangle, as an alpha map (green channel), for the shadow under each car. */
function shadowTexture(): THREE.Texture {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  const edge = (t: number): number => Math.min(1, Math.max(0, (0.5 - Math.abs(t - 0.5)) / 0.22));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = edge((x + 0.5) / size) * edge((y + 0.5) / size);
      const v = Math.round(255 * a * a);
      data.set([v, v, v, 255], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.needsUpdate = true;
  return texture;
}

/** How dark the scene is: 0 in golden light, 1 at night. */
const darkness = (): number => clamp((lens.uExposure.value - 1) / 0.9, 0, 1);

export function createPoliceRender(loader: Loader): PoliceRender {
  const group = new THREE.Group();
  group.name = 'police';
  const templates = new Map<UnitKind, Template>();
  const pool = new Map<number, Drawn>();
  const spare: Record<UnitKind, Drawn[]> = { cruiser: [], suv: [] };
  const kindOf = new Map<number, UnitKind>();
  let loading: Promise<void> | null = null;

  const wash = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      map: washTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
    }),
    WASH_CAPACITY,
  );
  wash.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(WASH_CAPACITY * 3), 3);
  wash.frustumCulled = false;
  wash.count = 0;
  wash.renderOrder = 2;
  group.add(wash);

  const shadows = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      alphaMap: shadowTexture(), color: 0x000000, transparent: true, opacity: 0.8, depthWrite: false, fog: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
    }),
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
    const drawn = spare[unit.kind].pop() ?? instance(template);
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
    spare[kind].push(drawn);
    pool.delete(id);
    kindOf.delete(id);
  };

  const render: PoliceRender = {
    group,
    get ready() { return templates.size === 2; },
    prepare() {
      loading ??= Promise.all((Object.keys(MODELS) as UnitKind[]).map(async (kind) => {
        templates.set(kind, prepareTemplate(await loader.model(MODELS[kind])));
      })).then(() => undefined, (error) => {
        console.error('The police cars could not be loaded.', error);
      });
    },
    update(shown, originS, time, dt) {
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
          drawVehicleLamps(drawn.root.matrixWorld, drawn.layout, braking ? 1 : 0);
        }
        if (lights && washes < WASH_CAPACITY - 1) {
          // One wash a side of the bar, each flashing with its own colour.
          for (const [side, tint, on] of [[1, RED, beat.red], [-1, BLUE, beat.blue]] as const) {
            const strength = on * (0.18 + dark * 0.9);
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
