import * as THREE from 'three';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', async (real) => ({ ...await real<object>(), patrolRoad: true, patrolWorld: 'town' }));

import { createCameraRig, type OpenView } from '../src/camera/rig';
import type { CarModel } from '../src/car/carModel';
import { spawn } from '../src/car/physics';

const car = { ...spawn(0), x: 10, z: -50, heading: 0, vf: 0 };
const root = new THREE.Group();
const model = { root, look: { chase: { distance: 6, height: 1.8 }, mounts: {} } } as unknown as CarModel;
const suspect = { x: 10, z: -57, held: true };
const rig = createCameraRig(1.6);
const run = (seconds: number, now = car, open?: OpenView) => { for (let t = 0; t < seconds; t += 1 / 60) rig.update(now, model, 0, 1 / 60, undefined, open); };
/** How far round the player's car the camera is from right behind it, radians. */
const round = () => Math.atan2(rig.camera.position.x - 10, rig.camera.position.z + 53.5);

beforeEach(() => {
  root.position.set(10, 100, -50);
  rig.subject = null;
  rig.snap();
  run(1);
});

it('swings round the two cars once the suspect is held', () => {
  expect(Math.abs(round())).toBeLessThan(0.01);
  rig.subject = suspect;
  run(4);
  expect(Math.abs(round())).toBeGreaterThan(0.6);
});

it('goes back behind the car as soon as the driver sets off', () => {
  const before = rig.camera.position.clone();
  rig.subject = suspect;
  run(4);
  run(1.5, { ...car, throttle: 1 });
  expect(rig.camera.position.distanceTo(before)).toBeLessThan(0.1);
});

it('does not turn away while the car still rolls, or for a suspect far off', () => {
  rig.subject = suspect;
  run(3, { ...car, vf: 5 });
  expect(Math.abs(round())).toBeLessThan(0.01);
  rig.subject = { x: 10, z: -90, held: true };
  run(3);
  expect(Math.abs(round())).toBeLessThan(0.01);
});

it('goes round by the side with room', () => {
  for (const wall of [-1, 1]) {
    rig.snap();
    run(0.1);
    rig.subject = suspect;
    run(4, car, (_x0, _z0, x1) => (Math.sign(x1 - 10) === wall && Math.abs(x1 - 10) > 1 ? 0.2 : 1));
    expect(Math.sign(round())).toBe(-wall);
    rig.subject = null;
  }
});

it('rises to see a chased car close ahead over the roof, not one beside', () => {
  const low = rig.camera.position.y;
  rig.subject = { ...suspect, held: false };
  run(3, { ...car, vf: 20 });
  expect(rig.camera.position.y - low).toBeGreaterThan(0.8);
  rig.subject = { x: 13, z: -50, held: false };
  run(4, { ...car, vf: 20 });
  expect(rig.camera.position.y - low).toBeLessThan(0.1);
});

it('does not lurch towards the next suspect when a call comes in', () => {
  rig.subject = suspect;
  run(5);
  let last = rig.camera.position.clone(), most = 0;
  rig.subject = { x: 600, z: -900, held: false };
  for (let i = 0; i < 120; i++) {
    run(1 / 61);
    most = Math.max(most, rig.camera.position.distanceTo(last));
    last = rig.camera.position.clone();
  }
  expect(most).toBeLessThan(1);
});

it('is over once the driver has left', () => {
  rig.subject = suspect;
  run(4);
  root.position.z = -36;
  run(4, { ...car, z: -36 });
  expect(Math.abs(rig.camera.position.x - 10)).toBeLessThan(0.1);
});

it('stops turning short of a wall rather than being pushed in close', () => {
  rig.subject = suspect;
  // Walls along both sides, with room only for part of the way round.
  const walled: OpenView = (_x0, _z0, x1) => (Math.abs(x1 - 10) > 4 ? 0.3 : 1);
  let nearest = Infinity, widest = 0;
  // Long enough for it to swing back past where it began and out the other way.
  for (let i = 0; i < 200; i++) {
    run(0.1, car, walled);
    widest = Math.max(widest, Math.abs(round()));
    nearest = Math.min(nearest, Math.hypot(rig.camera.position.x - 10, rig.camera.position.z + 53.5));
  }
  expect(widest).toBeGreaterThan(0.15);
  expect(nearest).toBeGreaterThan(6);
});

it('eases back from where a wall had stopped it when the driver sets off', () => {
  rig.subject = suspect;
  const walled: OpenView = (_x0, _z0, x1) => (Math.abs(x1 - 10) > 3 ? 0.3 : 1);
  run(5, car, walled);
  let was = round(), most = 0;
  for (let i = 0; i < 60; i++) {
    run(1 / 60, { ...car, throttle: 1 }, walled);
    most = Math.max(most, Math.abs(round() - was));
    was = round();
  }
  expect(most).toBeLessThan(0.05);
  expect(Math.abs(was)).toBeLessThan(0.05);
});
