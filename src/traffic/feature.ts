/** Other cars on the road: simulation, drawing, sound and contact with the player. */
import * as THREE from 'three';
import { speedOf } from '../car/physics';
import { STEP } from '../game/simulation';
import type { Feature, FeatureFactory, FrameContext } from '../game/feature';
import { loadTrafficAssets } from './render/assets';
import { createFleet } from './render/fleet';
import { blend } from './render/pose';
import { createTownTraffic } from '../patrol/town/traffic';
import { parkedCars } from '../patrol/town/parked';
import { standing } from '../police/standing';
import { roadY } from '../world/road';
import { patrolRoad } from '../world/roadProfile';
import { createTrafficSound } from './sound';
import { pitTargets } from '../pit/targets';
import { createContactLog } from '../game/events';
import { createEncounters } from './sim/encounters';
import { createOvertaker } from './sim/overtake';
import { createTraffic, playerOn, type Body } from './sim/traffic';
import { createVehicle, createRandom } from './sim/spawn';
import { headroom, roomBehind } from './sim/headroom';
import type { Vehicle } from './sim/state';
import { isPolice } from '../car/catalog';

/** Parked cars are drawn this far from the driver, and picked again after it moves this far. */
const PARKED_REACH = 320;
const PARKED_REFRESH = 40;

export const createTrafficFeature: FeatureFactory = async ({ loader, sky, events }) => {
  const assets = await loadTrafficAssets(loader);
  const fleet = createFleet(assets, [sky.sunDirection.x, sky.sunDirection.y, sky.sunDirection.z]);
  const traffic = patrolRoad ? createTownTraffic(Math.floor(Math.random() * 0x100000000)) : createTraffic((s, u) => fleet.hidden(s, u));
  const sound = createTrafficSound();
  const encounters = createEncounters(events);
  /** The town has its own near misses, but a crash with a driver is told the same way. */
  let townContacts = createContactLog();
  let clock = 0;
  /** How hard the self-driving car presses traffic to move over, until the next step. */
  let push = 1;
  const overtaker = createOvertaker();
  /** The middle of the sun's shadow map. */
  const sunlit = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  /** The vehicles as they were one step ago. */
  let before: readonly Vehicle[] = [];
  let previousTarget: Vehicle | null = null;
  const shown: Vehicle[] = [];
  let steps = 0;
  let carry = 0;
  let crash = 0;
  let sinceSound = 0;
  /** The car being driven, as of the last physics step. */
  let body: Body | undefined;

  // Cars parked on the town's driveways, picked out round the driver as it moves.
  let parked: Vehicle[] = [];
  let parkedX = Infinity, parkedZ = Infinity, parkedCruisers = !standing.drawn;
  const parkedNear = (x: number, z: number): readonly Vehicle[] => {
    if (!patrolRoad) return parked;
    if (Math.hypot(x - parkedX, z - parkedZ) > PARKED_REFRESH || parkedCruisers === standing.drawn) {
      parkedCruisers = !standing.drawn;
      parkedX = x;
      parkedZ = z;
      parked = parkedCars().filter((p) => (!p.police || parkedCruisers) && Math.hypot(p.x - x, p.z - z) < PARKED_REACH).map((p) => p.vehicle);
    }
    return parked;
  };

  const render = (frame: FrameContext): void => {
    // Mirrors the simulation's accumulator, so cars blend between steps like the player.
    carry = Math.max(0, Math.min(STEP, carry + frame.dt - steps * STEP));
    const t = steps === 0 && frame.dt === 0 ? 1 : carry / STEP;
    steps = 0;
    shown.length = 0;
    const now = traffic.vehicles;
    for (let i = 0; i < now.length; i++) {
      const car = now[i]!;
      // The order rarely changes, so the same index is almost always the match.
      const old = before[i]?.id === car.id ? before[i] : before.find((c) => c.id === car.id);
      shown.push(old ? blend(old, car, t) : car);
    }
    // A car pulled out of traffic keeps its original model, paint and plate while fleeing.
    const target = traffic.pursued;
    const pursuing = target && previousTarget?.id === target.id ? blend(previousTarget, target, t) : target;
    const drawn = parkedNear(frame.car.x, frame.car.z);
    fleet.update(shown.concat(pursuing ? [pursuing] : [], drawn), frame.camera, frame.originS, frame.time, frame.dt, frame.quality, frame.mirror,
      sunlit.set(frame.car.x, roadY(frame.carS) + 1, frame.car.z + frame.originS));
  };

  const listen = (frame: FrameContext): void => {
    const { audio, camera, car } = frame;
    if (!audio) return;
    if (crash > 0) {
      audio.event({ type: 'vehicleCrash', speed: crash, heavy: crash >= 12, glass: crash >= 14 });
      crash = 0;
    }
    sinceSound += frame.dt;
    // Thirty updates a second is plenty; the synthesiser smooths between them.
    if (sinceSound < 1 / 32) return;
    camera.getWorldDirection(forward);
    right.crossVectors(forward, camera.up).normalize();
    const speed = speedOf(car);
    const heard = isPolice(frame.carId) ? shown.concat(traffic.others) : shown;
    const track = sound.update(heard, {
      x: camera.position.x, z: camera.position.z - frame.originS, rightX: right.x, rightZ: right.z,
      vx: frame.view === 'cinema' ? 0 : Math.sin(car.heading) * speed,
      vz: frame.view === 'cinema' ? 0 : -Math.cos(car.heading) * speed,
      interior: frame.view === 'cockpit' ? 1 : frame.view === 'hood' ? 0.2 : 0,
    }, playerOn(car, body), sinceSound);
    sinceSound = 0;
    audio.traffic(track.voices);
    if (track.whoosh) audio.event({ type: 'whoosh', strength: track.whoosh.strength, pan: track.whoosh.pan });
  };

  const feature: Feature = {
    group: fleet.group,
    trafficSim: traffic,
    update(frame) {
      traffic.level = frame.traffic;
      traffic.closed = frame.closedAt();
      // The rival (and anything else another feature drives) is seen, so no one drives into it.
      traffic.others = frame.vehicles().filter((v) => !shown.includes(v));
      render(frame);
      listen(frame);
    },
    collide(car, dt, spec) {
      body = spec;
      before = traffic.vehicles;
      previousTarget = traffic.pursued;
      const hit = traffic.step(car, dt, spec, push);
      push = 1;
      steps++;
      clock += dt;
      if (patrolRoad) for (const { id, closing } of hit?.contacts ?? []) {
        if (townContacts.touch(id, closing, clock)) events.emit({ type: 'crash', target: 'traffic', speed: closing, id });
      }
      if (!patrolRoad) encounters.step(spec, hit?.car ?? car, traffic.vehicles, hit?.contacts ?? [], dt);
      if (hit?.pitted !== undefined) events.emit({ type: 'pit', target: 'traffic', id: hit.pitted });
      if (hit && hit.impact > 0) crash = Math.max(crash, hit.impact);
      return hit;
    },
    autopilotLimit: (car, style, lane) => traffic.limit(car, style, lane),
    autopilotPass(car, style, dt) {
      push = style.push;
      const plan = overtaker.plan(playerOn(car, body), traffic.others.length > 0 ? traffic.vehicles.concat(traffic.others) : traffic.vehicles, style, dt);
      if (overtaker.began !== 0) events.emit({ type: 'overtake', side: overtaker.began });
      return plan;
    },
    reset(car) {
      overtaker.reset();
      townContacts = createContactLog();
      traffic.clearAround(car);
      encounters.reset();
    },
    takeOver() {
      overtaker.reset();
      encounters.forgetPasses();
    },
    headroom: (x, z) => headroom(shown, x, z),
    openView: (x0, z0, x1, z1) => roomBehind(shown, x0, z0, x1, z1),
    vehicles: () => shown,
    spinnable: () => pitTargets(shown),
    mapMarkers: () => shown.map(({ s, u, dir }) => ({ s, u, dir, kind: 'traffic' })),
  };

  if (import.meta.env.DEV) {
    // For arranging scenes from the console: `coastlineTraffic.place([...])`.
    const random = createRandom(7);
    Object.assign(window, {
      coastlineTraffic: {
        sim: traffic,
        fleet,
        place: (list: Array<{ kind: number; s: number; dir?: 1 | -1; u?: number; v?: number; paint?: number }>) =>
          traffic.place(list.map((item, i) => {
            const base = createVehicle(i + 1, item.dir ?? 1, item.s, random, [], item.kind);
            return { ...base, u: item.u ?? base.u, v: item.v ?? 0, cruise: item.v ?? 0.01, paint: item.paint ?? base.paint };
          }), true),
      },
    });
  }

  return feature;
};
