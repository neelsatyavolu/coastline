/** Headlamps and wipers on every car: both are laid out from the model's own size. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../src/car/catalog';
import { summariseGlb } from '../src/car/modelContract';
import { insideCabin } from '../src/world/conditions/apply';
import { layoutLamps } from '../src/world/conditions/headlights';

const ROOT = path.resolve(import.meta.dirname, '..');

describe.each(CARS.map((entry) => [entry.spec.id, entry] as const))('the %s after dark and in rain', (_id, { look }) => {
  const glb = summariseGlb(new Uint8Array(readFileSync(path.join(ROOT, 'public/assets', look.model))));
  const box = new THREE.Box3(new THREE.Vector3(...glb.box.min), new THREE.Vector3(...glb.box.max));

  it('has wipers from the driver’s seat and none from the bonnet or bumper', () => {
    const inside = (eye: readonly [number, number, number]): boolean => insideCabin(box, new THREE.Vector3(...eye));
    expect(inside(look.mounts.cockpit.eye)).toBe(true);
    expect(inside(look.mounts.hood.eye)).toBe(false);
    expect(inside(look.mounts.bumper.eye)).toBe(false);
  });

  it('has two headlamps and two tail lamps within its body', () => {
    const { heads, tails } = layoutLamps(box);
    expect([heads.length, tails.length]).toEqual([2, 2]);
    for (const lamp of [...heads, ...tails]) {
      expect(box.containsPoint(lamp)).toBe(true);
      expect(Math.abs(lamp.x)).toBeGreaterThan(0.5);
      expect(lamp.y).toBeGreaterThan(0.4);
      expect(lamp.y).toBeLessThan(1);
    }
    expect(heads[0]!.z).toBeLessThan(-1.8);
    expect(tails[0]!.z).toBeGreaterThan(1.8);
  });
});
