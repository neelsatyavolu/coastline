/** The ground material shared by terrain chunks and the stacks offshore. */
import * as THREE from 'three';
import type { Loader } from '../../core/assets';
import { bindAtmosphere } from '../atmosphere';
import { BAKED_SUN } from '../materials';
import { macroNoise } from './macroNoise';
import { TERRAIN_COLOUR, TERRAIN_PARS } from './terrainShader';

type Maps = Readonly<Record<string, THREE.Texture>>;

async function loadMaps(loader: Loader): Promise<Maps> {
  const load = (name: string, colour = false): Promise<THREE.Texture> =>
    loader.texture(`terrain/${name}.webp`, { colour });
  const [rock, rockN, sand, pebble, pebbleN, soil] = await Promise.all([
    load('cliff_diff', true), load('cliff_nor'), load('sand_diff', true),
    load('pebble_diff', true), load('pebble_nor'), load('soil_diff', true),
  ]);
  return { rock, rockN, sand, pebble, pebbleN, soil };
}

let surface: THREE.Material | null = null;

/** The terrain material, for other rock that should match the ground exactly. */
export function terrainSurface(): THREE.Material {
  if (!surface) throw new Error('The terrain material must be created before its features.');
  return surface;
}

export async function createTerrainMaterial(loader: Loader, ground: Maps): Promise<THREE.Material> {
  const maps = await loadMaps(loader);
  const material = new THREE.MeshStandardMaterial({ roughness: 0.96, metalness: 0, envMapIntensity: 0.75 });
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    Object.assign(shader.uniforms, {
      uGrass: { value: ground.grass }, uGrassN: { value: ground.grassN }, uGravel: { value: ground.gravel },
      uRock: { value: maps.rock }, uRockN: { value: maps.rockN }, uSand: { value: maps.sand },
      uPebble: { value: maps.pebble }, uPebbleN: { value: maps.pebbleN }, uSoil: { value: maps.soil },
      uMacro: { value: macroNoise() },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 splat;
        varying vec4 vSplat;
        varying float vSun;
        varying vec3 vGround;
        varying vec3 vGroundNormal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSplat = splat;
        vSun = splat.w;
        vGround = (modelMatrix * vec4(position, 1.0)).xyz;
        vGroundNormal = normal;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${TERRAIN_PARS}`)
      .replace('#include <map_fragment>', TERRAIN_COLOUR)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = groundRough;')
      .replace('#include <normal_fragment_maps>', `
        normal = normalize(normal + mat3(viewMatrix) * groundBump);
      `)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${BAKED_SUN}`);
  };
  material.customProgramCacheKey = () => 'coast-terrain';
  surface = material;
  return material;
}
