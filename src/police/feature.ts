/**
 * The police as a game feature: the wanted rules fed with what happens, units
 * that join and chase, drawing, the road strip, and what the sound needs.
 *
 * While the car drives itself, crashes are not the player's doing and count
 * for nothing; a chase already under way carries on (the self-driving car can
 * be caught or get away). On the title screen the pursuit is held at none.
 */
import * as THREE from 'three';
import { speedOf } from '../car/physics';
import type { GameEvent } from '../game/events';
import type { Feature, FeatureFactory, FrameContext } from '../game/feature';
import { STEP } from '../game/simulation';
import { createRandom } from '../traffic/sim/spawn';
import { playerOn } from '../traffic/sim/traffic';
import type { Player, Vehicle } from '../traffic/sim/state';
import { lateralX, roadY } from '../world/road';
import { UNIT_SIZE, unitBox, type Unit } from './driver';
import { NO_PURSUIT, stepPursuit, type Pursuit } from './pursuit';
import { createPoliceRender, type Shown } from './render';
import { blendUnit, sirenFor, type PoliceSound } from './sound';
import { createSquad, nearestUnit } from './units';

export type { PoliceSound } from './sound';

/** What the rest of the game can read of the police. */
export interface PoliceView {
  readonly pursuit: Pursuit;
  readonly units: readonly Unit[];
  /** Positions, siren modes and the helicopter, for the sound. */
  sound(): PoliceSound;
}

export type PoliceFeature = Feature & { readonly police: PoliceView };

/** The police feature among `features`, if there is one. */
export const findPolice = (features: readonly Feature[]): PoliceView | null =>
  (features.find((f) => 'police' in f) as PoliceFeature | undefined)?.police ?? null;

const parseWanted = (search: string): number | null => {
  const raw = Number(new URLSearchParams(search).get('wanted'));
  return Number.isInteger(raw) && raw >= 1 && raw <= 5 ? raw : null;
};

export const createPoliceFeature: FeatureFactory = async ({ loader, events, features }) => {
  const squad = createSquad(events);
  const render = createPoliceRender(loader);
  const random = createRandom(9110);
  const vehicles = (): readonly Vehicle[] => features?.find((f) => f.vehicles)?.vehicles?.() ?? [];
  let pursuit: Pursuit = NO_PURSUIT;
  let forced = import.meta.env.DEV ? parseWanted(location.search) : null;
  let quarry: Player = { s: 0, u: 0, vs: 0 };
  let before: readonly Unit[] = [];
  let steps = 0;
  let carry = 0;
  let time = 0;
  const shown: Shown[] = [];

  const frustum = new THREE.Frustum();
  const view = new THREE.Matrix4();
  const probe = new THREE.Vector3();
  const sphere = new THREE.Sphere();
  let origin = 0;
  let mirror: THREE.Camera | null = null;
  const rearFrustum = new THREE.Frustum();
  /** True when nothing the player sees (screen or mirror) shows this spot. */
  const hidden = (s: number, u: number): boolean => {
    probe.set(lateralX(s, u), roadY(s) + 1, origin - s);
    sphere.set(probe, 5);
    if (frustum.intersectsSphere(sphere)) return false;
    return !(mirror && rearFrustum.intersectsSphere(sphere));
  };

  const setWanted = (level: number): void => {
    const was = pursuit.level;
    pursuit = { ...NO_PURSUIT, ...pursuit, level: level as Pursuit['level'], state: 'chased' };
    if (level > was) events.emit({ type: 'wanted', level });
    squad.alert();
    render.prepare();
  };

  const react = (list: readonly GameEvent[]): void => {
    for (const event of list) {
      events.emit(event);
      if (event.type === 'wanted') {
        squad.alert();
        render.prepare();
      } else if (event.type === 'escaped') {
        squad.standDown();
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
    render.update(shown, frame.originS, time, frame.dt);
  };

  const feature: PoliceFeature = {
    group: render.group,
    update(frame) {
      time += frame.dt;
      quarry = playerOn(frame.car);
      if (forced !== null && !frame.selfDriving) {
        setWanted(forced);
        forced = null;
      }
      // Self-driving crashes are not the player's; with no chase on, nothing runs.
      const heard = frame.selfDriving ? frame.happened.filter((e) => e.type !== 'crash') : frame.happened;
      if (!(frame.selfDriving && pursuit.level === 0)) {
        const seen = { nearest: nearestUnit(squad.units, quarry), speed: speedOf(frame.car) };
        const step = stepPursuit(pursuit, heard, seen, frame.dt);
        pursuit = step.pursuit;
        react(step.events);
      }
      look(frame);
      if (frame.dt > 0) squad.manage(pursuit, quarry, hidden, vehicles(), random, frame.dt);
      draw(frame);
    },
    collide(car, dt, spec) {
      before = squad.units;
      steps++;
      if (squad.units.length === 0) return null;
      return squad.step(car, dt, spec, vehicles());
    },
    autopilotLimit(car) {
      const me = playerOn(car);
      let best: number | null = null;
      for (const unit of squad.units) {
        const ahead = unit.s - me.s;
        if (ahead <= 0 || ahead > 120 || Math.abs(unit.u - me.u) > 2.6) continue;
        const room = Math.max(0, ahead - 12);
        const safe = Math.sqrt(Math.max(0, unit.v * Math.cos(unit.yaw)) ** 2 + 2 * 3.5 * room);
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
    mapMarkers: () => shown.map(({ unit }) => ({ s: unit.s, u: unit.u, dir: Math.cos(unit.yaw) >= 0 ? 1 : -1, kind: 'police' as const })),
    police: {
      get pursuit() { return pursuit; },
      get units() { return squad.units; },
      sound: () => ({ sirens: squad.units.map((u) => sirenFor(u, quarry)), helicopter: null }),
    },
  };

  if (import.meta.env.DEV) {
    // From the console: `coastlinePolice.wanted(3)`, `coastlinePolice.clear()`; or load with `?wanted=3`.
    const handle = {
      wanted: (level: number) => setWanted(Math.max(1, Math.min(5, Math.round(level)))),
      clear: () => {
        pursuit = NO_PURSUIT;
        squad.clear();
      },
      squad,
      vehicles,
      get quarry() { return quarry; },
      get pursuit() { return pursuit; },
      sound: feature.police.sound,
    };
    Object.assign(window, { coastlinePolice: handle });
  }

  return feature;
};
