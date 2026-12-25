/**
 * The town's scenery. The ground, roads and walls are built once; everything that stands on
 * them is placed once and drawn in rings round the driver (`rings.ts`).
 */
import * as THREE from 'three';
import type { FeatureFactory } from '../../game/feature';
import { hazed } from '../../world/atmosphere';
import { createBreakables } from './breakables';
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

export const createTownScene: FeatureFactory = async ({ renderer, loader, sky }) => {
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
  lay(wallGeometry(t), hazed(new THREE.MeshStandardMaterial({
    color: 0xb9b4a8, roughness: 0.9, side: THREE.DoubleSide }))).castShadow = true;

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

  return {
    group,
    update({ car, time: elapsed }) {
      time.value = elapsed;
      showLights(car.x, car.z);
      lightLamps(car.x, car.z);
      rings.update(car.x, car.z);
    },
  };
};
