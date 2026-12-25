import * as THREE from 'three';
import { expect, it } from 'vitest';
import { trimShadows } from '../src/car/shadowCasters';

const part = (name: string, size: number): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size));
  mesh.name = name;
  mesh.castShadow = true;
  return mesh;
};

it('keeps the body and tyres casting shadows, and drops lamps and the parts inside the wheels', () => {
  const car = new THREE.Group(), hub = new THREE.Group(), spin = new THREE.Group(), lamps = new THREE.Group();
  hub.name = 'hub_FL';
  spin.name = 'spin_FL';
  lamps.name = 'lamps_head';
  const body = part('body', 3), tyre = part('tyre', 0.7), rim = part('rim', 0.55), disc = part('disc', 0.36), caliper = part('caliper', 0.2), lamp = part('lamp', 1);
  spin.add(tyre, rim, disc);
  hub.add(spin, caliper);
  lamps.add(lamp);
  car.add(body, hub, lamps);
  trimShadows(car);
  expect([body, tyre, rim, disc, caliper, lamp].map((m) => m.castShadow)).toEqual([true, true, true, false, false, false]);
});
