import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { describe, expect, it } from 'vitest';
import { GT3 } from '../src/car/catalog/gt3';
import { spawn } from '../src/car/physics';
import { overlap, playerBox, vehicleBox } from '../src/traffic/sim/collision';
import { headroom } from '../src/traffic/sim/headroom';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { halfLength, worldX, type Vehicle } from '../src/traffic/sim/state';
import { createTraffic } from '../src/traffic/sim/traffic';
import { trafficKindFromSpec } from '../src/audio/world/trafficDsp';
import { createTrafficSound, type Listener } from '../src/traffic/sound';
import { VEHICLES } from '../src/traffic/specs';
import { lateralX } from '../src/world/road';

const ASSETS = path.resolve(import.meta.dirname, '../public/assets/traffic');
const manifest = JSON.parse(fs.readFileSync(path.join(ASSETS, 'manifest.json'), 'utf8')) as {
  vehicles: Array<{ name: string; style: string | null; length: number; width: number; height: number; wheels: number[][] }>;
};
const NEW = ['semi', 'bus', 'boxtruck', 'tanker', 'towtruck', 'sportbike', 'jesko', '765lt', 'nevera'];
const SUPERCARS = ['jesko', '765lt', 'nevera'];
const kindOf = (id: string): number => VEHICLES.findIndex((v) => v.id === id);
const random = createRandom(8);
const parked = (id: string, s: number): Vehicle =>
  ({ ...createVehicle(1, 1, s, random, [], kindOf(id)), u: 1.9, bias: 0, v: 0, cruise: 0.01 });

async function triangles(file: string, mesh: string): Promise<number> {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(path.join(ASSETS, file));
  const found = doc.getRoot().listMeshes().find((m) => m.getName() === mesh);
  if (!found) return 0;
  return found.listPrimitives().reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION')!.getCount()) / 3, 0);
}

describe('trucks, buses, a sports bike and supercars', () => {
  it('are all specified, with models whose size matches', () => {
    for (const id of NEW) {
      const spec = VEHICLES[kindOf(id)];
      expect(spec, id).toBeDefined();
      const model = manifest.vehicles.find((v) => v.name === id)!;
      expect(model, id).toBeDefined();
      expect(Math.abs(model.length - spec!.length), id).toBeLessThan(0.45);
      // Mirrors stick out past the collision box, never the body.
      expect(model.width + 0.02, id).toBeGreaterThan(spec!.width);
      expect(model.width - spec!.width, id).toBeLessThan(0.75);
      expect(Math.abs(model.height - spec!.height), id).toBeLessThan(0.2);
    }
    expect(VEHICLES.find((v) => v.id === 'semi')!.length).toBeGreaterThan(14);
  });

  it('keeps supercars rare and under 40,000 triangles each', async () => {
    const total = VEHICLES.reduce((n, v) => n + v.weight, 0);
    for (const id of SUPERCARS) {
      expect(VEHICLES[kindOf(id)]!.weight / total).toBeLessThan(0.01);
      const body = await triangles(`${id}.glb`, 'near') + await triangles(`${id}.glb`, 'glass');
      const wheel = await triangles(`wheel-${id}.glb`, 'near');
      expect(body + 4 * wheel, id).toBeLessThan(40_000);
      expect(body, id).toBeGreaterThan(10_000);
    }
  });

  it('collide along their whole length', () => {
    for (const id of NEW) {
      const truck = parked(id, 100);
      const box = vehicleBox(truck);
      const tail = truck.s - halfLength(truck);
      // A car nosed into the tail touches it; a car a little further back does not.
      const at = (s: number) => ({ ...spawn(s - GT3.spec.halfLength - (GT3.spec.bodyAhead ?? 0)), x: lateralX(s, 1.9) });
      expect(overlap(playerBox(GT3.spec, at(tail + 0.1)), box), id).not.toBeNull();
      expect(overlap(playerBox(GT3.spec, at(tail - 0.3)), box), id).toBeNull();
      // And the traffic step finds the contact however long the vehicle is.
      const traffic = createTraffic(() => true);
      traffic.place([truck], true);
      expect(traffic.step({ ...at(tail + 0.2), vf: 3 }, 1 / 120, GT3.spec), id).not.toBeNull();
    }
  });

  it('lift the camera over the whole of a long vehicle', () => {
    for (const id of NEW) {
      const truck = parked(id, 500);
      const spec = VEHICLES[kindOf(id)]!;
      for (const along of [0, halfLength(truck) - 0.5, -(halfLength(truck) - 0.5)]) {
        expect(headroom([truck], worldX(truck), -(truck.s + along)), `${id} ${along}`).toBeGreaterThan(spec.height + 0.5);
      }
    }
  });

  it('each sound their own engine and horn', () => {
    const listener: Listener = { x: lateralX(50, 0), z: -50, rightX: 1, rightZ: 0, vx: 0, vz: -20, interior: 0 };
    const player = { s: 50, u: 1.9, vs: 20, halfLength: 2.32, halfWidth: 1.02 };
    for (const id of NEW) {
      const sound = createTrafficSound(() => 0);
      // Coming head-on in the player's lane: it sounds and it hoots.
      const truck = { ...createVehicle(1, -1, 90, random, [], kindOf(id)), u: 1.9, v: 20 };
      const spec = VEHICLES[kindOf(id)]!;
      const voice = sound.update([truck], listener, player, 0.03).voices.find(Boolean);
      expect(voice?.kind, id).toBe(trafficKindFromSpec(spec.id, spec.engine));
      expect(voice!.speed, id).toBeGreaterThan(0);
      expect(voice!.horn, id).toBe(true);
    }
    expect(VEHICLES[kindOf('semi')]!.horn).toBeLessThan(VEHICLES[kindOf('jesko')]!.horn);
  });
});
