/**
 * The police as a game feature: the wanted rules fed with what happens, units
 * that join and chase, roadblocks, spikes and the helicopter, the screen, and
 * what the sound needs.
 *
 * While the car drives itself, crashes are not the player's doing and count
 * for nothing; a chase already under way carries on (the self-driving car can
 * be caught or get away). On the title screen the pursuit is held at none.
 * Pressing R keeps every unit where it is. Busted: the car is held, a sheet
 * counts down, then the car is put back at the roadside with the slate clean.
 */
import * as THREE from 'three';
import { fromPoliceSound } from '../audio/world/policeDsp';
import { speedOf } from '../car/physics';
import type { GameEvent } from '../game/events';
import type { Feature, FeatureFactory, FrameContext } from '../game/feature';
import { STEP } from '../game/simulation';
import { warmUp } from '../render/warm';
import { element } from '../ui/hud';
import { createRandom } from '../traffic/sim/spawn';
import { playerOn } from '../traffic/sim/traffic';
import { browserPad } from '../core/gamepad';
import { asTraffic } from './asTraffic';
import { boxedIn, closedSides, hemmedIn, OPEN, type Sides } from './box';
import { lineThrough, SPIKE_LEAD } from './roadblock';
import type { Player, Vehicle } from '../traffic/sim/state';
import { lateralX, roadHeading, roadY } from '../world/road';
import { inTunnel } from '../world/tunnels';
import { asTarget } from './contact';
import { UNIT_SIZE, unitBox, type Unit } from './driver';
import { HELI_SIGHT } from './helicopter';
import { createHeliRender } from './heliRender';
import { NO_PURSUIT, stepPursuit, type Pursuit } from './pursuit';
import { createPoliceRender, type Shown } from './render';
import { createResponse } from './response';
import { createPoliceScreen } from './screen';
import { blendUnit, heliSound, sirenFor, type PoliceSound } from './sound';
import { createSpikeRender } from './spikeRender';
import { fleetFor } from './tiers';
import { createSquad, nearestUnit } from './units';

export type { PoliceSound } from './sound';

/** The box shows once the police are this near and the player this slow, metres and m/s. */
const BOX_SHOWN = { range: 15, speed: 15 };

/**
 * The road is closed while a unit is this near and the player this slow, metres
 * and m/s: early enough that traffic already there has driven off when they arrive.
 */
const CLOSED = { range: 300, speed: 15 };

/** Seconds the busted sheet shows before the car is back on the road. */
export const BUSTED_TIME = 4.5;

/** What the rest of the game can read of the police. */
export interface PoliceView {
  readonly pursuit: Pursuit;
  readonly units: readonly Unit[];
  /** Positions, siren modes and the helicopter, for the sound. */
  sound(): PoliceSound;
}

export type PoliceFeature = Feature & { readonly police: PoliceView };

/** Speed the self-driving car threads a roadblock at, m/s: well above the 3 m/s at which it can be pinned. */
const THREAD_SPEED = 13;

/** Seconds after the coast first shows at which the police models load and compile, ahead of any chase. */
const EARLY_PREPARE = 2;

/** The police feature among `features`, if there is one. */
export const findPolice = (features: readonly Feature[]): PoliceView | null =>
  (features.find((f) => 'police' in f) as PoliceFeature | undefined)?.police ?? null;

const parseWanted = (search: string): number | null => {
  const raw = Number(new URLSearchParams(search).get('wanted'));
  return Number.isInteger(raw) && raw >= 1 && raw <= 5 ? raw : null;
};

export const createPoliceFeature: FeatureFactory = async ({ loader, events, features, renderer }) => {
  const squad = createSquad(events);
  const response = createResponse(squad);
  const render = createPoliceRender(loader, renderer);
  const heliRender = createHeliRender();
  const spikeRender = createSpikeRender();
  const group = new THREE.Group();
  group.name = 'police';
  group.add(render.group, heliRender.group, spikeRender.group);
  const screen = createPoliceScreen(element('hud'));
  const random = createRandom(9110);
  /** Traffic and the rival: units steer round them all. */
  // `features` is the stage's own list and comes to hold this feature too: leave its own cars out.
  const vehicles = (): readonly Vehicle[] => features?.flatMap((f) => ('police' in f ? [] : f.vehicles?.() ?? [])) ?? [];
  let pursuit: Pursuit = NO_PURSUIT;
  let forced = import.meta.env.DEV ? parseWanted(location.search) : null;
  let quarry: Player = { s: 0, u: 0, vs: 0, halfLength: 2.3, halfWidth: 1 };
  let sides: Sides = OPEN;
  let closing = false;
  let closedAt: number | null = null;
  let before: readonly Unit[] = [];
  let steps = 0;
  let carry = 0;
  let time = 0;
  let flat = 0;
  /** Seconds left on the busted sheet; 0 when not busted. */
  let held = 0;
  let relocateTo: number | null = null;
  let crash = 0;
  let sinceAudio = 0;
  let hadPoliceAudio = false;
  const shown: Shown[] = [];

  const frustum = new THREE.Frustum();
  const rearFrustum = new THREE.Frustum();
  const view = new THREE.Matrix4();
  const probe = new THREE.Vector3();
  const sphere = new THREE.Sphere();
  let origin = 0;
  let mirror: THREE.Camera | null = null;
  /** True when nothing the player sees (screen or mirror) shows this spot. */
  const hidden = (s: number, u: number): boolean => {
    probe.set(lateralX(s, u), roadY(s) + 1, origin - s);
    sphere.set(probe, 5);
    if (frustum.intersectsSphere(sphere)) return false;
    return !(mirror && rearFrustum.intersectsSphere(sphere));
  };

  let warmed = false;
  /** Loads the cars for this level and the next, so they are ready before they are due. */
  const prepare = (): void => {
    const upTo = Math.min(5, Math.max(2, pursuit.level + 1));
    const kinds = Array.from({ length: upTo }, (_, i) => fleetFor((i + 1) as Pursuit['level']).kinds).flat();
    render.prepare(group.parent, kinds);
    // The helicopter, its beam and the spike strips need no download, only their shaders.
    if (warmed || !renderer || !(group.parent instanceof THREE.Scene)) return;
    warmed = true;
    const parts = new THREE.Group();
    parts.add(heliRender.group.clone(true), spikeRender.group.clone(true));
    void warmUp(renderer, parts, group.parent).catch((error: unknown) => console.warn('Helicopter shaders compile on first sight instead.', error));
  };

  const setWanted = (level: number): void => {
    const was = pursuit.level;
    pursuit = { ...pursuit, level: level as Pursuit['level'], state: pursuit.state === 'free' || pursuit.state === 'busted' ? 'chased' : pursuit.state };
    if (level > was) events.emit({ type: 'wanted', level });
    squad.alert();
    prepare();
  };

  const startOver = (): void => {
    pursuit = NO_PURSUIT;
    squad.clear();
    response.clear();
    held = 0;
    screen.countdown(0);
  };

  const react = (list: readonly GameEvent[]): void => {
    for (const event of list) {
      events.emit(event);
      if (event.type === 'wanted') {
        squad.alert();
        prepare();
      } else if (event.type === 'escaped') {
        squad.standDown();
        response.standDown();
        screen.escaped(event.level, event.seconds);
      } else if (event.type === 'busted') {
        held = BUSTED_TIME;
        screen.busted(pursuit.level, pursuit.seconds, held);
      }
    }
  };

  const look = (frame: FrameContext): void => {
    origin = frame.originS;
    frame.camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(view.multiplyMatrices(frame.camera.projectionMatrix, frame.camera.matrixWorldInverse));
    mirror = frame.mirror ?? null;
    if (mirror) {
      mirror.updateMatrixWorld();
      const camera = mirror as THREE.PerspectiveCamera;
      rearFrustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    }
  };

  /** Bearing on screen to the nearest chasing unit, clockwise from straight ahead, or null if it is in view. */
  const sirenBearing = (frame: FrameContext): number | null => {
    let best: Unit | null = null;
    let near = Infinity;
    for (const unit of squad.units) {
      if (unit.role !== 'chase' && unit.role !== 'ram') continue;
      const d = Math.abs(unit.s - quarry.s);
      if (d < near) {
        near = d;
        best = unit;
      }
    }
    if (!best || near > 400) return null;
    if (frustum.intersectsSphere(sphere.set(probe.set(lateralX(best.s, best.u), roadY(best.s) + 1, origin - best.s), 1.5))) return null;
    probe.applyMatrix4(frame.camera.matrixWorldInverse);
    return Math.atan2(probe.x, -probe.z);
  };

  const draw = (frame: FrameContext): void => {
    carry = Math.max(0, Math.min(STEP, carry + frame.dt - steps * STEP));
    const t = steps === 0 && frame.dt === 0 ? 1 : carry / STEP;
    steps = 0;
    shown.length = 0;
    const now = squad.units;
    for (let i = 0; i < now.length; i++) {
      const unit = now[i]!;
      const old = before[i]?.id === unit.id ? before[i] : before.find((u) => u.id === unit.id);
      shown.push({
        unit: old ? blendUnit(old, unit, t) : unit,
        lights: unit.role !== 'leave',
        braking: unit.role === 'parked' || unit.v < 1 || (old !== undefined && unit.v < old.v - 0.03),
      });
    }
    render.update(shown, frame.originS, time, frame.dt, quarry.s);
    heliRender.update(response.heli, response.light, frame.originS);
    spikeRender.update(response.spikes, frame.originS);
  };

  const onKey = (event: KeyboardEvent): void => {
    if (held > 0 && (event.code === 'Enter' || event.code === 'Space')) held = Math.min(held, 0.001);
  };
  addEventListener('keydown', onKey);
  // A (or B) on a pad skips the busted sheet too, on a fresh press: the pad is read every
  // frame, paused or not, so A held for the handbrake or to leave the pause sheet skips nothing.
  const readPad = browserPad();
  let padDown = true;
  const padSkip = (playing: boolean): void => {
    const pad = readPad();
    const down = pad?.buttons[0]?.pressed === true || pad?.buttons[1]?.pressed === true;
    if (playing && down && !padDown && held > 0) held = Math.min(held, 0.001);
    padDown = down;
  };

  const feature: PoliceFeature = {
    group,
    update(frame) {
      time += frame.dt;
      padSkip(frame.dt > 0);
      quarry = playerOn(frame.car);
      flat = frame.car.flat ?? 0;
      // Soon after the coast appears, while the start screen is up, the police get
      // ready in the background: uploading their textures stalls a few frames,
      // which would show mid-drive or as a chase begins.
      if (!warmed && time > EARLY_PREPARE) prepare();
      if (forced !== null && !frame.selfDriving) {
        setWanted(forced);
        forced = null;
      }
      // Self-driving crashes are not the player's; with no chase on, nothing runs.
      const heard = frame.selfDriving ? frame.happened.filter((e) => e.type !== 'crash' && e.type !== 'pit') : frame.happened;
      const facing = Math.cos(frame.car.heading - roadHeading(quarry.s)) >= 0 ? 1 : -1;
      sides = squad.units.length > 0 ? closedSides(quarry, squad.units, facing, vehicles()) : OPEN;
      if (!(frame.selfDriving && pursuit.level === 0)) {
        const units = nearestUnit(squad.units, quarry);
        const nearest = response.heli?.sees ? Math.min(units ?? Infinity, HELI_SIGHT) : units;
        const speed = speedOf(frame.car);
        closing = units !== null && units <= BOX_SHOWN.range && speed < BOX_SHOWN.speed
          && Object.values(sides).filter(Boolean).length >= 2;
        closedAt = pursuit.level > 0 && units !== null && units <= CLOSED.range && speed < CLOSED.speed ? quarry.s : null;
        const step = stepPursuit(pursuit, heard, { nearest, speed, boxed: boxedIn(sides), hemmed: hemmedIn(sides) }, frame.dt);
        pursuit = step.pursuit;
        react(step.events);
      }
      if (held > 0 && frame.dt > 0) {
        held = Math.max(0, held - frame.dt);
        screen.countdown(held);
        if (held === 0) {
          relocateTo = quarry.s;
          startOver();
        }
      }
      look(frame);
      if (frame.dt > 0) {
        squad.manage(pursuit, quarry, hidden, vehicles(), random, frame.dt, render.has);
        const speed = speedOf(frame.car);
        const target = {
          x: frame.car.x, z: frame.car.z, vx: Math.sin(frame.car.heading) * speed, vz: -Math.cos(frame.car.heading) * speed,
          hidden: inTunnel(quarry.s),
        };
        response.update(pursuit, quarry, target, frame.dt);
        if (response.heli) prepare();
      }
      draw(frame);
      if (frame.audio) {
        if (crash > 0) {
          frame.audio.event({ type: 'vehicleCrash', speed: crash, heavy: crash >= 12, glass: crash >= 14 });
          crash = 0;
        }
        sinceAudio += frame.dt;
        const activeNow = squad.units.length > 0 || response.heli !== null;
        if ((activeNow && sinceAudio >= 1 / 32) || (hadPoliceAudio && !activeNow) || (activeNow && !hadPoliceAudio)) {
          sinceAudio = 0;
          hadPoliceAudio = activeNow;
          frame.audio.police({ ...fromPoliceSound(feature.police.sound()), volume: frame.sirenVolume });
        }
      }
      screen.update({
        pursuit, flat, siren: sirenBearing(frame), sirenRed: Math.floor(time * 2.5) % 2 === 0,
        helicopter: response.heli?.sees ?? false, roadblock: response.roadblock !== null, dt: frame.dt,
        box: closing || pursuit.pinned > 0 ? sides : null,
      });
    },
    collide(car, dt, spec) {
      before = squad.units;
      steps++;
      let out = car;
      let impact = 0;
      let touched = false;
      if (held > 0) {
        // Pulled over: the car rolls to a stop and stays there.
        const k = Math.exp(-6 * dt);
        out = { ...out, vf: out.vf * k, vr: out.vr * k, yawRate: out.yawRate * k, throttle: 0 };
        touched = true;
      }
      const spiked = response.spike(out, spec);
      if (spiked) {
        out = spiked;
        touched = true;
      }
      if (squad.units.length > 0) {
        const hit = squad.step(out, dt, spec, vehicles());
        if (hit) {
          out = hit.car;
          impact = hit.impact;
          if (impact > 0) crash = Math.max(crash, impact);
          touched = true;
        }
      }
      return touched ? { car: out, impact } : null;
    },
    closes: () => (pursuit.level > 0 ? closedAt : null),
    spinnable: () => squad.units.filter((u) => u.role !== 'parked' && u.stun === 0).map(asTarget),
    relocate() {
      const s = relocateTo;
      relocateTo = null;
      return s;
    },
    autopilotLane(car) {
      const block = response.roadblock;
      if (!block) return null;
      const me = playerOn(car);
      const now = lineThrough(block, me.s, me.vs >= 0 ? 1 : -1);
      return now === null ? null : { now, ahead: block.gapU };
    },
    autopilotLimit(car) {
      const me = playerOn(car);
      const way = me.vs >= 0 ? 1 : -1;
      const block = response.roadblock;
      const line = block ? lineThrough(block, me.s, way) : null;
      // Lining up for a roadblock's gap: down to a speed that threads it, from 60 m out
      // (and through the spikes' swerve), never slow enough to be pinned.
      let best: number | null = line === null || !block
        ? null : Math.sqrt(THREAD_SPEED ** 2 + 2 * 3 * Math.max(0, (block.s - me.s) * way - SPIKE_LEAD - 60));
      for (const unit of squad.units) {
        const ahead = (unit.s - me.s) * way;
        // Parked cars beside the gap are not in the way of a car lined up for it.
        if (line !== null && unit.role === 'parked') continue;
        if (ahead <= 0 || ahead > 140 || Math.abs(unit.u - me.u) > 2.6) continue;
        const room = Math.max(0, ahead - 12);
        const theirs = Math.max(0, unit.v * Math.cos(unit.yaw) * (me.vs >= 0 ? 1 : -1));
        const safe = Math.sqrt(theirs ** 2 + 2 * 3.5 * room);
        best = best === null ? safe : Math.min(best, safe);
      }
      return best;
    },
    headroom(x, z) {
      let high = 0;
      for (const { unit } of shown) {
        const box = unitBox(unit);
        const dx = x - box.x;
        const dz = z - box.z;
        if (dx * dx + dz * dz > 16) continue;
        high = Math.max(high, UNIT_SIZE[unit.kind].height + 0.3);
      }
      return high;
    },
    blocks: () => squad.units.map(unitBox),
    // Traffic and the rival see police cars and roadblocks this way, and keep clear.
    vehicles: () => squad.units.map((unit) => asTraffic(unit, response.roadblock?.gapU ?? null)),
    mapMarkers: () => shown.map(({ unit }) => ({ s: unit.s, u: unit.u, dir: Math.cos(unit.yaw) >= 0 ? 1 : -1, kind: 'police' as const })),
    police: {
      get pursuit() { return pursuit; },
      get units() { return squad.units; },
      sound: () => ({
        sirens: squad.units.map((u) => sirenFor(u, quarry)),
        helicopter: response.heli ? heliSound(response.heli) : null,
      }),
    },
  };

  if (import.meta.env.DEV) {
    // From the console: `coastlinePolice.wanted(3)`, `coastlinePolice.clear()`; or load with `?wanted=3`.
    Object.assign(window, {
      coastlinePolice: {
        wanted: (level: number) => setWanted(Math.max(1, Math.min(5, Math.round(level)))),
        clear: startOver,
        squad,
        response,
        vehicles,
        get quarry() { return quarry; },
        get pursuit() { return pursuit; },
        set pursuit(next: Pursuit) { pursuit = next; },
        sound: feature.police.sound,
      },
    });
  }

  return feature;
};
