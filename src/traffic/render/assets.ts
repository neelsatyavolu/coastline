/** Loads the vehicle meshes that `scripts/assets/traffic.mjs` builds. */
import * as THREE from 'three';
import type { Loader } from '../../core/assets';
import { VEHICLES } from '../specs';

export interface VehicleModel {
  readonly near: THREE.BufferGeometry;
  readonly glass: THREE.BufferGeometry;
  readonly far: THREE.BufferGeometry;
  /** Index into `wheels`, or -1 when the wheels are part of the body. */
  readonly style: number;
  /** Wheel centres in the vehicle's frame and their radius. */
  readonly wheels: ReadonlyArray<readonly [number, number, number]>;
  readonly radius: number;
  readonly length: number;
  readonly width: number;
}

export interface WheelModel {
  readonly geometry: THREE.BufferGeometry;
  readonly radius: number;
}

export interface TrafficAssets {
  readonly parts: readonly string[];
  readonly plateRows: number;
  readonly plates: THREE.Texture;
  readonly shadow: THREE.Texture;
  /** In the order of `VEHICLES`. */
  readonly vehicles: readonly VehicleModel[];
  readonly wheels: readonly WheelModel[];
}

interface Manifest {
  readonly parts: string[];
  readonly plates: number;
  readonly vehicles: Array<{
    name: string; style: string | null; radius: number; wheels: [number, number, number][];
    length: number; width: number;
  }>;
  readonly wheels: Array<{ name: string; radius: number }>;
}

const HINT = 'Run "node scripts/assets/traffic.mjs" and check public/assets/traffic.';

async function manifestFile(): Promise<Manifest> {
  const url = `${import.meta.env.BASE_URL}assets/traffic/manifest.json`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Couldn't load the traffic list (${response.status}). ${HINT}`);
  const data = await response.json() as Partial<Manifest>;
  if (!Array.isArray(data.parts) || !Array.isArray(data.vehicles) || !Array.isArray(data.wheels)) {
    throw new Error(`The traffic list is incomplete. ${HINT}`);
  }
  return data as Manifest;
}

async function groups(loader: Loader, file: string): Promise<(name: string) => THREE.BufferGeometry> {
  const scene = await loader.model(`traffic/${file}.glb`);
  return (name) => {
    const mesh = scene.getObjectByName(name);
    if (!(mesh instanceof THREE.Mesh)) throw new Error(`traffic/${file}.glb has no "${name}" mesh. ${HINT}`);
    return mesh.geometry as THREE.BufferGeometry;
  };
}

export async function loadTrafficAssets(loader: Loader): Promise<TrafficAssets> {
  const manifest = await manifestFile();
  const [plates, shadow, wheels] = await Promise.all([
    loader.texture('traffic/plates.webp', { colour: true, repeat: false, flip: false }),
    loader.texture('traffic/shadow.webp', { repeat: false }),
    Promise.all(manifest.wheels.map(async (wheel): Promise<WheelModel> => ({
      geometry: (await groups(loader, `wheel-${wheel.name}`))('near'), radius: wheel.radius,
    }))),
  ]);
  const vehicles = await Promise.all(VEHICLES.map(async (spec): Promise<VehicleModel> => {
    const entry = manifest.vehicles.find((v) => v.name === spec.id);
    if (!entry) throw new Error(`The traffic list has no "${spec.id}". ${HINT}`);
    const mesh = await groups(loader, spec.id);
    return {
      near: mesh('near'), glass: mesh('glass'), far: mesh('far'),
      style: manifest.wheels.findIndex((w) => w.name === entry.style),
      wheels: entry.wheels, radius: entry.radius, length: entry.length, width: entry.width,
    };
  }));
  return { parts: manifest.parts, plateRows: manifest.plates, plates, shadow, vehicles, wheels };
}

/** One kind of vehicle, its wheel and the shared pictures, for a car drawn apart from the fleet. */
export async function loadSingleVehicle(loader: Loader, id: string): Promise<TrafficAssets> {
  const manifest = await manifestFile();
  const entry = manifest.vehicles.find((v) => v.name === id);
  if (!entry) throw new Error(`The traffic list has no "${id}". ${HINT}`);
  const style = manifest.wheels.findIndex((w) => w.name === entry.style);
  const wheel = manifest.wheels[style];
  const [plates, shadow, mesh, wheelMesh] = await Promise.all([
    loader.texture('traffic/plates.webp', { colour: true, repeat: false, flip: false }),
    loader.texture('traffic/shadow.webp', { repeat: false }),
    groups(loader, id),
    wheel ? groups(loader, `wheel-${wheel.name}`) : Promise.resolve(null),
  ]);
  return {
    parts: manifest.parts, plateRows: manifest.plates, plates, shadow,
    vehicles: [{
      near: mesh('near'), glass: mesh('glass'), far: mesh('far'), style: wheel ? 0 : -1,
      wheels: entry.wheels, radius: entry.radius, length: entry.length, width: entry.width,
    }],
    wheels: wheel && wheelMesh ? [{ geometry: wheelMesh('near'), radius: wheel.radius }] : [],
  };
}
