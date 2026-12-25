/** The camera views: two chase, three on board, a wheel view and a director. */
import * as THREE from 'three';
import { speedOf, type CarState } from '../car/physics';
import type { CarModel } from '../car/carModel';
import type { CarEntry, CarLook, Mounted } from '../car/catalog/types';
import { clamp, damp, smoothstep, wrapAngle } from '../core/math';
import { barrierSea, narrow, sceneX } from '../world/lanes';
import { lateralX, roadHeading, toRoadCoords } from '../world/road';
import { terrainHeight } from '../world/terrain';
import { patrolRoad } from '../world/roadProfile';
import { inTunnel } from '../world/tunnels';
import { landLimit } from '../car/barriers';
import { wheelCameraOffset } from './wheelMount';

export const VIEWS = [
  { id: 'chase', name: 'Chase' },
  { id: 'far', name: 'Wide chase' },
  { id: 'cockpit', name: 'Cockpit' },
  { id: 'hood', name: 'Bonnet' },
  { id: 'bumper', name: 'Front splitter' },
  { id: 'wheel', name: 'Wheel' },
  { id: 'cinema', name: 'Cinematic' },
] as const;

export type View = (typeof VIEWS)[number]['id'];

export type Headroom = (x: number, z: number) => number;
/** The share of the way from one world point to another before a wall. */
export type OpenView = (x0: number, z0: number, x1: number, z1: number) => number;

/** How much higher the chase camera goes as a wall behind pushes it in, m. */
const CLOSE_LIFT = 2.6;

export interface CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  view: View;
  /** The car being chased, in world coordinates: kept in sight over the player's roof, and once `held`, shown together with it. */
  subject: { readonly x: number; readonly z: number; readonly held: boolean } | null;
  /** Which side of the car the wheel camera is currently mounted on (-1 left, 1 right). */
  readonly wheelSide: -1 | 1;
  /** True on frames where the camera jumped (view switch, reset, cinema cut) so audio suppresses Doppler spikes. */
  readonly cut: boolean;
  /** The car the cameras are fixed to: its mounts and chase distance. */
  setCar(entry: CarEntry): void;
  /** Mouse drag in radians. */
  look(yaw: number, pitch: number): void;
  zoom(steps: number): void;
  /** `headroom` says how high a lens at a world point must be to clear the traffic, `openView` where walls stand in its way. */
  update(car: CarState, model: CarModel, originS: number, dt: number, headroom?: Headroom, openView?: OpenView): void;
  shift(dz: number): void;
  /** Forget smoothing, e.g. after a reset. */
  snap(): void;
  /** Jolts the camera for a collision at this closing speed in m/s. */
  impact(speed: number): void;
  /** The self-driving car has begun a pass to this side (1 towards the sea): the director may cut to it. */
  pass(side: -1 | 1): void;
}

/** The views fixed to the car; where each sits comes from the car's look. */
const MOUNTED = new Set<View>(['cockpit', 'hood', 'bumper', 'wheel']);
/** The wide chase, relative to the car's own chase distance and height. */
const FAR = { distance: 10.5 / 5.9, height: 3.1 / 1.72 };

/** The shot of an arrest: how far round it swings, radians, how fast, and how near the two cars must be, m. */
const ARREST = { swing: 1.25, pace: 0.3, near: 12, wider: 0.35, higher: 0.7, turn: 0.6 };

/** How much higher the chase camera goes with the chased car close ahead, m, and from how far off. */
const OVER_ROOF = { lift: 1.1, near: 9, far: 20 };

const SHOT_SECONDS = 6.5;
const SHOTS = ['roadside', 'orbit', 'crane', 'lead', 'drone', 'rear', 'tracking', 'sea', 'nose'] as const;
/** Shots from off the road or high above it, which a tunnel's rock would block. */
const OUTSIDE = new Set<string>(['roadside', 'crane', 'drone', 'sea']);
const PASS_SECONDS = 5;
/** A shot runs at least this long before a pass may cut it short. */
const MIN_SHOT = 2.5;

export function createCameraRig(aspect: number): CameraRig {
  const camera = new THREE.PerspectiveCamera(62, aspect, 0.08, 16000);
  const position = new THREE.Vector3();
  const target = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const roadside = new THREE.Vector3();
  let view: View = 'chase';
  let followYaw = 0;
  let orbitYaw = 0;
  let orbitPitch = 0;
  let idle = 99;
  let distance = 1;
  let settled = false;
  let shot = 0;
  let shotTime = SHOT_SECONDS;
  let time = 0;
  let roadsideS = 0;
  /** The side of a pass being filmed, else 0 while the usual shots run. */
  let passSide: -1 | 0 | 1 = 0;
  let wheelSide: 1 | -1 = 1;
  let cut = false;
  /** A cut asked for between frames, reported on the next one. */
  let cutPending = false;
  let kick = 0;
  let lift = 0;
  let clearance: Headroom | undefined;
  let sight: OpenView | undefined;
  /** Share of its distance the chase camera has, less than 1 with a wall behind the car. */
  let room = 1;
  let look: CarLook | null = null;
  let subject: CameraRig['subject'] = null;
  /** The car last shown as caught, kept while the shot eases back from it. */
  let caught: CameraRig['subject'] = null;
  /** How far the arrest shot has taken over, 0..1, for how long, and which way round it goes. */
  let arrest = 0;
  let arrestTime = 0;
  let arrestSide: 1 | -1 = 1;
  /** How far round the arrest shot has turned, rad. */
  let turned = 0;
  /** Extra height to see the chased car over the player's own, m. */
  let over = 0;
  const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  /** Keeps free cameras out of the hillside. */
  const aboveGround = (v: THREE.Vector3, originS: number, clearance: number): void => {
    const { s, u } = toRoadCoords(v.x, v.z - originS);
    v.y = Math.max(v.y, terrainHeight(s, narrow(s, u)) + clearance, 0.8);
  };

  /** Cranes the free cameras up and over a vehicle instead of through it. */
  const overTraffic = (v: THREE.Vector3, originS: number, road: number, dt: number): void => {
    const need = Math.max(0, road + (clearance?.(v.x, v.z - originS) ?? 0) - v.y);
    lift = settled ? damp(lift, need, need > lift ? 16 : 2.5, dt) : need;
    v.y += lift;
  };

  /** The height needed to see a car over the roof: most when it is right ahead, none beside or behind. */
  const overRoof = (car: CarState, other: { readonly x: number; readonly z: number }): number => {
    const x = other.x - car.x, z = other.z - car.z;
    const gap = Math.hypot(x, z) || 1;
    const ahead = (x * Math.sin(car.heading) - z * Math.cos(car.heading)) / gap;
    return OVER_ROOF.lift * smoothstep(0.75, 0.95, ahead) * (1 - smoothstep(OVER_ROOF.near, OVER_ROOF.far, gap));
  };

  /** Eases the chase camera round the two stopped cars, and straight back as soon as the driver sets off. */
  const filmArrest = (car: CarState, at: THREE.Vector3, originS: number, dt: number, back: number): void => {
    const on = !!subject?.held && !calm && speedOf(car) < 2 && car.throttle < 0.1
      && Math.hypot(subject.x - car.x, subject.z - car.z) < ARREST.near;
    if (!settled) arrest = over = 0;
    over = damp(over, subject && !subject.held ? overRoof(car, subject) : 0, 2.5, dt);
    if (on) caught = subject;
    const reach = back * distance * 1.4;
    /** How much of the view is clear from this far round. */
    const open = (round: number): number => sight?.(at.x, at.z - originS,
      at.x - Math.sin(followYaw + round) * reach, at.z - originS + Math.cos(followYaw + round) * reach) ?? 1;
    if (on && arrest < 0.01) {
      arrestTime = 0;
      // Towards whichever side has more room.
      arrestSide = open(-1) > open(1) ? -1 : 1;
    }
    arrest = damp(arrest, on ? 1 : 0, on ? 1.1 : 3.5, dt);
    arrestTime += dt;
    const next = arrestSide * Math.sin(arrestTime * ARREST.pace) * ARREST.swing * arrest;
    // It stops short of a wall, which would push it in close.
    if (!on) turned = settled ? damp(turned, 0, 3.5, dt) : 0;
    else if (open(turned + Math.sign(next - turned) * 0.12) > 0.85) turned += clamp(next - turned, -ARREST.turn * dt, ARREST.turn * dt);
  };

  const chase = (car: CarState, model: CarModel, originS: number, dt: number, back: number, up: number): void => {
    const speed = speedOf(car);
    // Lean towards the direction of travel, so drifts show the car's flank.
    const travel = car.vf > 3 ? car.heading + Math.atan2(car.vr, car.vf) * 0.55 : car.heading;
    followYaw = settled ? followYaw + wrapAngle(travel - followYaw) * (1 - Math.exp(-7.5 * dt)) : travel;
    const car3 = model.root.position;
    filmArrest(car, car3, originS, dt, back);
    const yaw = followYaw + orbitYaw + turned;
    const reach = back * distance * (1 + smoothstep(15, 80, speed) * 0.07 + ARREST.wider * arrest);
    const lift = up * distance + Math.sin(orbitPitch) * reach + ARREST.higher * arrest + over;
    const flat = Math.cos(orbitPitch) * reach;
    // Half way to the other car once the arrest is being shown.
    const midX = caught ? (caught.x - car3.x) * 0.5 * arrest : 0;
    const midZ = caught ? (caught.z + originS - car3.z) * 0.5 * arrest : 0;
    const ahead = 2.6 * (1 - arrest);
    eye.set(car3.x + midX - Math.sin(yaw) * flat, car3.y + lift, car3.z + midZ + Math.cos(yaw) * flat);
    aim.set(car3.x + midX + Math.sin(yaw) * ahead, car3.y + 0.92, car3.z + midZ - Math.cos(yaw) * ahead);
    const open = sight?.(car3.x, car3.z - originS, eye.x, eye.z - originS) ?? 1;
    room = !settled || open < room ? open : damp(room, open, 3, dt);
    if (room < 0.999) {
      eye.x = car3.x + (eye.x - car3.x) * room;
      eye.z = car3.z + (eye.z - car3.z) * room;
      eye.y += (1 - room) * CLOSE_LIFT;
    }
    aboveGround(eye, originS, 0.45);
    overTraffic(eye, originS, car3.y, dt);
    if (!settled) {
      position.copy(eye);
      target.copy(aim);
    } else {
      // Horizontal position tracks tightly; height floats a little.
      position.x = eye.x;
      position.z = eye.z;
      position.y = damp(position.y, eye.y, 9, dt);
      target.set(aim.x, damp(target.y, aim.y, 14, dt), aim.z);
    }
    camera.position.copy(position);
    camera.lookAt(target);
    camera.fov = 55 + smoothstep(8, 82, speed) * 19;
  };

  const mounted = (car: CarState, model: CarModel, originS: number, mount: Mounted): void => {
    const g = view === 'cockpit' ? 1 : 0;
    // The driver's head sways against acceleration.
    eye.set(
      mount.eye[0] - clamp(car.accelRight * 0.0011, -0.025, 0.025) * g,
      mount.eye[1],
      mount.eye[2] + clamp(car.accelForward * 0.0016, -0.03, 0.03) * g,
    );
    aim.set(...mount.aim);
    if (view === 'wheel' && !patrolRoad) {
      const { s, u } = toRoadCoords(car.x, car.z);
      const relative = car.heading - roadHeading(s);
      const facing = Math.cos(relative) >= 0 ? 1 : -1;
      // Where the car's centre line is level with the camera, behind the middle.
      const level = u - mount.eye[2] * Math.sin(relative);
      const toSea = barrierSea(s) - level;
      const toLand = landLimit(s) - level;
      const offset = wheelCameraOffset(wheelSide, facing > 0 ? toSea : -toLand, facing > 0 ? toLand : -toSea);
      wheelSide = offset.side;
      eye.x = offset.side * offset.x;
      aim.x *= offset.side;
    }
    const yaw = orbitYaw + (view === 'cockpit' ? -car.steerAngle * 0.22 : 0);
    aim.sub(eye).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -yaw);
    aim.y += Math.sin(-orbitPitch) * 3;
    aim.add(eye);
    model.body.updateWorldMatrix(true, false);
    camera.position.copy(eye).applyMatrix4(model.body.matrixWorld);
    if (view === 'wheel' && !patrolRoad) {
      // A car sideways to the road can still swing the lens past a barrier.
      const { s, u } = toRoadCoords(camera.position.x, camera.position.z - originS);
      const inside = clamp(u, landLimit(s) + 0.15, barrierSea(s) - 0.15);
      if (inside !== u) camera.position.x = lateralX(s, inside);
    }
    camera.up.set(0, 1, 0).transformDirection(model.body.matrixWorld);
    camera.lookAt(aim.applyMatrix4(model.body.matrixWorld));
    camera.up.set(0, 1, 0);
    camera.fov = mount.fov + smoothstep(10, 82, speedOf(car)) * 7;
  };

  const cinema = (car: CarState, model: CarModel, originS: number, dt: number): void => {
    shotTime += dt;
    const here = toRoadCoords(car.x, car.z).s;
    const passed = passSide === 0 && SHOTS[shot] === 'roadside' && here > roadsideS + 45;
    const covered = (ahead: number): boolean => inTunnel(here) || inTunnel(here + ahead);
    const blocked = passSide === 0 && OUTSIDE.has(SHOTS[shot]!) && covered(25);
    if (shotTime >= (passSide === 0 ? SHOT_SECONDS : PASS_SECONDS) || passed || blocked || !settled) {
      if (settled) {
        if (passSide === 0) shot = (shot + 1) % SHOTS.length;
        passSide = 0;
        cut = true;
      }
      for (let tries = 0; tries < SHOTS.length && OUTSIDE.has(SHOTS[shot]!) && covered(160); tries++) {
        shot = (shot + 1) % SHOTS.length;
      }
      shotTime = 0;
      roadsideS = here + clamp(speedOf(car) * 2.4, 22, 110);
      const u = shot % 2 ? 6.1 : -7;
      if (patrolRoad) {
        roadside.set(car.x + 14 * Math.sin(car.heading) + 5 * Math.cos(car.heading), model.root.position.y + 1.15,
          car.z - 14 * Math.cos(car.heading) + 5 * Math.sin(car.heading));
      } else roadside.set(sceneX(roadsideS, u), terrainHeight(roadsideS, u) + 1.15, -roadsideS);
    }
    const p = model.root.position;
    const sin = Math.sin(car.heading);
    const cos = Math.cos(car.heading);
    const place = (forward: number, right: number, up: number): void => {
      eye.set(p.x + sin * forward + cos * right, p.y + up, p.z - cos * forward + sin * right);
    };
    // A place in road terms: metres ahead of the car and across the narrow road (negative is inland).
    const placeRoad = (ahead: number, u: number, up: number): void => {
      if (patrolRoad) return place(ahead, u, up);
      eye.set(sceneX(here + ahead, u), p.y + up, originS - here - ahead);
    };
    const t = shotTime / (passSide === 0 ? SHOT_SECONDS : PASS_SECONDS);
    let fov = 45;
    aim.copy(p).y += 0.7;
    switch (passSide === 0 ? SHOTS[shot]! : 'pass') {
      case 'pass':
        // Low behind the far corner, looking up the road past the car at what it is passing.
        place(-7.2 + t * 2.2, -passSide * (2.3 - t * 0.9), 1.05 + t * 0.25);
        aim.set(p.x + sin * 7, p.y + 0.8, p.z - cos * 7);
        fov = 50;
        break;
      case 'crane':
        // Rises from beyond the sea rail as the car comes by, the cliffs behind it.
        placeRoad(30 - t * 34, 8.8, 2.2 + t * 7.5);
        fov = 34;
        break;
      case 'rear':
        // Sweeps low across the tail.
        place(-8.6 + t * 1.4, 2 - t * 4, 0.85 + t * 0.4);
        aim.set(p.x + sin * 4, p.y + 0.75, p.z - cos * 4);
        fov = 48;
        break;
      case 'nose':
        // Low off the seaward front corner.
        place(6.4 - t * 1.4, 2.5 - t * 0.7, 0.55);
        fov = 38;
        break;
      case 'roadside':
        eye.set(roadside.x, roadside.y, roadside.z + originS);
        fov = clamp(900 / (eye.distanceTo(p) + 12), 16, 55);
        break;
      case 'orbit': {
        // Swings round the inland side, so the sea is behind the car.
        const angle = roadHeading(here) + 3.55 + t * 1.9;
        eye.set(p.x + Math.sin(angle) * 6.4, p.y + 1.25 + t * 0.6, p.z - Math.cos(angle) * 6.4);
        fov = 42;
        break;
      }
      case 'lead':
        place(8.5 - t * 2, -2.6 + t * 1.4, 0.75);
        fov = 40;
        break;
      case 'drone':
        placeRoad(-17 + t * 7, -7.2 + t * 2.4, 7.5 - t * 2.5);
        fov = 48;
        break;
      case 'tracking':
        place(1.4 - t * 2.4, -4.4, 0.62);
        fov = 44;
        break;
      case 'sea':
        // Tracks past on the inland shoulder, looking out to sea.
        placeRoad(15 - t * 26, -7.3, 2.7);
        fov = 36;
        break;
    }
    aboveGround(eye, originS, 0.5);
    overTraffic(eye, originS, p.y, dt);
    camera.position.copy(eye);
    camera.lookAt(aim);
    camera.fov = fov;
  };

  return {
    camera,
    get view() { return view; },
    get subject() { return subject; },
    set subject(next) { subject = next; },
    get wheelSide() { return wheelSide; },
    get cut() { return cut; },
    set view(next: View) {
      view = next;
      settled = false;
      cut = true;
      orbitYaw = orbitPitch = 0;
      shotTime = SHOT_SECONDS;
      passSide = 0;
      wheelSide = 1;
    },
    setCar(entry) {
      look = entry.look;
      settled = false;
      cut = true;
    },
    look(yaw, pitch) {
      orbitYaw = wrapAngle(orbitYaw + yaw);
      orbitPitch = clamp(orbitPitch + pitch, -0.25, 1.1);
      idle = 0;
    },
    zoom(steps) {
      distance = clamp(distance * Math.pow(1.1, steps), 0.7, 2.4);
    },
    update(car, model, originS, dt, headroom, openView) {
      cut = !settled || cutPending;
      cutPending = false;
      clearance = headroom;
      sight = openView;
      time += dt;
      idle += dt;
      // Drift back to the default angle after the mouse is let go.
      if (idle > 2.5) {
        orbitYaw = damp(orbitYaw, 0, 2.4, dt);
        orbitPitch = damp(orbitPitch, 0, 2.4, dt);
      }
      const { mounts, chase: behind } = look ?? model.look;
      const mount = MOUNTED.has(view) ? mounts[view as keyof CarLook['mounts']] : undefined;
      if (mount) mounted(car, model, originS, mount);
      else if (view === 'cinema') cinema(car, model, originS, dt);
      else {
        const { distance, height } = behind;
        chase(car, model, originS, dt, distance * (view === 'far' ? FAR.distance : 1), height * (view === 'far' ? FAR.height : 1));
      }
      settled = true;
      // A fine high-speed tremor, stronger nearer the road.
      const shake = smoothstep(30, 85, speedOf(car)) * (view === 'cinema' ? 0 : mount ? 0.006 : 0.012);
      camera.position.x += Math.sin(time * 57.3) * Math.sin(time * 13.7) * shake;
      camera.position.y += Math.sin(time * 71.9 + 1) * Math.sin(time * 9.1) * shake;
      if (kick > 0.002) {
        const weight = view === 'cinema' ? 0.35 : 1;
        const reach = kick * weight * (mount ? 0.045 : 0.17);
        camera.position.x += Math.sin(time * 83) * reach;
        camera.position.y += Math.sin(time * 61 + 2) * reach * 0.7;
        camera.rotateZ(Math.sin(time * 47 + 1) * kick * weight * 0.022);
        camera.fov += kick * weight * 5;
        kick *= Math.exp(-6 * dt);
      }
      // Tall screens widen the lens so the car still fits across.
      if (camera.aspect < 1) camera.fov = Math.min(96, camera.fov * (1 + (1 - camera.aspect) * 0.75));
      camera.updateProjectionMatrix();
    },
    shift(dz) {
      position.z += dz;
      target.z += dz;
    },
    snap() {
      settled = false;
      cut = true;
      kick = 0;
    },
    impact(speed) {
      if (!calm) kick = Math.max(kick, clamp(speed / 16, 0.12, 1));
    },
    pass(side) {
      if (view !== 'cinema' || passSide !== 0 || shotTime < MIN_SHOT) return;
      passSide = side;
      shotTime = 0;
      cutPending = true;
    },
  };
}
