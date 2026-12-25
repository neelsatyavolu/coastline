/**
 * The town's scenery. The ground, roads and walls are built once; everything that stands on
 * them is placed once and drawn in rings round the driver (`rings.ts`).
 */
import * as THREE from 'three';
import type { FeatureFactory } from '../../game/feature';
import { halfLength } from '../../traffic/sim/state';
import { moverOf } from '../../police/peopleFeature';
import { hazed } from '../../world/atmosphere';
import { lens } from '../../world/conditions/lens';
import { bodyAhead, type CarSpec } from '../../car/catalog/types';
import { speedOf } from '../../car/physics';
import { SUSPECT_ID } from '../calls';
import { createBreakables } from './breakables';
import { createCrowd } from './crowd';
import { travelling } from './walkers';
import { createDebris } from './debris';
import { plantFurniture } from './furniture';
import { roadGeometry, walkGeometry, wallGeometry } from './geometry';
import { plantTrees, shrubs } from './greenery';
import { openView, TOWN_HEIGHT } from './ground';
import { guideSigns } from './guideSigns';
import { plantHouses } from './houses';
import { plantLandmarks } from './landmarks';
import { town } from './layout';
import { plantMalls } from './malls';
import { grassMaterial, roadMaterial, walkMaterial } from './materials';
import { partsMaterial } from './parts';
import { createPatch } from './patches';
import { REACH as POLE_REACH, utilityLines } from './poles';
import { createRings } from './rings';
import { sectorOf } from './sector';
import { signAtlas } from './signs';
import { plantLamps } from './streetLights';
import { streetSigns } from './streetSigns';
import { plantSignals } from './trafficSignals';
import { medianMaterial, soundWallMaterial } from './wallPaint';

/** Half the width a car clears, m, and the share of its speed each light thing it breaks leaves it. */
const REACH = 0.95;
const SCRUB = 0.985;
/** How far off each part of the ground is drawn, m: about where it gets thinner than a pixel. */
const ROAD_REACH = 2400;
const WALK_REACH = 1300;
const KERB_REACH = 320;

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
  const fields = lay(new THREE.PlaneGeometry(14000, 14000).rotateX(-Math.PI / 2), lawn);
  fields.position.y = -0.02;
  // After everything that stands on it or covers it, so hidden grass is not shaded.
  fields.renderOrder = 1;
  const paving = walkMaterial(stone);
  const { walks, corners, kerbs } = walkGeometry(t);
  const sound = lay(wallGeometry(t, 'sound'), soundWallMaterial());
  const jersey = lay(wallGeometry(t, 'jersey'), medianMaterial());
  sound.castShadow = jersey.castShadow = true;
  const patches = [
    createPatch(lay(roadGeometry(t), road), ROAD_REACH),
    createPatch(lay(walks, paving), WALK_REACH),
    createPatch(lay(corners, paving), WALK_REACH),
    createPatch(lay(kerbs, hazed(new THREE.MeshStandardMaterial({ color: 0xa9a69d, roughness: 0.9 }))), KERB_REACH),
    createPatch(sound, ROAD_REACH),
    createPatch(jersey, WALK_REACH),
  ];

  const rings = createRings(group);
  const { instanced } = rings;
  const breakables = createBreakables();
  const paint = partsMaterial(signAtlas());
  const time = { value: 0 };
  if (!lawn.map || !lawn.normalMap) throw new Error('The town grass has no textures.');
  const mouths = plantHouses(t, {
    instanced, shrub: shrubs(instanced), breakables, stone, grass: { map: lawn.map, normalMap: lawn.normalMap },
  });
  const wires = utilityLines(t, mouths, instanced, breakables);
  group.add(wires);
  patches.push(createPatch(wires, POLE_REACH));
  streetSigns(t, instanced);
  guideSigns(t, instanced);
  plantMalls(t, instanced, paint);
  const lamps = plantLamps(t, group, instanced, paint, mouths, breakables);
  plantLandmarks(t, instanced, paint);
  plantFurniture(t, instanced, paint, stone, breakables, mouths);
  plantTrees(t, instanced, { renderer, atlas, bark, sun: sky.sunDirection, time });
  const signals = plantSignals(t, group, instanced, paint, breakables);
  rings.seal();
  // All but the lamps' lights, which move to be near the driver, stays where it was put.
  group.updateMatrixWorld(true);
  group.traverse((object) => { object.matrixAutoUpdate = object instanceof THREE.Light; });

  const debris = createDebris();
  group.add(debris.mesh);
  const crowd = createCrowd(t);
  group.add(crowd.group);
  /** The player's car, as the physics last reported it. */
  let own: CarSpec | null = null;
  /** Knocks down whatever a car's nose, middle and tail are over; says how many, and the share of its speed that leaves. */
  const plough = (x: number, z: number, heading: number, vf: number, half: number, vr = 0) => {
    const sin = Math.sin(heading), cos = Math.cos(heading);
    const vx = sin * vf + cos * vr, vz = sin * vr - cos * vf;
    let count = 0, keep = 1;
    for (const along of [half - 0.8, 0, 0.8 - half]) {
      for (const thing of breakables.smash(x + sin * along, z - cos * along, REACH)) {
        debris.burst(thing, vx, vz);
        thing.broken?.(vx, vz);
        keep *= thing.keep ?? SCRUB;
        count++;
      }
    }
    return { count, keep };
  };

  if (import.meta.env.DEV) Object.assign(window, { coastlineCrowd: crowd });

  return {
    group,
    openView,
    reset(_car, keep) {
      // Not while putting a stuck cruiser back beside what it has just gone through.
      if (keep) return;
      breakables.restore();
      debris.clear();
      lamps.clear();
      signals.clear();
      crowd.clear();
    },
    collide(car, _dt, spec) {
      own = spec;
      if (speedOf(car) < 1) return null;
      const { count, keep } = plough(car.x, car.z, car.heading, car.vf, spec.halfLength, car.vr);
      if (!count) return null;
      for (let i = 0; i < count; i++) events.emit({ type: 'property' });
      return { car: { ...car, vf: car.vf * keep, vr: car.vr * keep }, impact: 0 };
    },
    update({ car, camera, mirror, time: elapsed, dt, vehicles }) {
      // The suspect, backup and anyone shoved off the road go through things too.
      const loose = vehicles().filter((v) => (v.id < 0 || v.id >= SUSPECT_ID || v.stun > 0) && Math.abs(v.v) > 2);
      for (const v of loose) plough(v.u, -v.s, v.yaw + (v.dir < 0 ? Math.PI : 0), v.v, halfLength(v));
      const ahead = own ? bodyAhead(own) : 0;
      const player = travelling({
        x: car.x + Math.sin(car.heading) * ahead, z: car.z - Math.cos(car.heading) * ahead, heading: car.heading, speed: speedOf(car),
        halfLength: own?.halfLength ?? 2.5, halfWidth: own?.halfWidth ?? 1, player: true,
      }, car.vf, car.vr);
      const forced = crowd.update(car.x, car.z, [player, ...loose.map(moverOf)], dt, Math.min(1, lens.uNight.value));
      for (let i = 0; i < forced; i++) events.emit({ type: 'crash', target: 'person', speed: player.speed });
      debris.update(dt);
      time.value = elapsed;
      signals.update(car.x, car.z, dt);
      lamps.update(car.x, car.z, dt);
      // The mirror looks back at what the camera cannot see.
      const view = mirror ? null : sectorOf(camera);
      rings.update(car.x, car.z, view);
      for (const patch of patches) patch.update(car.x, car.z, view);
    },
  };
};
