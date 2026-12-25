/**
 * Switches the stage between golden hour, dusk, night, rain and fog. Golden is
 * whatever the stage was built with: the first call records it, and choosing
 * golden again puts every value back. Effects that move each frame (lamps,
 * rain) run from the scene's `onBeforeRender`, so the game loop needs no change.
 * In tunnels (`./shelter`) lamps are lit in every condition and weather stops.
 */
import * as THREE from 'three';
import type { CarLook } from '../../car/catalog/types';
import { mirrorTint } from '../../car/mirrorGlass';
import { smoothstep } from '../../core/math';
import type { Stage } from '../../game/scene';
import { atmosphere } from '../atmosphere';
import { tunnelAt } from '../tunnels';
import { surfaceGrip } from './grip';
import {
  BEAM_CANDELA, createBeams, createLamps, lampsOf, boxIn, scanTraffic, useLamps, type LampLayout, type Lamps,
} from './headlights';
import { lens } from './lens';
import { PRESETS, gripFor, type ConditionsId, type Preset } from './presets';
import { createRain, type Rain } from './rain';
import { placeRoof, roadS, tunnelLamps, underRoof } from './shelter';
import { patchSkyDome, setSkyLook, skyPanorama, skyUniforms } from './sky';
import { patchWetRoad, wetUniforms } from './wet';

const LAMPS_OFF = { lamps: 0, scatter: 0, wet: 0 } as const;
/** Golden hour's lamps: lit only on vehicles in or at a tunnel. */
const LAMPS_IN_TUNNELS = { lamps: 0.8, scatter: 0, wet: 0, where: tunnelLamps } as const;
/** Share of the haze that does not reach deep under a roof. */
const HAZE_SHELTER = 0.75;
/** What a tunnel's lamps throw on walls, road and cars, against the exposure, once the sky is too dim to. */
const LAMPLIGHT = 1.5;

type HazeKey = 'uHazeNear' | 'uHazeSun' | 'uHazeBlue' | 'uHazeGlow';
const HAZE_KEYS: readonly HazeKey[] = ['uHazeNear', 'uHazeSun', 'uHazeBlue', 'uHazeGlow'];

interface Golden {
  readonly lightColour: THREE.Color;
  readonly lightIntensity: number;
  readonly sunColour: THREE.Color;
  readonly environmentIntensity: number;
  readonly environment: THREE.Texture | null;
  readonly skyMap: THREE.Texture;
  readonly haze: Readonly<Record<HazeKey, THREE.Color>>;
  readonly density: number;
  readonly start: number;
  readonly floor: number;
  readonly bank: number;
}

interface Player {
  readonly root: THREE.Object3D;
  readonly body: THREE.Object3D;
  readonly layout: LampLayout;
  readonly box: THREE.Box3;
  readonly beams: THREE.Group;
}

interface State {
  readonly golden: Golden;
  readonly light: THREE.DirectionalLight | null;
  readonly lamps: Lamps;
  readonly rain: Rain;
  /** Holds the lamps, the rain and the player's beams. */
  readonly effects: THREE.Group;
  /** Fills a tunnel from above; dark in the open, and out of the scene in golden light. */
  readonly lamplight: THREE.HemisphereLight;
  readonly panoramas: Map<ConditionsId, { readonly sky: THREE.DataTexture; readonly flat: THREE.DataTexture }>;
  readonly environments: Map<ConditionsId, THREE.Texture>;
  id: ConditionsId;
  player: Player | null;
  last: number;
  time: number;
  readonly previous: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  speed: number;
  braking: number;
}

const states = new WeakMap<Stage, State>();

function record(stage: Stage, light: THREE.DirectionalLight | null): Golden {
  return {
    lightColour: light?.color.clone() ?? new THREE.Color(),
    lightIntensity: light?.intensity ?? 0,
    sunColour: stage.sky.sunColour.clone(),
    environmentIntensity: stage.scene.environmentIntensity,
    environment: stage.scene.environment,
    skyMap: stage.sky.uniforms.uSkyMap.value,
    haze: Object.fromEntries(HAZE_KEYS.map((k) => [k, atmosphere[k].value.clone()])) as Record<HazeKey, THREE.Color>,
    density: atmosphere.uHazeDensity.value,
    start: atmosphere.uHazeStart.value,
    floor: atmosphere.uHazeFloor.value,
    bank: atmosphere.uFogBank.value,
  };
}

function setup(stage: Stage): State {
  let light: THREE.DirectionalLight | null = null;
  stage.scene.traverse((o) => { if (!light && o instanceof THREE.DirectionalLight) light = o; });
  const effects = new THREE.Group();
  effects.name = 'conditions';
  const lamplight = new THREE.HemisphereLight(0xfff0d8, 0x6e665a, 0);
  const state: State = {
    golden: record(stage, light), light, lamps: createLamps(), rain: createRain(), effects, lamplight,
    panoramas: new Map(), environments: new Map(), id: 'golden', player: null,
    last: 0, time: 0, previous: new THREE.Vector3(), velocity: new THREE.Vector3(), speed: 0, braking: 0,
  };
  effects.add(state.lamps.group, state.rain.group);
  stage.scene.add(effects);
  const before = stage.scene.onBeforeRender.bind(stage.scene);
  stage.scene.onBeforeRender = (renderer, scene, camera, target, ...rest) => {
    before(renderer, scene, camera, target, ...rest);
    const view = camera as THREE.PerspectiveCamera;
    const height = (target as unknown as THREE.RenderTarget | null)?.height ?? renderer.domElement.height;
    // The mirror looks again at the frame just drawn: nothing moves on for it.
    if (view.userData.rearView) state.lamps.rearView(view, height);
    else frame(stage, state, renderer, view, height);
  };
  return state;
}

function restore(stage: Stage, state: State): void {
  const g = state.golden;
  state.light?.color.copy(g.lightColour);
  if (state.light) state.light.intensity = g.lightIntensity;
  stage.sky.sunColour.copy(g.sunColour);
  stage.scene.environmentIntensity = g.environmentIntensity;
  stage.scene.environment = g.environment;
  stage.sky.uniforms.uSkyMap.value = g.skyMap;
  for (const k of HAZE_KEYS) atmosphere[k].value.copy(g.haze[k]);
  atmosphere.uHazeDensity.value = g.density;
  atmosphere.uHazeStart.value = g.start;
  atmosphere.uHazeFloor.value = g.floor;
  atmosphere.uFogBank.value = g.bank;
  lens.uExposure.value = 1;
  lens.uGlare.value = 1;
  lens.uNight.value = 0;
  lens.uCity.value = 0;
  lens.uPools.value = 0;
  mirrorTint.setRGB(1, 1, 1);
  skyUniforms.uCondSky.value = 0;
  wetUniforms.uWet.value = 0;
  wetUniforms.uRain.value = 0;
}

function panoramaFor(stage: Stage, state: State, id: ConditionsId, preset: Preset): { sky: THREE.DataTexture; flat: THREE.DataTexture } {
  let pair = state.panoramas.get(id);
  if (!pair) {
    const make = (yaw: number): THREE.DataTexture => skyPanorama(
      preset.sky, preset.haze.near, atmosphere.uSunDisc.value, stage.sky.sunDirection, yaw);
    pair = { sky: make(stage.sky.uniforms.uSkyYaw.value), flat: make(0) };
    state.panoramas.set(id, pair);
  }
  return pair;
}

function dress(stage: Stage, state: State, id: ConditionsId, preset: Preset): void {
  if (state.light) {
    state.light.color.fromArray(preset.light.colour);
    state.light.intensity = preset.light.intensity;
  }
  stage.sky.sunColour.fromArray(preset.light.colour).multiplyScalar(preset.glitter);
  stage.scene.environmentIntensity = state.golden.environmentIntensity * preset.environment;
  const haze = preset.haze;
  atmosphere.uHazeNear.value.fromArray(haze.near);
  atmosphere.uHazeSun.value.fromArray(haze.sun);
  atmosphere.uHazeBlue.value.fromArray(haze.blue);
  atmosphere.uHazeGlow.value.fromArray(haze.glow);
  atmosphere.uHazeDensity.value = haze.density;
  atmosphere.uHazeStart.value = haze.start;
  atmosphere.uHazeFloor.value = haze.floor;
  atmosphere.uFogBank.value = haze.bank;
  lens.uExposure.value = preset.exposure;
  lens.uGlare.value = preset.glare;
  lens.uNight.value = preset.night;
  lens.uCity.value = preset.city;
  // The ground is brighter to begin with than at night, so a lamp adds less to it.
  lens.uPools.value = smoothstep(0.12, 0.8, preset.city) * PRESETS.night.environment / preset.environment;
  // Door mirrors are painted, not reflective: as much dimmer as the sky, whatever the exposure.
  const sky = state.golden.haze.uHazeNear;
  const dim = (now: number, before: number): number => Math.min(1, now / Math.max(before, 1e-3) / preset.exposure);
  mirrorTint.setRGB(dim(haze.near[0], sky.r), dim(haze.near[1], sky.g), dim(haze.near[2], sky.b));

  patchSkyDome(stage.sky.mesh.material as THREE.ShaderMaterial);
  setSkyLook(preset.sky, stage.sky.sunDirection);
  stage.sky.uniforms.uSkyMap.value = panoramaFor(stage, state, id, preset).sky;
  // Reflections and ambient light are made from the panorama once a renderer is at hand.
  stage.scene.environment = state.environments.get(id) ?? stage.scene.environment;

  if (preset.wet > 0) patchWetRoad(stage.materials.road);
  wetUniforms.uWet.value = preset.wet;
  wetUniforms.uRain.value = preset.rain;
}

/** Switches the whole stage to one of the conditions. */
export function applyConditions(stage: Stage, id: ConditionsId): void {
  const state = states.get(stage) ?? setup(stage);
  states.set(stage, state);
  state.id = id;
  surfaceGrip.value = gripFor(id);
  if (id === 'golden') {
    restore(stage, state);
    state.lamps.set(LAMPS_OFF);
    state.rain.set(0, new THREE.Color());
    state.player?.beams.removeFromParent();
    state.lamplight.removeFromParent();
    useLamps(state.lamps);
    return;
  }
  const preset = PRESETS[id];
  dress(stage, state, id, preset);
  state.lamps.set({ lamps: preset.lamps, scatter: preset.scatter, wet: preset.wet, dry: underRoof });
  state.rain.set(preset.rain, new THREE.Color().fromArray(preset.haze.near).multiplyScalar(1.3));
  useLamps(state.lamps);
  state.effects.add(state.lamplight);
  state.player?.beams.removeFromParent();
  state.player = null;
  attachPlayer(stage, state);
}

/** Finds the player's car and lamps; again whenever the car is swapped. */
function attachPlayer(stage: Stage, state: State): Player | null {
  const car = stage.car as { root?: THREE.Object3D; body?: THREE.Object3D } | undefined;
  if (!car?.root || !car.body) return null;
  if (state.player?.root === car.root) return state.player;
  state.player?.beams.removeFromParent();
  const box = boxIn(car.body, car.body);
  const layout = lampsOf(car.body);
  const beams = createBeams(layout);
  const lamps = PRESETS[state.id as Exclude<ConditionsId, 'golden'>]?.lamps ?? 0;
  for (const beam of beams.children) if (beam instanceof THREE.SpotLight) beam.intensity = BEAM_CANDELA * lamps;
  beams.matrixAutoUpdate = false;
  if (lamps > 0) state.effects.add(beams);
  state.player = { root: car.root, body: car.body, layout, box, beams };
  return state.player;
}

const eye = new THREE.Vector3();
const nose = new THREE.Vector3();
const forward = new THREE.Vector3();
const here = new THREE.Vector3();
const quaternion = new THREE.Quaternion();
const beam = { position: new THREE.Vector3(), direction: new THREE.Vector3(), power: 0 };

/**
 * The beams ride with the body without being its children: the mirror hides the
 * car, and lights that come and go would make every material switch shaders.
 */
function carry(beams: THREE.Group, body: THREE.Object3D): void {
  beams.matrix.copy(body.matrixWorld);
  beams.updateMatrixWorld(true);
}

/** Whether a point in the car's own space is inside the cabin, not on the bonnet or outside. */
export function insideCabin({ min, max }: THREE.Box3, eye: THREE.Vector3): boolean {
  return eye.x > min.x && eye.x < max.x && eye.y > min.y && eye.y < max.y
    && eye.z > min.z + (max.z - min.z) * 0.38 && eye.z < max.z;
}

/** Works out how fast the player's car is going and whether it is braking, from where it was drawn. */
function follow(state: State, body: THREE.Object3D, dt: number): void {
  body.getWorldPosition(here);
  const step = here.distanceTo(state.previous);
  // The render origin jumps now and then; that is not speed.
  if (dt > 0 && step < 150 * dt) {
    const speed = step / dt;
    state.braking = THREE.MathUtils.damp(state.braking, (state.speed - speed) / dt > 3 ? 1 : 0, 10, dt);
    state.speed = speed;
    state.velocity.subVectors(here, state.previous).divideScalar(dt);
  }
  state.previous.copy(here);
}

/** Lamps of every vehicle for this view; the player's last, so the mirror can leave them out. */
function lightVehicles(stage: Stage, state: State, player: Player | null, cockpit: boolean): void {
  const traffic = stage.scene.getObjectByName('traffic');
  if (traffic) scanTraffic(traffic, state.lamps);
  state.lamps.ownNext();
  if (!player) return;
  carry(player.beams, player.body);
  // In golden light there are no spot lights, so a flat pool stands in for the beams.
  const pool = state.id === 'golden';
  state.lamps.vehicle(player.body.matrixWorld, player.layout, { pool, braking: state.braking, glows: !cockpit });
}

function frame(stage: Stage, state: State, renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, height: number): void {
  const now = performance.now() / 1000;
  // Photo mode freezes the weather along with everything else.
  const dt = state.last && !stage.scene.userData.frozen ? Math.min(0.1, now - state.last) : 0;
  state.last = now;
  state.time += dt;
  const cameraZ = camera.getWorldPosition(eye).z;
  const roofInView = placeRoof(cameraZ);

  const player = attachPlayer(stage, state);
  const cockpit = player ? insideCabin(player.box, player.body.worldToLocal(camera.getWorldPosition(eye))) : false;
  if (player) follow(state, player.body, dt);

  if (state.id === 'golden') {
    // Nothing moves in golden light but the lamps of a tunnel.
    state.lamps.set(roofInView ? LAMPS_IN_TUNNELS : LAMPS_OFF);
    if (!roofInView) return;
    lightVehicles(stage, state, player, cockpit);
    state.lamps.flush(camera, height);
    return;
  }

  if (!state.environments.has(state.id)) buildEnvironment(stage, state, renderer);
  wetUniforms.uWetTime.value = state.time;
  const preset = PRESETS[state.id];
  const deep = tunnelAt(roadS(cameraZ));
  atmosphere.uHazeDensity.value = preset.haze.density * (1 - HAZE_SHELTER * deep);
  state.lamplight.intensity = (LAMPLIGHT * deep) / preset.exposure;
  lightVehicles(stage, state, player, cockpit);
  state.lamps.flush(camera, height);

  if (player) {
    player.body.getWorldQuaternion(quaternion);
    forward.set(0, 0, -1).applyQuaternion(quaternion);
    nose.copy(player.layout.front).setY(player.layout.heads[0]?.y ?? 0.6);
    beam.position.copy(player.body.localToWorld(nose));
    beam.direction.copy(forward);
  }
  beam.power = preset.lamps;
  state.rain.update({
    camera, time: state.time, dt, velocity: state.velocity, speed: state.speed,
    contacts: (stage.car as { rearContacts?: readonly THREE.Vector3[] }).rearContacts ?? [],
    cockpit: cockpit && player && !(stage.car as { look?: CarLook }).look?.openCockpit ? player.body : null, beam,
    roofed: player ? underRoof(state.previous.z) : false,
  });
}

/**
 * An empty scene lit as the stage will be in other conditions, for making shaders before the change.
 * The stage is switched there and back at once, between frames.
 */
export function rehearse(stage: Stage, id: Exclude<ConditionsId, 'golden'>, renderer: THREE.WebGLRenderer): THREE.Scene {
  const was = states.get(stage)?.id ?? 'golden';
  const scene = new THREE.Scene();
  try {
    applyConditions(stage, id);
    const { environments, panoramas } = states.get(stage)!;
    if (!environments.has(id)) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      environments.set(id, pmrem.fromEquirectangular(panoramas.get(id)!.flat).texture);
      pmrem.dispose();
    }
    scene.environment = environments.get(id)!;
    scene.fog = stage.scene.fog;
    stage.scene.traverse((object) => {
      // Street lamps are switched on by the town, once it is dark.
      const lit = object instanceof THREE.PointLight ? PRESETS[id].city > 0 : object.visible;
      if (object instanceof THREE.Light && lit) scene.add(Object.assign(object.clone(), { visible: true }));
    });
  } finally {
    applyConditions(stage, was);
  }
  return scene;
}

/** Image-based light from the condition's sky, made after this frame so the renderer is free. */
function buildEnvironment(stage: Stage, state: State, renderer: THREE.WebGLRenderer): void {
  const id = state.id;
  const pair = state.panoramas.get(id);
  if (!pair) return;
  state.environments.set(id, stage.scene.environment as THREE.Texture);
  queueMicrotask(() => {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const target = pmrem.fromEquirectangular(pair.flat);
    pmrem.dispose();
    state.environments.set(id, target.texture);
    if (state.id === id) stage.scene.environment = target.texture;
  });
}
