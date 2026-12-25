/**
 * The town's scenery. The ground, roads and walls are built once; everything that stands on
 * them is placed once and drawn in rings round the driver (`rings.ts`).
 */
import * as THREE from 'three';
import type { FeatureFactory } from '../../game/feature';
import { halfLength } from '../../traffic/sim/state';
import { hazed } from '../../world/atmosphere';
import { speedOf } from '../../car/physics';
import { SUSPECT_ID } from '../calls';
import { createBreakables } from './breakables';
import { createDebris } from './debris';
import { plantFurniture } from './furniture';
import { roadGeometry, walkGeometry, wallGeometry } from './geometry';
import { plantTrees, shrubs } from './greenery';
import { TOWN_HEIGHT } from './ground';
import { plantHouses } from './houses';
import { plantLandmarks } from './landmarks';
import { town } from './layout';
import { plantMalls } from './malls';
import { grassMaterial, roadMaterial, walkMaterial } from './materials';
import { partsMaterial } from './parts';
import { utilityLines } from './poles';
import { createRings } from './rings';
import { signAtlas } from './signs';
import { plantLamps } from './streetLights';
import { streetSigns } from './streetSigns';
import { plantSignals } from './trafficSignals';
import { medianMaterial, soundWallMaterial } from './wallPaint';

/** Half the width a car clears, m, and the share of its speed each thing it breaks leaves it. */
const REACH = 0.95;
const SCRUB = 0.985;

export const createTownScene: FeatureFactory = async ({ renderer, loader, sky, events }) => {
  const [road, lawn, stone, atlas, bark] = await Promise.all([
    roadMaterial(loader), grassMaterial(loader), loader.texture('tex/gravel_diff.webp'),
    loader.texture('vegetation/atlas.webp', { colour: true, repeat: false }),
    loader.texture('tex/bark_diff.webp', { colour: true }),
  ]);
  const t = town();
  const group = new THREE.Group();
  group.name = 'Town';
  group.position.y = TOWN_HEIGHT;

  const lay = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  lay(new THREE.PlaneGeometry(14000, 14000).rotateX(-Math.PI / 2), lawn).position.y = -0.02;
  lay(roadGeometry(t), road);
  const paving = walkMaterial(stone);
  const { walks, corners, kerbs } = walkGeometry(t);
  lay(walks, paving);
  lay(corners, paving);
  lay(kerbs, hazed(new THREE.MeshStandardMaterial({ color: 0xa9a69d, roughness: 0.9 })));
  lay(wallGeometry(t, 'sound'), soundWallMaterial()).castShadow = true;
  lay(wallGeometry(t, 'jersey'), medianMaterial()).castShadow = true;

  const rings = createRings(group);
  const { instanced } = rings;
  const breakables = createBreakables();
  const paint = partsMaterial(signAtlas());
  const time = { value: 0 };
  if (!lawn.map || !lawn.normalMap) throw new Error('The town grass has no textures.');
  const mouths = plantHouses(t, {
    instanced, shrub: shrubs(instanced), breakables, stone, grass: { map: lawn.map, normalMap: lawn.normalMap },
  });
  group.add(utilityLines(t, mouths, instanced));
  streetSigns(t, instanced);
  plantMalls(t, instanced, paint);
  const lightLamps = plantLamps(t, group, instanced, paint, mouths);
  plantLandmarks(t, instanced, paint);
  plantFurniture(t, instanced, paint, stone, breakables, mouths);
  plantTrees(t, instanced, { renderer, atlas, bark, sun: sky.sunDirection, time });
  const showLights = plantSignals(t, group, instanced);
  rings.seal();

  const debris = createDebris();
  group.add(debris.mesh);
  /** Knocks down whatever light things a car's nose, middle and tail are over, and says how many. */
  const plough = (x: number, z: number, heading: number, vf: number, half: number): number => {
    const sin = Math.sin(heading), cos = Math.cos(heading);
    let count = 0;
    for (const along of [half - 0.8, 0, 0.8 - half]) {
      for (const thing of breakables.smash(x + sin * along, z - cos * along, REACH)) {
        debris.burst(thing, sin * vf, -cos * vf);
        count++;
      }
    }
    return count;
  };

  return {
    group,
    reset(car) {
      // Not while putting a stuck cruiser back beside what it has just gone through.
      if (car.vf <= 0) return;
      breakables.restore();
      debris.clear();
    },
    collide(car, _dt, spec) {
      if (speedOf(car) < 1) return null;
      const broken = plough(car.x, car.z, car.heading, car.vf, spec.halfLength);
      if (!broken) return null;
      for (let i = 0; i < broken; i++) events.emit({ type: 'property' });
      return { car: { ...car, vf: car.vf * SCRUB ** broken }, impact: 0 };
    },
    update({ car, time: elapsed, dt, vehicles }) {
      // The suspect, backup and anyone shoved off the road go through things too.
      for (const v of vehicles()) if ((v.id < 0 || v.id >= SUSPECT_ID || v.stun > 0) && Math.abs(v.v) > 2) plough(v.u, -v.s, v.yaw + (v.dir < 0 ? Math.PI : 0), v.v, halfLength(v));
      debris.update(dt);
      time.value = elapsed;
      showLights(car.x, car.z);
      lightLamps(car.x, car.z);
      rings.update(car.x, car.z);
    },
  };
};
