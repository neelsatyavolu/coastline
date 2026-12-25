/**
 * Race mode on the circuit: the player against four drivers in the same car,
 * three laps from a standing start. It owns the frame loop, the cameras, the
 * sound and the race panel; the menus come from the game's own start screen,
 * garage and pause sheet.
 */
import * as THREE from 'three';
import { startAudio, type AudioHandle } from '../audio/audio';
import type { AudioFrame, TrafficAudioVoice } from '../audio/types';
import { createCarModel, type CarModel } from '../car/carModel';
import { carById } from '../car/catalog';
import type { CarEntry, CarId } from '../car/catalog/types';
import { speedOf, type CarState, type Controls } from '../car/physics';
import { createLoader } from '../core/assets';
import { createInput, type Action } from '../core/input';
import { savePreferences, type Preferences } from '../core/settings';
import { createPacer, IDLE_FPS, PAUSED_FPS } from '../render/pace';
import { turntablePose } from '../garage/turntable';
import type { GarageChoice } from '../garage/choice';
import { saveProgress, loadProgress } from '../game/progress';
import { withChoice } from '../garage/choice';
import { LEVEL_NAMES, bestKey, loadBest, saveBest, type Level } from '../race/level';
import { createRacePanel } from '../race/panel';
import { currentLevel, onLevel } from '../race/session';
import { createHud, element, speedIn } from '../ui/hud';
import type { Menu } from '../ui/menu';
import { createSky } from '../world/sky';
import { gridSlot, stepField, type Entrant, type FieldSetup } from './field';
import { beyondLines, circuitGround, groundHeight, placed } from './ground';
import { circuit } from './layout';
import { drivingFor } from './levels';
import { racingLine, speedProfile } from './line';
import { PENALTY, WARNINGS, order, sinceGo, startRace, stepRace, lightsOn, type Race, type Runner } from './race';
import { createScenery } from './scenery';
import { createBuildings } from './buildings';
import { createTrees, type Trees } from './trees';
import { createSurfaces, sceneryHeight } from './surfaces';
import { sampleAt, trackCoords } from './track';
import { standingView } from './view';

const DRIVERS = ['Vega', 'Okafor', 'Lindqvist', 'Moreau'];
/** Paints for the other cars when the player's car has too few of its own. */
const SPARE_PAINTS = [0xb8231c, 0x1d4f91, 0xe8e4da, 0x1e7a4c, 0xe0a21a];
const PLAYER = DRIVERS.length;
const STEP = 1 / 120;
/** Half the width of the sun's shadow map, m. */
const SHADOW_HALF = 60;
const VIEWS = ['chase', 'far', 'cockpit', 'hood', 'bumper'] as const;
type View = (typeof VIEWS)[number];

export interface CircuitApp {
  readonly menu: {
    start(): void;
    pause(): void;
    resume(): void;
    choose(choice: GarageChoice): void;
    change(next: Preferences): void;
    ui(cue: 'hover' | 'click'): void;
  };
  run(): Promise<void>;
}

function paintsFor(entry: CarEntry, playerPaint: number): number[] {
  const own = entry.look.paints.map((p) => p.colour).filter((_, i) => i !== playerPaint);
  const mine = entry.look.paints[playerPaint]?.colour ?? entry.look.paints[0]!.colour;
  const spare = SPARE_PAINTS.filter((c) => c !== mine);
  return [...own, ...spare].slice(0, DRIVERS.length);
}

export function createCircuitApp(
  renderer: THREE.WebGLRenderer, menu: Menu, initial: Preferences, initialChoice: GarageChoice, startMuted: boolean,
): CircuitApp {
  const track = circuit();
  const ground = circuitGround(track);
  const heightAt = groundHeight(track);
  const line = racingLine(track);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.08, 8000);
  const loader = createLoader(Math.min(8, renderer.capabilities.getMaxAnisotropy()));
  const hud = createHud();
  const panel = createRacePanel(element('hud'));
  const scenery = createScenery(track, DRIVERS.length + 1);
  scene.add(scenery.group);

  let preferences = initial;
  let choice = initialChoice;
  let entry = carById(choice.car);
  let models: CarModel[] = [];
  let trees: Trees | null = null;
  let field: Entrant[] = [];
  let race: Race = startRace([], () => 0);
  let level: Level = currentLevel();
  let phase: 'title' | 'driving' | 'paused' = 'title';
  let view: View = 'chase';
  let audio: AudioHandle | null = null;
  let muted = startMuted;
  let loading: Promise<void> = Promise.resolve();
  let newBest = false;
  let clock = 0;
  let spare = 0;
  let lastLit = 0;
  /** Share of drag the car ahead is taking off the player's. */
  let tow = 0;
  let last = 0;
  let telemetry: { slip: number; offroad: number; scrape: number; rumble: number; load: number; impact: number } | null = null;
  const sun = new THREE.DirectionalLight(0xffffff, 4.9);

  const names = new Map<number, string>([...DRIVERS.map((n, i) => [i, n] as const), [PLAYER, 'You']]);

  /** Lines the cars up on the grid, the player at the back, and sets the lights going. */
  const lineUp = (): void => {
    const spec = entry.spec;
    field = [...DRIVERS.keys(), PLAYER].map((id): Entrant => {
      const slot = gridSlot(track, id);
      if (id === PLAYER) return { id, car: placed(track, slot.s, slot.u), skill: null, plan: null, stuck: 0 };
      const driving = drivingFor(level, id);
      return {
        id, car: placed(track, slot.s, slot.u), skill: driving.skill, stuck: 0,
        plan: { track, line, speeds: speedProfile(track, line, spec, driving.pace, preferences.assist !== 'off') },
      };
    });
    race = startRace(field.map((e) => e.id), (id) => gridSlot(track, id).s);
    newBest = false;
    clock = 0;
  };

  const loadCars = async (): Promise<void> => {
    const paints = paintsFor(entry, choice.paint);
    const mine = entry.look.paints[choice.paint]?.colour ?? entry.look.paints[0]!.colour;
    const next = await Promise.all([...DRIVERS.keys(), PLAYER].map((id) =>
      createCarModel(loader, entry, id === PLAYER ? mine : paints[id]!)));
    for (const model of models) model.dispose();
    models = next;
    models.forEach((model, i) => { if (field[i]?.id !== PLAYER) model.prepareFar(); });
    for (const model of models) scene.add(model.root);
    await renderer.compileAsync(scene, camera);
  };

  const setup = (): FieldSetup => ({
    track, ground, spec: entry.spec, line, assist: preferences.assist, transmission: preferences.transmission,
  });

  const input = createInput(renderer.domElement, { action: (a) => act(a), look: () => {}, zoom: () => {} });

  function act(action: Action): void {
    if (action === 'menu') {
      if (phase === 'driving') pause();
      else if (phase === 'paused') resume();
    } else if (action === 'camera') {
      view = VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length]!;
      hud.announce(view === 'far' ? 'Wide chase' : view[0]!.toUpperCase() + view.slice(1));
    } else if (action.startsWith('view')) {
      const pick = VIEWS[Number(action.slice(4)) - 1];
      if (pick) view = pick;
    } else if (action === 'race' && race.phase === 'finished') {
      lineUp();
    } else if (action === 'reset') {
      field = field.map((e) => {
        if (e.id !== PLAYER) return e;
        const { s } = trackCoords(track, e.car.x, e.car.z);
        return { ...e, car: placed(track, s, sampleAt(track, line.offset, s)) };
      });
    } else if (action === 'mute') {
      muted = !muted;
      audio?.setMuted(muted);
      hud.announce(muted ? 'Sound off' : 'Sound on');
    } else if (action === 'hud') {
      hud.visible = !hud.visible;
    } else if (action === 'fullscreen') {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }

  function pause(): void {
    if (phase !== 'driving') return;
    phase = 'paused';
    input.driving = false;
    audio?.setPaused(true);
    menu.setPaused(true);
  }

  function resume(): void {
    if (phase !== 'paused') return;
    phase = 'driving';
    input.driving = true;
    audio?.setPaused(false);
    menu.setPaused(false);
    last = performance.now();
  }

  const pacer = createPacer();
  const resize = (): void => {
    // Setting the size clears the canvas.
    pacer.force();
    renderer.setPixelRatio(Math.min(devicePixelRatio, preferences.quality === 'low' ? 1 : 2));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };

  const player = (): Entrant | undefined => field.find((e) => e.id === PLAYER);
  const playerModel = (): CarModel | undefined => models[PLAYER];

  /** Physics and the race, in fixed steps. */
  function simulate(dt: number): void {
    const controls: Controls = phase === 'driving' ? input.read()
      : { steer: 0, throttle: 0, brake: 0, handbrake: true, shiftUp: false, shiftDown: false };
    spare = Math.min(spare + dt, 0.1);
    while (spare >= STEP) {
      spare -= STEP;
      clock += STEP;
      const cooling = new Set(race.runners.filter((r) => r.finished !== null).map((r) => r.id));
      // The player's car cruises home too once the race is over.
      const step = stepField(setup(), field, { dt: STEP, sinceGo: phase === 'title' ? -1 : sinceGo(race), time: clock, controls, cooling });
      field = [...step.field];
      telemetry = step.telemetry;
      if (step.contact > 1.5) hud.jolt(step.contact);
      if (telemetry && telemetry.impact > 0) {
        hud.jolt(telemetry.impact);
        audio?.event({ type: 'barrierImpact', speed: telemetry.impact, side: 0 });
      }
      if (phase === 'title') continue;
      tow = step.tow;
      const before = race.phase;
      const was = race.runners.find((r) => r.id === PLAYER);
      const off = new Set(field.filter((e) => beyondLines(track, entry.spec, e.car)).map((e) => e.id));
      race = stepRace(race, STEP, new Map(field.map((e) => [e.id, trackCoords(track, e.car.x, e.car.z).s])), track.length, PLAYER, off);
      const now = race.runners.find((r) => r.id === PLAYER);
      if (was && now) callLimits(was, now);
      if (before !== 'finished' && race.phase === 'finished') finish();
    }
  }

  /** Tells the player when they leave the track and what it costs. */
  function callLimits(was: Runner, now: Runner): void {
    if (now.strikes > was.strikes) {
      const left = WARNINGS - now.strikes;
      hud.announce(left >= 0
        ? `Track limits · lap time deleted · ${left === 0 ? 'final warning' : `warning ${now.strikes} of ${WARNINGS}`}`
        : `Track limits · ${PENALTY} s penalty`);
    }
  }

  function finish(): void {
    const mine = race.runners.find((r) => r.id === PLAYER);
    if (mine?.finished == null) return;
    newBest = saveBest(bestKey(level, entry.spec.id), mine.finished);
    const place = order(race, track.length).indexOf(PLAYER);
    audio?.event({ type: 'race', cue: place === 0 ? 'win' : 'lose' });
  }

  const eye = new THREE.Vector3();
  const aim = new THREE.Vector3();
  let followYaw = 0;

  function aimCamera(dt: number): void {
    const me = player();
    const model = playerModel();
    if (!me || !model) return;
    const free = phase === 'title' ? menu.garageView() : null;
    if (free) {
      const centre = model.root.position;
      const pose = turntablePose(centre, me.car.heading, entry.spec, clock * 0.5 + 2, free.width / innerHeight, 34,
        (x, z) => sceneryHeight(track, x, z));
      camera.position.set(...pose.eye);
      camera.lookAt(...pose.aim);
      camera.fov = 34;
      camera.setViewOffset(innerWidth, innerHeight, innerWidth / 2 - (free.x + free.width / 2),
        innerHeight / 2 - (free.y + free.height / 2), innerWidth, innerHeight);
      camera.updateProjectionMatrix();
      model.setCockpitView(false);
      return;
    }
    camera.clearViewOffset();
    model.setCockpitView(view === 'cockpit');
    if (view !== 'chase' && view !== 'far') {
      const mount = entry.look.mounts[view];
      camera.position.set(...mount.eye).applyMatrix4(model.body.matrixWorld);
      camera.lookAt(aim.set(...mount.aim).applyMatrix4(model.body.matrixWorld));
      camera.fov = mount.fov;
    } else {
      const wide = view === 'far' ? 1.75 : 1;
      const { distance, height } = entry.look.chase;
      // Swing round behind the car's way of travel, a little behind its nose.
      const moving = Math.hypot(me.car.vf, me.car.vr) > 3 ? Math.atan2(me.car.vr, me.car.vf) * 0.5 : 0;
      const want = me.car.heading + moving;
      const turn = Math.atan2(Math.sin(want - followYaw), Math.cos(want - followYaw));
      followYaw += turn * Math.min(1, dt * 6);
      const { x, z } = me.car;
      const y = model.root.position.y;
      eye.set(x - Math.sin(followYaw) * distance * wide, y + height * wide, z + Math.cos(followYaw) * distance * wide);
      eye.y = Math.max(eye.y, heightAt(eye.x, eye.z) + 0.6);
      camera.position.copy(eye);
      camera.lookAt(aim.set(x + Math.sin(followYaw) * 2.6, y + 0.92, z - Math.cos(followYaw) * 2.6));
      camera.fov = 62;
    }
    camera.updateProjectionMatrix();
  }

  function drawCars(dt: number): void {
    field.forEach((e, i) => {
      const model = models[i];
      if (!model) return;
      const speed = speedOf(e.car);
      const mine = e.id === PLAYER;
      model.update(e.car, 0, dt, {
        groundHeight: heightAt, sunVisibility: 1, offroad: mine ? telemetry?.offroad ?? 0 : 0,
        readout: {
          speed: speedIn(preferences.units, speed), unit: preferences.units,
          gear: gearName(e.car), revs: e.car.drivetrain.rpm / entry.spec.redlineRpm,
        },
      });
    });
  }

  const gearName = (car: CarState): string =>
    car.drivetrain.gear < 0 ? 'R' : car.drivetrain.gear === 0 ? 'N' : String(car.drivetrain.gear);

  function sound(dt: number): void {
    const me = player();
    if (!audio || !me || !telemetry) return;
    const speed = speedOf(me.car);
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    const vel = (car: CarState): [number, number, number] =>
      [Math.sin(car.heading) * car.vf + Math.cos(car.heading) * car.vr, 0, -Math.cos(car.heading) * car.vf + Math.sin(car.heading) * car.vr];
    const frame: AudioFrame = {
      dt: Math.max(1 / 240, dt),
      engine: {
        rpm: me.car.drivetrain.rpm, load: telemetry.load, brake: me.car.brake, speed,
        gear: me.car.drivetrain.gear, redline: entry.spec.redlineRpm, limiter: me.car.drivetrain.limiter > 0,
      },
      chassis: {
        speed, slip: telemetry.slip, offroad: telemetry.offroad, scrape: telemetry.scrape,
        rumble: telemetry.rumble < 0 ? -1 : telemetry.rumble > 0 ? 1 : 0,
        tyreDamaged: false, radiatorDamage: 0, bridgeJoint: false, wet: 0,
      },
      env: { walls: 0.15, bridge: false, tunnel: 0, town: 0, conditions: 'golden', seaPan: 0 },
      camera: {
        view,
        pos: [camera.position.x, camera.position.y, camera.position.z],
        fwd: [fwd.x, fwd.y, fwd.z], right: [right.x, right.y, right.z],
        carPos: [me.car.x, playerModel()?.root.position.y ?? 0, me.car.z], carVel: vel(me.car), cut: false,
      },
    };
    audio.update(frame);
    const voices: TrafficAudioVoice[] = field.filter((e) => e.id !== PLAYER).map((e, i) => ({
      id: 9000 + i, kind: 'supercar', pos: [e.car.x, (models[e.id]?.root.position.y ?? 0) + 0.5, e.car.z],
      vel: vel(e.car), speed: speedOf(e.car), accel: e.car.accelForward, horn: false, airBrake: false,
    }));
    audio.traffic(voices);
    const lit = lightsOn(race);
    if (lit > lastLit) audio.event({ type: 'race', cue: 'beep' });
    if (lastLit > 0 && lit === 0 && race.phase === 'racing') audio.event({ type: 'race', cue: 'go' });
    lastLit = lit;
  }

  function tick(now: number): void {
    const running = phase !== 'paused';
    const limit = !running ? PAUSED_FPS : phase === 'title' || preferences.frameRate === '60' ? IDLE_FPS : Infinity;
    const elapsed = pacer.due(Math.max(0, (now - last) / 1000), limit);
    last = now;
    if (elapsed === null) return;
    const dt = Math.min(0.05, elapsed);
    if (running) simulate(dt);
    scenery.lights.set(lightsOn(race));
    drawCars(running ? dt : 0);
    aimCamera(dt);
    camera.updateMatrixWorld();
    models.forEach((m, i) => { if (field[i]?.id !== PLAYER) m.seenBy(camera); });
    const me = player();
    const model = playerModel();
    if (me && model) {
      sun.position.copy(model.root.position).addScaledVector(sunDirection, 80);
      sun.target.position.copy(model.root.position);
      sun.target.updateMatrixWorld();
      trees?.update(camera, model.root.position.x, model.root.position.z);
    }
    if (running) sound(dt);
    if (me) {
      hud.update({
        speed: speedOf(me.car), distance: 0, gear: gearName(me.car), revs: me.car.drivetrain.rpm / entry.spec.redlineRpm,
        units: preferences.units, flag: tow > 0.12 && race.phase === 'racing' ? 'Slipstream' : '',
      });
    }
    const best = loadBest()[bestKey(level, entry.spec.id)] ?? null;
    panel.show(phase === 'title' ? null : standingView({ race, length: track.length, player: PLAYER, names, level, best, newBest }));
    renderer.render(scene, camera);
  }

  const sunDirection = new THREE.Vector3(0.4, 0.8, 0.3).normalize();

  async function build(): Promise<void> {
    const [hdr, detail] = await Promise.all([loader.hdr('sky/sky.hdr'), loader.texture('sky/sky-detail.jpg', { repeat: false })]);
    menu.progress(0.3, 'Laying the track');
    const sky = createSky(renderer, hdr, detail);
    scene.environment = sky.environment;
    scene.environmentIntensity = 1.12;
    scene.fog = new THREE.FogExp2(0xbcc8cc, 0.00035);
    scene.add(sky.mesh);
    sunDirection.copy(sky.sunDirection);
    sun.color.copy(sky.sunColour);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -SHADOW_HALF, right: SHADOW_HALF, top: SHADOW_HALF, bottom: -SHADOW_HALF, near: 1, far: 220 });
    sun.shadow.bias = -0.0004;
    sun.shadow.camera.updateProjectionMatrix();
    scene.add(sun, sun.target);
    scene.add(await createSurfaces(track, line, loader));
    const buildings = createBuildings(track);
    scene.add(buildings.group);
    menu.progress(0.45, 'Planting the trees');
    // The sun is low, so its shadow map reaches further over the ground than it is wide.
    trees = await createTrees(track, loader, sky.sunDirection, buildings.clearings, Math.hypot(SHADOW_HALF, SHADOW_HALF / sky.sunDirection.y));
    scene.add(trees.group);
    menu.progress(0.6, 'Rolling the cars out');
    lineUp();
    await loadCars();
  }

  /** Changes the car: every driver gets the same one. */
  function choose(next: GarageChoice): void {
    const carChanged = next.car !== choice.car;
    choice = next;
    if (!carChanged) {
      const mine = entry.look.paints[next.paint]?.colour ?? entry.look.paints[0]!.colour;
      playerModel()?.setPaint(mine);
      saveProgress(withChoice(loadProgress(), next));
      return;
    }
    entry = carById(next.car);
    menu.setCarBusy(true);
    loading = loading.then(async () => {
      await loadCars();
      lineUp();
      audio?.setCar(entry.spec.id as CarId);
      saveProgress(withChoice(loadProgress(), next));
    }).catch((error) => console.error('The car could not be changed.', error))
      .finally(() => menu.setCarBusy(false));
  }

  onLevel((next) => {
    level = next;
    if (phase === 'title') lineUp();
  });

  return {
    menu: {
      start() {
        if (phase !== 'title') return;
        void loading.then(() => {
          phase = 'driving';
          lineUp();
          input.driving = true;
          hud.visible = true;
          menu.hideStart();
          hud.announce(`${LEVEL_NAMES[level]} · from the back of the grid`);
          let startedCar = entry.spec.id as CarId;
          startAudio(preferences.volume, { initialCar: () => (startedCar = entry.spec.id as CarId), muted })
            .then((started) => {
              audio = started;
              if (entry.spec.id !== startedCar) started.setCar(entry.spec.id as CarId);
              started.setMuted(muted);
              if (phase === 'paused') started.setPaused(true);
            }, (error) => console.error('Sound could not start.', error));
        });
      },
      pause,
      resume,
      choose,
      change(next) {
        const reline = next.assist !== preferences.assist && phase === 'title';
        preferences = next;
        savePreferences(next);
        audio?.setVolume(next.volume);
        resize();
        if (reline) lineUp();
      },
      ui(cue) {
        audio?.event({ type: 'ui', cue });
      },
    },
    async run() {
      await build();
      resize();
      addEventListener('resize', resize);
      document.addEventListener('visibilitychange', () => {
        if (document.hidden && phase === 'driving') pause();
      });
      hud.visible = false;
      // Handy for checking the scenery from the console while developing: `circuit.place(s, u, speed)`.
      if (import.meta.env.DEV) {
        Object.assign(window, {
          circuit: {
            place(s: number, u = 0, speed = 0) {
              field = field.map((e) => (e.id === PLAYER ? { ...e, car: { ...placed(track, s, u), vf: speed } } : e));
            },
            view(next: View) { view = next; },
          },
        });
      }
      last = performance.now();
      renderer.setAnimationLoop(tick);
      menu.ready();
    },
  };
}
