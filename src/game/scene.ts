/** Loads everything that is drawn and assembles the three.js scene. */
import * as THREE from 'three';
import { createCarModel, type CarModel } from '../car/carModel';
import { firstCar } from '../garage/carSwap';
import type { CarEntry } from '../car/catalog/types';
import { createEffects, type Effects } from '../car/effects';
import { createLoader } from '../core/assets';
import { installAtmosphere } from '../world/atmosphere';
import { createWorldMaterials, type WorldMaterials } from '../world/materials';
import { createOcean, type Ocean } from '../world/ocean';
import { createProps, type Props } from '../world/props';
import { createSky, type Sky } from '../world/sky';
import { SHADOW_BOX } from '../world/sunShadow';
import { createWorld, type World } from '../world/world';
import { createEventBus, type EventBus } from './events';
import type { Feature } from './feature';
import { featuresFor } from './features';
import { isPolice } from '../car/catalog';
import { patrolRoad } from '../world/roadProfile';

export interface Stage {
  readonly scene: THREE.Scene;
  readonly sky: Sky;
  readonly ocean: Ocean;
  readonly world: World;
  readonly props: Props;
  readonly materials: WorldMaterials;
  /** The car on the road now; `setCar` replaces it. */
  readonly car: CarModel;
  /** Which car that is: its figures drive the physics. */
  readonly entry: CarEntry;
  /** Loads a car's model, ready to go on the road; nothing changes until `setCar`. */
  loadCar(entry: CarEntry, paint: number): Promise<CarModel>;
  /** Puts a loaded car on the road and frees the one it replaces. */
  setCar(entry: CarEntry, model: CarModel): void;
  readonly effects: Effects;
  readonly features: readonly Feature[];
  /** What happens in the game, emitted by the features and the simulation. */
  readonly events: EventBus;
  /** Keeps the shadow map centred on the car. */
  aimSun(focus: THREE.Vector3): void;
  setShadowSize(size: number): void;
}

/** `paint` is the sRGB colour of the first car's body. */
export async function createStage(
  renderer: THREE.WebGLRenderer, farAhead: () => number, onProgress: (fraction: number) => void,
  first: CarEntry, paint: number, room: string | null = null,
): Promise<Stage> {
  installAtmosphere();
  const loader = createLoader(Math.min(8, renderer.capabilities.getMaxAnisotropy()));
  loader.manager.onProgress = (_url, done, total) => onProgress(done / Math.max(total, 14));

  const [hdr, detail] = await Promise.all([
    loader.hdr('sky/sky.hdr'),
    loader.texture('sky/sky-detail.jpg', { repeat: false }),
  ]);
  const sky = createSky(renderer, hdr, detail);
  // Only the chosen car is loaded; the garage loads others when they are picked. If it will
  // not load, the GT3 takes its place (`entry` says which came).
  const [materials, props, started] = await Promise.all([
    createWorldMaterials(loader), createProps(renderer, loader, sky.sunDirection),
    firstCar(first, (next) => createCarModel(loader, next, next === first ? paint : next.look.paints[0]!.colour)),
  ]);
  let entry = started.entry;
  let car = started.model;
  // Pulls the asphalt a hair towards the camera so it never flickers into the verge.
  Object.assign(materials.road, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -6 });

  const scene = new THREE.Scene();
  // It never moves, and saying so saves working out every object's place again each frame.
  scene.matrixAutoUpdate = false;
  // Only present so that materials compile with haze; the colour is unused.
  scene.fog = new THREE.FogExp2(0x000000, 0.001);
  scene.environment = sky.environment;
  scene.environmentIntensity = 1.12;

  const sunLight = new THREE.DirectionalLight(sky.sunColour, 4.9);
  sunLight.castShadow = true;
  const shadow = sunLight.shadow;
  shadow.camera.left = shadow.camera.bottom = -SHADOW_BOX.reach;
  shadow.camera.right = shadow.camera.top = SHADOW_BOX.reach;
  shadow.camera.near = SHADOW_BOX.near;
  shadow.camera.far = SHADOW_BOX.far;
  shadow.bias = -0.00025;
  shadow.normalBias = 0.035;
  shadow.mapSize.set(2048, 2048);

  const ocean = createOcean(sky);
  const features: Feature[] = [];
  const events = createEventBus();
  // One at a time, so a failure names the feature that caused it.
  for (const factory of featuresFor(room, isPolice(first.spec.id))) features.push(await factory({ renderer, loader, sky, events, features, entry }));
  // Town patrol streams city blocks around both axes via its own scene feature.
  const grid = isPolice(first.spec.id) && patrolRoad;
  ocean.mesh.visible = !grid;
  const world: World = grid
    ? { group: new THREE.Group(), originS: 0, update() {}, async ready(_s, progress) { progress(1); } }
    : createWorld(materials, props, sky.sunDirection, farAhead, features);
  const effects = createEffects();
  scene.add(sunLight, sunLight.target, sky.mesh, ocean.mesh, world.group, car.root, effects.group);
  for (const feature of features) if (feature.group) scene.add(feature.group);

  const right = new THREE.Vector3().crossVectors(THREE.Object3D.DEFAULT_UP, sky.sunDirection).normalize();
  const above = new THREE.Vector3().crossVectors(sky.sunDirection, right).normalize();
  const centre = new THREE.Vector3();

  return {
    scene, sky, ocean, world, props, materials, effects, features, events,
    get car() { return car; },
    get entry() { return entry; },
    loadCar: (next, colour) => createCarModel(loader, next, colour),
    setCar(next, model) {
      car.dispose();
      car = model;
      entry = next;
      scene.add(model.root);
    },
    aimSun(focus) {
      // Snapping to whole shadow texels stops shadow edges from crawling.
      const texel = (SHADOW_BOX.reach * 2) / shadow.mapSize.x;
      const x = Math.round(focus.dot(right) / texel) * texel;
      const y = Math.round(focus.dot(above) / texel) * texel;
      centre.copy(sky.sunDirection).multiplyScalar(focus.dot(sky.sunDirection))
        .addScaledVector(right, x).addScaledVector(above, y);
      sunLight.target.position.copy(centre);
      sunLight.position.copy(centre).addScaledVector(sky.sunDirection, SHADOW_BOX.back);
    },
    setShadowSize(size) {
      if (shadow.mapSize.x === size) return;
      shadow.mapSize.set(size, size);
      shadow.map?.dispose();
      shadow.map = null;
    },
  };
}
