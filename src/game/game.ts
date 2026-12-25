/** The frame loop: input, physics, world, cameras, sound, dials and drawing. */
import * as THREE from 'three';
import { startAudio, type AudioHandle } from '../audio/audio';
import type { AudioFrame, CarId } from '../audio/types';
import { createMirror } from '../camera/mirror';
import { createCameraRig, VIEWS } from '../camera/rig';
import { carById, isPolice } from '../car/catalog';
import type { CarEntry } from '../car/catalog/types';
import { createDamageKeeper } from '../car/damage/state';
import { createWear } from '../car/damage/visuals';
import { speedOf } from '../car/physics';
import { createInput, type Action } from '../core/input';
import { driveStyle, nextDriveStyle } from '../car/driveStyle';
import { savePreferences, staysMuted, type Preferences } from '../core/settings';
import { createCarSwap } from '../garage/carSwap';
import { rememberPatrolCar, withChoice, type GarageChoice } from '../garage/choice';
import { createTurntable } from '../garage/turntable';
import { TOWN_GROUND } from '../patrol/town/ground';
import type { PatrolMode } from '../patrol/feature';
import { PATROL_START } from '../patrol/pursuit';
import { patrolRoad } from '../world/roadProfile';
import { createPhotoSession } from '../photo/session';
import { createRadio } from '../radio/radio';
import { createRadioPanel } from '../radio/panel';
import { createPost } from '../render/post';
import { createPacer, IDLE_FPS, PAUSED_FPS } from '../render/pace';
import { PROFILES, basePixelRatio, createGovernor } from '../render/quality';
import { createBendCallout } from '../ui/bendCallout';
import { createHud, element, speedIn } from '../ui/hud';
import type { Menu } from '../ui/menu';
import { createMinimap } from '../ui/minimap';
import { createTouch } from '../ui/touch';
import { applyConditions, rehearse } from '../world/conditions/apply';
import { createTurn } from '../world/conditions/turn';
import { narrow } from '../world/lanes';
import { roadHeading, toRoadCoords } from '../world/road';
import { cutHeight, onBridge, terrainHeight } from '../world/terrain';
import { townWeight } from '../world/towns';
import { tunnelAt } from '../world/tunnels';
import { sunVisibility } from '../world/sunShadow';
import { loadProgress, saveProgress } from './progress';
import { createSimulation } from './simulation';
import { createWheelWatch } from './takeOver';
import type { Stage } from './scene';

/** The render origin jumps in whole texture tiles so nothing visibly moves. */
const ORIGIN_STEP = 1920;

type Phase = 'title' | 'driving' | 'paused' | 'photo';

export interface Game {
  readonly menu: {
    start(watch: boolean, beat?: PatrolMode): void; resume(): void; pause(): void; change(next: Preferences): void;
    /** The garage picked a car or paint. */
    choose(next: GarageChoice): void;
    ui(cue: 'hover' | 'click'): void;
  };
  run(): Promise<void>;
}

export function createGame(
  renderer: THREE.WebGLRenderer, stage: Stage, menu: Menu, initial: Preferences, initialChoice: GarageChoice,
  setFarAhead: (value: number) => void, startMuted = false, allowMutedFetch = false,
): Game {
  const hud = createHud();
  const bendCallout = createBendCallout(element('hud'));
  const minimap = createMinimap(element('hud'));
  const post = createPost(renderer);
  const mirror = createMirror(renderer, stage, element('hud'));
  const rig = createCameraRig(innerWidth / innerHeight);
  rig.setCar(stage.entry);
  const patrol = isPolice(stage.entry.spec.id);
  // Patrol in the town, not on the coast highway: its own ground, no floating origin, a grid map.
  const town = patrol && patrolRoad;
  const patrolFeature = stage.features.find((feature) => feature.patrolReport);
  const patrolControl = patrolFeature?.patrol;
  const sky = createTurn((id) => applyConditions(stage, id), initial.conditions);
  let beat: PatrolMode = 'chase';
  const patrolSpawn = () => {
    // Back from a shift's night without driving off through the change.
    if (sky.id !== preferences.conditions) sky.now(preferences.conditions);
    return patrolControl!.begin(beat, stage.entry.spec);
  };
  const startS = patrol ? PATROL_START : 60;
  const simulation = createSimulation(startS, stage.features, stage.events);
  let spec = stage.entry.spec;
  let chosen = initialChoice;
  const turntable = createTurntable();
  const stats = new URLSearchParams(location.search).has('stats') ? element('stats') : null;
  let preferences = initial;
  let governor = createGovernor(PROFILES[preferences.quality]);
  let audio: AudioHandle | null = null;
  let phase: Phase = 'title';
  let resumePhase: Phase = 'driving';
  let auto = true;
  const wheel = createWheelWatch();
  const damage = createDamageKeeper();
  /** Rules of a shared drive, where damage counts. */
  const shared = stage.features.find((feature) => feature.sharedDamage)?.sharedDamage;
  damage.setEnabled(shared !== undefined || preferences.damage === 'on');
  const marks = () => stage.features.reduce((now, feature) => feature.shows?.(now) ?? now, damage.damage);
  let wear = createWear(stage.car, stage.entry);
  stage.scene.add(wear.group);
  let muted = startMuted;
  let originS = 0;
  /** Distance already on the clock when the drive began. */
  let setOff = 0;
  let shade = 1;
  let frame = 0;
  let last = 0;
  let time = 0;
  let prevFlat = 0;
  const velocity = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const headroom = (x: number, z: number): number => {
    let high = 0;
    for (const feature of stage.features) high = Math.max(high, feature.headroom?.(x, z) ?? 0);
    return high;
  };
  const openView = (x0: number, z0: number, x1: number, z1: number): number =>
    stage.features.reduce((open, feature) => Math.min(open, feature.openView?.(x0, z0, x1, z1) ?? 1), 1);
  const vehicles = () => stage.features.flatMap((feature) => feature.vehicles?.() ?? []);
  const closedAt = () => stage.features.map((feature) => feature.closes?.() ?? null).find((s) => s !== null) ?? null;
  /** Height of the ground or sea under a point as drawn, for the photo camera. */
  const groundUnder = (x: number, z: number): number => {
    const { s, u } = toRoadCoords(x, z - originS);
    return Math.max(terrainHeight(s, narrow(s, u)), 0.6);
  };
  const photo = createPhotoSession(
    () => (photo.active ? leavePhoto() : enterPhoto()),
    () => audio?.event({ type: 'ui', cue: 'photoShutter' }),
  );
  /** Where leaving photo mode goes back to. */
  let photoFrom: 'driving' | 'paused' = 'driving';
  const radio = createRadio();
  radio.onChange((st) => audio?.setRadioActive(st.status === 'playing' || st.status === 'loading'));
  createRadioPanel(radio);
  /** Volume and mute, for the game's sound and the radio alike. */
  const applyVolume = (): void => {
    const level = muted ? 0 : preferences.volume;
    audio?.setVolume(preferences.volume);
    audio?.setMuted(muted);
    // Muted or out of sight, the radio does not stream.
    radio.setAudible(level > 0 && !document.hidden);
  };
  applyVolume();
  if (import.meta.env.DEV) Object.assign((window as { coastline?: object }).coastline ?? {}, { simulation, rig, mirror, damage, radio });

  const pacer = createPacer();

  const resize = (): void => {
    // Setting the size clears the canvas.
    pacer.force();
    const ratio = basePixelRatio(innerWidth, innerHeight, devicePixelRatio);
    // A photo is taken at the screen's full resolution, whatever the governor has chosen.
    const sharp = preferences.quality === 'high' || photo.active;
    renderer.setPixelRatio(sharp ? Math.min(devicePixelRatio, 2) : ratio);
    renderer.setSize(innerWidth, innerHeight, false);
    rig.camera.aspect = innerWidth / innerHeight;
    rig.camera.updateProjectionMatrix();
    const profile = PROFILES[preferences.quality];
    post.resize(renderer.domElement.width, renderer.domElement.height, {
      samples: profile.samples, scale: photo.active ? 1 : governor.scale, glare: preferences.quality !== 'low',
    });
  };

  const applyQuality = (): void => {
    const profile = PROFILES[preferences.quality];
    governor = createGovernor(profile);
    setFarAhead(profile.farAhead);
    stage.setShadowSize(profile.shadowSize);
    resize();
  };

  const touch = createTouch(element('touch'), (a) => { if (phase === 'driving') act(a); });
  const input = createInput(renderer.domElement, {
    thumbs: () => touch.read(),
    action: (a) => act(a),
    pick(x, y) {
      if (beat !== 'roadside' || phase !== 'driving') return;
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(2 * x / innerWidth - 1, 1 - 2 * y / innerHeight), rig.camera);
      return patrolFeature?.pickTarget?.(ray.ray);
    },
    look: (yaw, pitch) => (photo.active ? photo.look(yaw, pitch) : rig.look(yaw, pitch)),
    zoom: (steps) => (photo.active ? photo.zoom(steps) : rig.zoom(steps)),
  });

  const colourOf = (entry: CarEntry, paint: number): number =>
    (entry.look.paints[paint] ?? entry.look.paints[0])?.colour ?? 0xffffff;

  // Changing cars: the new model is loaded and its shaders compiled before the old one goes.
  // The damage shaders patch the model's materials, so its wear is made before they compile.
  /** A cruiser is remembered apart, so leaving patrol brings back the garage car. */
  const remember = (choice: GarageChoice): void => {
    if (isPolice(choice.car)) rememberPatrolCar(choice.car);
    else saveProgress(withChoice(loadProgress(), choice));
  };
  /** The garage's latest choice; `chosen` is what is on the road (and saved). */
  let wanted = chosen;
  const swap = createCarSwap(spec.id, async (entry) => {
    const model = await stage.loadCar(entry, colourOf(entry, wanted.car === entry.spec.id ? wanted.paint : 0));
    const carWear = createWear(model, entry);
    await renderer.compileAsync(model.root, rig.camera, stage.scene);
    return { model, wear: carWear, dispose: () => { carWear.dispose(); model.dispose(); } };
  }, (entry, { model, wear: carWear }) => {
    stage.setCar(entry, model);
    wear.dispose();
    wear = carWear;
    stage.scene.add(wear.group);
    // A different car comes without dents, unless a chase is on (no repairs then either).
    if (!patrolControl?.onShift) damage.repair();
    if (wanted.car === entry.spec.id) model.setPaint(colourOf(entry, wanted.paint));
    // Saved only now it is on the road, so a car that will not load is never remembered.
    chosen = wanted.car === entry.spec.id ? wanted : { car: entry.spec.id, paint: 0 };
    remember(chosen);
    spec = entry.spec;
    rig.setCar(entry);
    // The new car starts at rest in its lane where the old one was.
    const back = patrolControl && phase !== 'title' ? patrolControl.recover(spec, simulation.view) : undefined;
    simulation.reset(back, !!back);
    rig.snap();
    for (const feature of stage.features) feature.carChanged?.(entry);
    audio?.setCar(entry.spec.id as CarId);
    audio?.event({ type: 'ui', cue: 'carStart' });
  }, (busy) => menu.setCarBusy(busy));

  const choose = (next: GarageChoice): void => {
    wanted = next;
    const entry = carById(next.car);
    if (next.car === swap.current) {
      const paintChanged = next.paint !== chosen.paint;
      chosen = next;
      remember(next);
      stage.car.setPaint(colourOf(entry, next.paint));
      if (paintChanged) audio?.event({ type: 'ui', cue: 'paint' });
    }
    // Also cancels a load on the way when the player flicks back to the car on the road.
    swap.request(entry).catch((error) => {
      // Only the car asked for last reports a failure: the garage goes back to the car on the road.
      console.error(`The ${entry.spec.name} could not be loaded.`, error);
      hud.announce(`The ${entry.spec.name} could not be loaded`);
      wanted = chosen;
      menu.showChoice(chosen);
    });
  };

  const setView = (index: number): void => {
    const view = VIEWS[index % VIEWS.length]!;
    rig.view = view.id;
    hud.announce(view.name);
  };

  const pause = (): void => {
    if (phase !== 'driving') return;
    resumePhase = phase;
    phase = 'paused';
    input.driving = false;
    touch.release();
    audio?.setPaused(true);
    menu.setPaused(true);
  };

  const resume = (): void => {
    if (phase !== 'paused' || swap.busy) return;
    phase = resumePhase;
    input.driving = true;
    audio?.setPaused(false);
    menu.setPaused(false);
  };

  /** Freezes the world where it is and hands the camera to the player. */
  function enterPhoto(): void {
    const from = phase;
    if (swap.busy || (from !== 'driving' && from !== 'paused')) return;
    // The garage's camera is circling the car; photo mode opens from the road or the pause sheet.
    if (from === 'paused' && menu.garageView()) return;
    if (from === 'paused') menu.setPaused(false);
    // Photo mode renders coastal ambience, dimmed radio and shutter click (`camera.view === 'photo'`).
    audio?.setPaused(false);
    photoFrom = from;
    phase = 'photo';
    input.driving = false;
    stage.scene.userData.frozen = true;
    sky.settle();
    photo.enter(rig.camera, rig.view === 'cockpit');
    resize();
  }

  function leavePhoto(): void {
    if (phase !== 'photo') return;
    photo.leave(rig.camera);
    stage.scene.userData.frozen = false;
    phase = photoFrom;
    if (phase === 'driving') {
      input.driving = true;
      audio?.setPaused(false);
    } else {
      audio?.setPaused(true);
      menu.setPaused(true);
    }
    resize();
  }

  function act(action: Action): void {
    if (patrol && (action === 'autopilot' || action === 'driveStyle' || action === 'pit')) return;
    if (action === 'photo') {
      if (photo.active) leavePhoto();
      else enterPhoto();
    } else if (action === 'menu') {
      if (phase === 'photo') leavePhoto();
      else if (phase === 'paused') resume();
      else pause();
    } else if (action === 'camera') {
      setView(VIEWS.findIndex((v) => v.id === rig.view) + 1);
    } else if (action.startsWith('view')) {
      setView(Number(action.slice(4)) - 1);
    } else if (action === 'reset') {
      if (patrolControl?.onShift) {
        simulation.reset(patrolControl.recover(spec, simulation.view), true);
        rig.snap();
        hud.announce('Back on the road');
        return;
      }
      if (patrol) {
        simulation.reset(patrolSpawn());
        damage.reset();
        setOff = simulation.distance;
        rig.snap();
        hud.announce(beat === 'roadside' ? 'On patrol' : beat === 'shift' ? 'New shift' : 'New pursuit');
        return;
      }
      simulation.reset();
      rig.snap();
      const repair = shared ? 'none' : damage.repair();
      if (repair !== 'none') hud.announce(repair === 'repaired' ? 'Repaired' : 'No repairs during a chase');
    } else if (action === 'autopilot') {
      auto = !auto;
      if (!auto && rig.view === 'cinema') setView(0);
      // The director's cuts are the view to watch it from.
      if (auto && phase === 'driving') rig.view = 'cinema';
      hud.announce(auto ? `Self-driving: ${driveStyle(preferences.selfDrive).name}. Steer to take over.` : 'You have the wheel');
    } else if (action === 'driveStyle') {
      const style = nextDriveStyle(preferences.selfDrive);
      preferences = { ...preferences, selfDrive: style.id };
      savePreferences(preferences);
      menu.showPreferences(preferences);
      hud.announce(auto ? `Self-driving: ${style.name}` : `Self-driving mode: ${style.name}. P to let the car drive.`);
    } else if (action === 'mute') {
      muted = !muted;
      applyVolume();
      hud.announce(muted ? 'Sound off' : 'Sound on');
    } else if (action === 'hud') {
      hud.visible = !hud.visible;
    } else if (action === 'targetPrev' || action === 'targetNext') {
      patrolFeature?.cycleTarget?.(action === 'targetPrev' ? -1 : 1);
    } else if (action === 'spikes' || action === 'roadblock') {
      patrolControl?.call(action);
    } else if (action === 'race') {
      for (const feature of stage.features) feature.interact?.();
    } else if (action === 'warp') {
      for (const feature of stage.features) feature.warp?.();
    } else if (action === 'pit') {
      for (const feature of stage.features) feature.pit?.();
    } else if (action === 'fullscreen') {
      const request = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
      request.catch((error) => console.warn('Full screen is unavailable here.', error));
    }
  }

  const step_ = (dt: number): void => {
    frame++;
    // Read first: the gamepad's Start button may pause or resume during this call.
    const controls = input.read();
    const running = phase === 'driving' || phase === 'title';
    const step = running ? dt * (patrolControl?.rate ?? 1) : 0;
    time += step;
    if (running) sky.step(dt, (preferences.conditions === 'golden' && patrolControl?.hour) || preferences.conditions);

    if (phase === 'driving' && auto && (controls.steer || controls.throttle || controls.brake || controls.handbrake)) {
      auto = false;
      // The director's cuts are no view to steer from.
      if (rig.view === 'cinema') setView(0);
      hud.announce('You have the wheel');
    }
    // Paused frames are left out, so the first frame of play after a take-over is the car's.
    const { selfDriving, tookOver } = running ? wheel.frame(auto) : { selfDriving: auto, tookOver: false };
    if (tookOver) simulation.takeOver();
    const events = running
      ? simulation.advance(step, controls, { ...preferences, spec, ground: town ? TOWN_GROUND : undefined }, auto && !patrol, driveStyle(preferences.selfDrive))
      : { shifts: [], impact: 0 };
    // Held back while paused, so nothing is scored or chased on a still frame.
    const happened = running ? stage.events.drain() : [];
    for (const event of happened) if (event.type === 'overtake') rig.pass(event.side);
    const bumps = events.bumps ?? [];
    damage.step(shared ? bumps.map((b) => ({ ...b, speed: b.speed * shared.dentScale })) : bumps, happened, step, selfDriving);
    const car = simulation.view;
    const telemetry = simulation.telemetry;
    const speed = speedOf(car);
    const { s, u } = toRoadCoords(car.x, car.z);

    const origin = town ? 0 : Math.floor(Math.max(0, s) / ORIGIN_STEP) * ORIGIN_STEP;
    if (origin !== originS) {
      rig.shift(origin - originS);
      stage.effects.shift(origin - originS);
      originS = origin;
    }
    stage.world.update(s, originS);
    if (!town && frame % 4 === 0) {
      shade = sunVisibility(car.x, stage.car.root.position.y + 0.8, car.z, [
        stage.sky.sunDirection.x, stage.sky.sunDirection.y, stage.sky.sunDirection.z,
      ]);
    }
    const gear = car.drivetrain.gear < 0 ? 'R' : speed < 0.4 && car.drivetrain.rpm < spec.idleRpm + 100 ? 'N' : String(car.drivetrain.gear);
    const revs = car.drivetrain.rpm / spec.redlineRpm;
    stage.car.update(car, originS, step, {
      sunVisibility: shade,
      offroad: telemetry.offroad,
      readout: {
        speed: speedIn(preferences.units, speed), unit: preferences.units === 'mph' ? 'mph' : 'km/h', gear, revs,
        patrol: patrolFeature?.patrolReport?.(car),
      },
    });
    velocity.set(Math.sin(car.heading) * car.vf, 0, -Math.cos(car.heading) * car.vf);
    // The scene is drawn smaller than the canvas, so pixel-sized things follow that.
    const renderHeight = Math.round(renderer.domElement.height * (photo.active ? 1 : governor.scale));
    stage.effects.update(step, {
      contacts: stage.car.rearContacts, slip: telemetry.slip, offroad: telemetry.offroad, speed, velocity,
      car, spec, position: stage.car.root.position, impact: events.impact, scrape: running ? telemetry.scrape : 0, renderHeight,
    });
    // While the garage is open its camera circles the car, whatever the view.
    const garage = phase === 'driving' ? null : menu.garageView();
    const cockpit = photo.active ? photo.inCabin : rig.view === 'cockpit' && !garage;
    stage.car.setCockpitView(cockpit);
    wear.update({ damage: marks(), car, originS, dt: step, cockpit, renderHeight });
    if (events.recovered) {
      rig.snap();
      hud.announce('Back on the road');
    }
    if (events.impact) {
      rig.impact(events.impact);
      hud.jolt(events.impact);
    }
    if (photo.active) {
      const at = stage.car.root.position;
      photo.frame(rig.camera, dt, [at.x, at.y + 0.7, at.z], groundUnder);
    } else {
      if (patrolControl) rig.subject = patrolControl.arrested;
      rig.update(car, stage.car, originS, dt, headroom, openView);
    }
    if (garage) turntable.apply(rig.camera, stage.car.root, car.heading, spec, originS, dt, garage);
    else if (turntable.active) {
      turntable.release(rig.camera);
      rig.snap();
    }
    // A photo has no mirror hung over it.
    const rear = mirror.aim(photo.active ? 'chase' : rig.view);
    stage.aimSun(stage.car.root.position);
    if (!town) stage.ocean.update(time, rig.camera);
    stage.props.time.value = time;
    stage.materials.foam.uniforms.uTime!.value = time;
    for (const feature of stage.features) {
      feature.update?.({
        time, dt: step, carS: s, originS, camera: rig.camera, mirror: rear, car, speed, view: rig.view,
        quality: preferences.quality, traffic: preferences.traffic, audio, renderHeight, happened, selfDriving,
        sirenVolume: preferences.sirenVolume, horn: input.horn,
        carId: spec.id, units: preferences.units, damage: marks(), vehicles, closedAt,
      });
    }
    for (const feature of stage.features) {
      const speed = feature.jolt?.() ?? 0;
      if (speed <= 0) continue;
      rig.impact(speed);
      hud.jolt(speed);
    }
    // A new car after a wreck.
    for (const feature of stage.features) if (feature.mends?.()) damage.reset();
    // A feature may put the car back on the road (the police, after being busted).
    for (const feature of stage.features) {
      const back = feature.relocate?.();
      if (back === null || back === undefined) continue;
      simulation.reset(back, true);
      rig.snap();
    }

    if (audio && (phase === 'driving' || phase === 'photo')) {
      rig.camera.updateMatrixWorld();
      rig.camera.getWorldDirection(camFwd);
      camRight.setFromMatrixColumn(rig.camera.matrixWorld, 0).normalize();
      const camPos = rig.camera.position;
      const h = roadHeading(s);
      const seaPan = Math.max(-1, Math.min(1, camRight.x * Math.cos(h) + camRight.z * Math.sin(h)));
      const tunnel = tunnelAt(s);
      const rumble: -1 | 0 | 1 = telemetry.rumble < 0 ? -1 : telemetry.rumble > 0 ? 1 : 0;
      const flat = car.flat ?? 0;

      const audioFrame: AudioFrame = {
        dt: Math.max(1 / 240, dt),
        engine: {
          rpm: car.drivetrain.rpm,
          load: telemetry.load,
          brake: controls.brake,
          speed,
          gear: car.drivetrain.gear,
          redline: spec.redlineRpm,
          limiter: car.drivetrain.limiter > 0,
        },
        chassis: {
          speed,
          slip: telemetry.slip,
          offroad: telemetry.offroad,
          scrape: telemetry.scrape,
          rumble,
          tyreDamaged: flat > 0,
          radiatorDamage: damage.damage.front,
          bridgeJoint: false,
          wet: preferences.conditions === 'rain' ? Math.max(0, 1 - tunnel) : 0,
        },
        env: {
          walls: town ? 0.3 : Math.min(1, cutHeight(s) / 6),
          bridge: !town && onBridge(s),
          tunnel,
          town: town ? 1 : townWeight(s),
          conditions: preferences.conditions,
          seaPan: town ? 0 : seaPan,
        },
        camera: {
          view: photo.active ? 'photo' : rig.view,
          pos: [camPos.x, camPos.y, camPos.z - originS],
          fwd: [camFwd.x, camFwd.y, camFwd.z],
          right: [camRight.x, camRight.y, camRight.z],
          carPos: [car.x, stage.car.root.position.y, car.z],
          carVel: [velocity.x, 0, velocity.z],
          cut: !photo.active && rig.cut,
          wheelSide: rig.wheelSide,
        },
      };
      audio.update(audioFrame);

      if (phase === 'driving') {
        for (const shift of events.shifts) {
          audio.event({ type: 'shift', direction: shift, gear: car.drivetrain.gear });
        }
        if (events.impact > 0) {
          audio.event({ type: 'barrierImpact', speed: events.impact, side: events.barrierSide ?? 0 });
        }
        if (flat > prevFlat + 0.5) {
          audio.event({ type: 'spikeHit' });
        }
        prevFlat = flat;
        for (const ev of happened) {
          if (ev.type === 'bendAhead') {
            audio.event({ type: 'bendAhead', grade: ev.grade, direction: ev.direction, distance: ev.distance });
          } else if (ev.type === 'wanted') {
            audio.event({ type: 'pursuit', cue: 'wanted', level: ev.level });
          } else if (ev.type === 'escaped') {
            audio.event({ type: 'pursuit', cue: 'escaped', level: ev.level });
          } else if (ev.type === 'busted') {
            audio.event({ type: 'pursuit', cue: 'busted' });
          } else if (ev.type === 'nearMiss') {
            audio.event({ type: 'score', cue: 'nearMiss' });
          }
        }
      }
    }

    hud.update({
      speed, distance: phase === 'title' ? 0 : simulation.distance - setOff, gear, revs, units: preferences.units,
      flag: auto ? `Self-driving · ${driveStyle(preferences.selfDrive).name}` : preferences.assist === 'off' ? 'Help off' : '',
    });

    // Sharp bend warnings are for traffic going up the road.
    const forward = Math.cos(car.heading - roadHeading(s)) > 0;
    if (!town) bendCallout.update(s, speed, forward, preferences.units);
    if (minimap.due(dt)) {
      minimap.draw({ s, u, forward, gridHeading: patrol ? car.heading : undefined }, stage.features.flatMap((feature) => feature.mapMarkers?.() ?? []));
    }

    // Nothing but the picture while the director has the camera and the wheel.
    hud.quiet = auto && rig.view === 'cinema';

    renderer.info.reset();
    const blurView = garage ? 0.2 : rig.view === 'cinema' || cockpit ? 0.35 : 1;
    post.render(stage.scene, rig.camera, {
      blur: photo.active ? 0 : THREE.MathUtils.smoothstep(speed, 25, 85) * 0.05 * blurView,
      time, shafts: cockpit ? 0.22 : 1,
    });
    photo.drawn(renderer.domElement);
    // Like the dials, the mirror steps back while the menu is open.
    if (running) mirror.render(step, time);

    if (stats && frame % 20 === 0) {
      const info = renderer.info.render;
      stats.hidden = false;
      stats.textContent = `${governor.fps.toFixed(0)} fps\nscale ${governor.scale.toFixed(2)}  ${renderer.domElement.width}x${renderer.domElement.height}\n`
        + `${info.calls} calls  ${(info.triangles / 1e6).toFixed(2)}M triangles\n${(s / 1000).toFixed(2)} km`;
    }
  };

  const tick = (now: number): void => {
    // The gamepad's Start button resumes from here, before the frame's time is worked out.
    if (phase === 'paused') input.read();
    // On a shared drive the friends keep moving, and must keep hearing where this car is.
    const paused = phase === 'paused' && !shared && !swap.busy;
    const still = paused && !menu.garageView();
    const limit = still ? PAUSED_FPS : phase === 'title' || paused || preferences.frameRate === '60' ? IDLE_FPS : Infinity;
    const elapsed = pacer.due(Math.max(0, (now - last) / 1000), limit);
    last = now;
    if (elapsed === null) return;
    step_(Math.min(0.1, elapsed));
    // Full-resolution photo frames say nothing about how fast the drive runs, nor do still ones.
    if (photo.active || still) return;
    // Unclamped, so the governor can tell a stall from a slow frame.
    const scale = governor.sample(elapsed, limit);
    if (scale !== null) resize();
  };

  /**
   * Renders frames back to back, waiting for the GPU after each, to measure what
   * a frame really costs without the display's refresh limit.
   */
  const bench = async (s: number, view: (typeof VIEWS)[number]['id'], frames = 90): Promise<object> => {
    renderer.setAnimationLoop(null);
    const gl = renderer.getContext();
    const pixel = new Uint8Array(4);
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 200; i++) {
        step_(1 / 120);
        await new Promise((r) => setTimeout(r, 8));
      }
    };
    simulation.reset(s);
    rig.view = view;
    auto = true;
    await settle();
    const times: number[] = [];
    for (let i = 0; i < frames; i++) {
      const started = performance.now();
      step_(1 / 120);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      times.push(performance.now() - started);
      await new Promise((r) => setTimeout(r, 0));
    }
    times.sort((a, b) => a - b);
    const info = renderer.info.render;
    const result = {
      s, view, medianMs: +times[times.length >> 1]!.toFixed(2), p95Ms: +times[Math.floor(times.length * 0.95)]!.toFixed(2),
      p999Ms: +times[Math.floor(times.length * 0.999)]!.toFixed(2),
      calls: info.calls, triangles: info.triangles,
      size: `${renderer.domElement.width}x${renderer.domElement.height}`, scale: +governor.scale.toFixed(2),
    };
    last = performance.now();
    renderer.setAnimationLoop(tick);
    return result;
  };
  if (import.meta.env.DEV) {
    Object.assign((window as { coastline?: object }).coastline ?? {}, {
      bench, garage: { swap, choose, request: (id: string) => swap.request(carById(id)) },
    });
  }

  if (patrolControl) {
    patrolControl.restart = () => act('reset');
    patrolControl.rehearse = () => (preferences.conditions === 'golden' ? rehearse(stage, 'dusk', renderer) : null);
  }

  return {
    menu: {
      start(watch, next = 'chase') {
        if (phase !== 'title' || swap.busy) return;
        phase = 'driving';
        beat = next;
        if (patrol) watch = false;
        auto = watch;
        // Patrol starts at speed. Watching carries on from where the tour is.
        if (!watch) {
          simulation.reset(patrol ? patrolSpawn() : 20);
          damage.reset();
        }
        setOff = simulation.distance;
        input.driving = true;
        hud.visible = true;
        menu.hideStart();
        setView(patrol && beat === 'roadside' ? 2 : watch ? 6 : 0);
        let startedCar = spec.id as CarId;
        startAudio(preferences.volume, {
          initialCar: () => {
            startedCar = spec.id as CarId;
            return startedCar;
          },
          muted,
          allowMutedFetch,
        }).then((started) => {
          audio = started;
          const st = radio.state();
          started.setRadioActive(st.status === 'playing' || st.status === 'loading');
          if (import.meta.env.DEV) Object.assign((window as { coastline?: object }).coastline ?? {}, { audio: started });
          // The car, volume, mute, or pause state may have changed while sound was loading.
          if (spec.id !== startedCar) started.setCar(spec.id as CarId);
          applyVolume();
          radio.connect(started.getRadioInput());
          if (phase === 'paused') started.setPaused(true);
        }, (error) => console.error('Sound could not start.', error));
      },
      resume,
      pause,
      choose,
      ui(cue) {
        audio?.event({ type: 'ui', cue });
      },
      change(next) {
        const quality = next.quality !== preferences.quality;
        if (next.conditions !== preferences.conditions) sky.now(next.conditions);
        muted = staysMuted(muted, preferences.volume, next.volume);
        preferences = next;
        damage.setEnabled(shared !== undefined || next.damage === 'on');
        savePreferences(next);
        applyVolume();
        if (quality) applyQuality();
      },
    },
    async run() {
      setFarAhead(PROFILES[preferences.quality].farAhead);
      await stage.world.ready(startS, (f) => menu.progress(0.6 + f * 0.4, town ? 'Building streets' : 'Shaping the cliffs'));
      applyQuality();
      addEventListener('resize', resize);
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          if (phase === 'driving') pause();
          else audio?.setPaused(true);
        } else if (phase === 'photo') {
          audio?.setPaused(false);
        }
        applyVolume();
      });
      rig.view = 'cinema';
      stage.car.update(simulation.view, 0, 1 / 60, {
        sunVisibility: 1, offroad: 0, readout: { speed: 0, unit: preferences.units, gear: 'N', revs: 0 },
      });
      // Compile shaders before the first visible frame to avoid a stutter.
      await renderer.compileAsync(stage.scene, rig.camera);
      last = performance.now();
      renderer.setAnimationLoop(tick);
      menu.ready();
    },
  };
}
