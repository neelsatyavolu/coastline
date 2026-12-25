/**
 * People on foot as a feature: keeps the people near the player alive, steps
 * them against every car on the road, draws them as simple instanced figures,
 * and reports each one the player forces to jump as a `person` crash.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { speedOf } from '../car/physics';
import { bodyAhead, type CarSpec } from '../car/catalog/types';
import type { Feature, FeatureFactory } from '../game/feature';
import { headingOf, worldX, halfLength, halfWidth, type Vehicle } from '../traffic/sim/state';
import { lateralX, roadHeading, toRoadCoords } from '../world/road';
import { surfaceHeight } from '../world/terrain';
import { UNIT_SIZE, worldHeading } from './driver';
import { findPolice } from './feature';
import { CELL, leapPose, peopleInCell, stepPeople, type Mover, type Walker } from './people';

const AHEAD = 700;
const BEHIND = 250;
const CAPACITY = 96;
const CLOTHES = [0xb8442f, 0x2f5d8a, 0xe2d6b8, 0x3d6b45, 0x23262b, 0xd9a23a, 0x8a4f7d, 0xf0f0ec, 0x5a6470, 0x9c2f2f, 0x2e7f86, 0x6d5a3e];

function figure(): { torso: THREE.BufferGeometry; rest: THREE.BufferGeometry } {
  const paint = (geometry: THREE.BufferGeometry, colour: number): THREE.BufferGeometry => {
    const c = new THREE.Color(colour);
    const count = geometry.attributes.position!.count;
    const data = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) data.set([c.r, c.g, c.b], i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
    return geometry.toNonIndexed();
  };
  const torso = new THREE.CapsuleGeometry(0.2, 0.42, 4, 8).translate(0, 1.2, 0);
  const head = paint(new THREE.SphereGeometry(0.12, 10, 8).translate(0, 1.64, 0), 0xc99b78);
  const legL = paint(new THREE.BoxGeometry(0.13, 0.82, 0.16).translate(-0.09, 0.41, 0), 0x2a2d33);
  const legR = paint(new THREE.BoxGeometry(0.13, 0.82, 0.16).translate(0.09, 0.41, 0), 0x2a2d33);
  const rest = mergeGeometries([head, legL, legR])!;
  return { torso: torso.toNonIndexed(), rest };
}

export const moverOf = (car: Vehicle): Mover => ({
  x: worldX(car), z: -car.s, heading: headingOf(car), speed: Math.abs(car.v), halfLength: halfLength(car), halfWidth: halfWidth(car), player: false,
});

export const createPeopleFeature: FeatureFactory = async ({ events, features }) => {
  const shapes = figure();
  const torsoMaterial = new THREE.MeshStandardMaterial({ roughness: 0.85 });
  const restMaterial = new THREE.MeshStandardMaterial({ roughness: 0.8, vertexColors: true });
  const torsos = new THREE.InstancedMesh(shapes.torso, torsoMaterial, CAPACITY);
  const rests = new THREE.InstancedMesh(shapes.rest, restMaterial, CAPACITY);
  for (const mesh of [torsos, rests]) {
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
  }
  const group = new THREE.Group();
  group.name = 'people';
  group.add(torsos, rests);
  const live = new Map<number, Walker[]>();
  // Police cars are added from `police.units` below, with their real sizes.
  const vehicles = (): readonly Vehicle[] =>
    features?.flatMap((f) => ('police' in f ? [] : f.vehicles?.() ?? [])) ?? [];
  const police = features ? findPolice(features) : null;
  const matrix = new THREE.Matrix4();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const quaternion = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3(1, 1, 1);
  const colour = new THREE.Color();
  /** The player's car figures, as the physics last reported them. */
  let spec: CarSpec | null = null;

  const feature: Feature = {
    group,
    update(frame) {
      const { s } = toRoadCoords(frame.car.x, frame.car.z);
      const first = Math.floor((s - BEHIND) / CELL);
      const last = Math.floor((s + AHEAD) / CELL);
      for (const cell of [...live.keys()]) if (cell < first || cell > last) live.delete(cell);
      for (let cell = first; cell <= last; cell++) if (!live.has(cell)) live.set(cell, peopleInCell(cell));

      if (frame.dt > 0) {
        const ahead = spec ? bodyAhead(spec) : 0;
        const movers: Mover[] = [{
          x: frame.car.x + Math.sin(frame.car.heading) * ahead, z: frame.car.z - Math.cos(frame.car.heading) * ahead,
          heading: frame.car.heading, speed: speedOf(frame.car), halfLength: spec?.halfLength ?? 2.32, halfWidth: spec?.halfWidth ?? 1.02, player: true,
        }];
        for (const car of vehicles()) if (Math.abs(car.s - s) < AHEAD + 100) movers.push(moverOf(car));
        for (const unit of police?.units ?? []) {
          const size = UNIT_SIZE[unit.kind];
          movers.push({ x: lateralX(unit.s, unit.u), z: -unit.s, heading: worldHeading(unit), speed: Math.abs(unit.v), halfLength: size.halfLength, halfWidth: size.halfWidth, player: false });
        }
        for (const [cell, walkers] of live) {
          const step = stepPeople(walkers, movers, Math.min(frame.dt, 0.05));
          live.set(cell, [...step.walkers]);
          for (let i = 0; i < step.forced.length; i++) events.emit({ type: 'crash', target: 'person', speed: movers[0]!.speed });
        }
      }

      let n = 0;
      for (const walkers of live.values()) {
        for (const w of walkers) {
          if (n >= CAPACITY) break;
          const pose = leapPose(w);
          const road = roadHeading(pose.s);
          const facing = w.mode === 'cross' || w.mode === 'wait'
            ? road + (w.way > 0 ? Math.PI / 2 : -Math.PI / 2)
            : road + (w.way > 0 ? 0 : Math.PI);
          const walking = w.mode === 'walk' || w.mode === 'cross';
          const bob = walking ? Math.abs(Math.sin(frame.time * 7 + w.id)) * 0.05 : 0;
          const lean = w.mode === 'leap' ? Math.sign(w.to.u - w.from.u) * 0.9 : 0;
          const crouch = w.mode === 'shaken' ? 0.6 : 1;
          position.set(lateralX(pose.s, pose.u), surfaceHeight(pose.s, pose.u) + pose.lift + bob, frame.originS - pose.s);
          quaternion.setFromEuler(euler.set(0, -facing, lean, 'YXZ'));
          matrix.compose(position, quaternion, scale.set(1, crouch, 1));
          torsos.setMatrixAt(n, matrix);
          rests.setMatrixAt(n, matrix);
          torsos.setColorAt(n, colour.set(CLOTHES[w.look % CLOTHES.length]!));
          n++;
        }
      }
      torsos.count = rests.count = n;
      torsos.instanceMatrix.needsUpdate = rests.instanceMatrix.needsUpdate = true;
      if (torsos.instanceColor) torsos.instanceColor.needsUpdate = true;
    },
    collide(_car, _dt, own) {
      spec = own;
      return null;
    },
    reset() {
      live.clear();
    },
  };
  if (import.meta.env.DEV) {
    // From the console: `coastlinePeople.near()` lists everyone on foot near the car.
    Object.assign(window, { coastlinePeople: { near: () => [...live.values()].flat() } });
  }
  return feature;
};
