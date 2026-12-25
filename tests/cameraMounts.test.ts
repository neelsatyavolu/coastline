import { readFileSync } from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { createCameraRig } from '../src/camera/rig';
import { landLimit } from '../src/car/barriers';
import { CARS, POLICE_CARS } from '../src/car/catalog';
import type { CarEntry } from '../src/car/catalog/types';
import type { CarModel } from '../src/car/carModel';
import { summariseGlb, type GlbSummary } from '../src/car/modelContract';
import { spawn } from '../src/car/physics';
import { barrierSea } from '../src/world/lanes';
import { roadHeading, toRoadCoords } from '../src/world/road';

const ROOT = path.resolve(import.meta.dirname, '..');
const modelFile = (entry: CarEntry): string => path.join(ROOT, 'public/assets', entry.look.model);

/** Every vertex of the `body` and `overhead` meshes, in the car's frame. */
async function bodyPoints(entry: CarEntry): Promise<Float32Array> {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.readBinary(new Uint8Array(readFileSync(modelFile(entry))));
  const points: number[] = [];
  const e = [0, 0, 0];
  const v = new THREE.Vector3();
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    let owner = node;
    // meshopt can move a node's mesh into an unnamed child.
    if (!owner.getName() && owner.getParentNode()) owner = owner.getParentNode()!;
    if (!mesh || !['body', 'overhead'].includes(owner.getName())) continue;
    const world = new THREE.Matrix4().fromArray(node.getWorldMatrix());
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION')!;
      for (let i = 0; i < position.getCount(); i++) {
        position.getElement(i, e);
        v.set(e[0]!, e[1]!, e[2]!).applyMatrix4(world);
        points.push(v.x, v.y, v.z);
      }
    }
  }
  return Float32Array.from(points);
}

/** The highest body point within `reach` of (x, z) across the ground. */
function heightAt(points: Float32Array, x: number, z: number, reach = 0.12): number {
  let top = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    if (Math.abs(points[i]! - x) < reach && Math.abs(points[i + 2]! - z) < reach) top = Math.max(top, points[i + 1]!);
  }
  return top;
}

/** Enough of a car model for the camera rig: a root placed where the car is. */
function fakeModel(entry: CarEntry): CarModel {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  return { root, body, look: entry.look } as unknown as CarModel;
}

const RIGHT_HAND_DRIVE = new Set(['supra', '765lt']);
/** One seat behind the other, the driver's in the middle. */
const CENTRE_SEAT = new Set(['czinger', 'rb19']);

describe.each([...CARS, ...POLICE_CARS].map((entry) => [entry.spec.id, entry] as const))('the %s cameras', (_id, entry) => {
  const { mounts } = entry.look;
  let glb: GlbSummary;
  let points: Float32Array;
  beforeAll(async () => {
    glb = summariseGlb(new Uint8Array(readFileSync(modelFile(entry))));
    points = await bodyPoints(entry);
  });

  it('put the cockpit eye in the driver’s seat, left of the middle unless the car is right-hand drive or centre-seat', () => {
    const [x, y] = mounts.cockpit.eye;
    if (CENTRE_SEAT.has(entry.spec.id)) expect(Math.abs(x)).toBeLessThan(0.05);
    else expect(x * (RIGHT_HAND_DRIVE.has(entry.spec.id) ? -1 : 1)).toBeLessThan(0);
    expect(y).toBeGreaterThan(0.75);
    expect(y).toBeLessThan(glb.box.max[1]);
  });

  it('put the bonnet eye above the bonnet', () => {
    const [x, y, z] = mounts.hood.eye;
    const bonnet = heightAt(points, x, z);
    expect(bonnet, 'there is bodywork under it').toBeGreaterThan(0.5);
    expect(y - bonnet).toBeGreaterThan(0.04);
  });

  it('put the bumper eye ahead of the body', () => {
    expect(mounts.bumper.eye[2]).toBeLessThan(glb.box.min[2]);
  });

  it('put the wheel eye outside the body, even at its closest', () => {
    // The wheel camera picks its distance out (camera/wheelMount.ts); 1.34 m is the closest.
    expect(Math.min(mounts.wheel.eye[0], 1.34)).toBeGreaterThan(glb.box.max[0]);
  });

  it('keep the wheel camera inside the barriers with the car against either one', () => {
    const rig = createCameraRig(16 / 9);
    rig.setCar(entry);
    rig.view = 'wheel';
    const model = fakeModel(entry);
    for (const s of [900, 2400, 5150]) {
      for (const turn of [0, Math.PI, 0.3, -0.3]) {
        for (const side of [1, -1]) {
          const reach = entry.spec.halfWidth + 0.02;
          const u = side > 0 ? barrierSea(s) - reach : landLimit(s) + reach;
          const car = { ...spawn(s, u), heading: roadHeading(s) + turn };
          model.root.position.set(car.x, 0, car.z);
          model.root.rotation.set(0, -car.heading, 0);
          model.root.updateMatrixWorld(true);
          for (let i = 0; i < 4; i++) rig.update(car, model, 0, 1 / 60);
          const lens = toRoadCoords(rig.camera.position.x, rig.camera.position.z);
          const where = `s ${s}, turn ${turn.toFixed(2)}, side ${side}`;
          expect(lens.u, where).toBeLessThan(barrierSea(lens.s));
          expect(lens.u, where).toBeGreaterThan(landLimit(lens.s));
        }
      }
    }
  });
});
