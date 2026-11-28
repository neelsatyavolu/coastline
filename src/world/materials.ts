/** Ground, road, surf and roadside materials. */
import * as THREE from 'three';
import type { Loader } from '../core/assets';
import { bindAtmosphere } from './atmosphere';
import { createTerrainMaterial } from './geology/terrainMaterial';
import { loadSurfaces } from './landmarks/material';
import { concreteMaterial, timberMaterial } from './structureMaterials';
import { seaUniforms } from './sea/uniforms';
import { WASH_FRAGMENT, WASH_VERTEX } from './sea/washShader';
import {
  ROAD_SURFACE_ASPHALT, ROAD_SURFACE_FINISH, ROAD_SURFACE_GLINT, ROAD_SURFACE_GRIT, ROAD_SURFACE_NORMAL,
  ROAD_SURFACE_PARS, ROAD_SURFACE_ROUGHNESS, roadFinery,
} from './landmarks/roadSurface';
import { LANE_PAINT_MARKS, LANE_PAINT_PARS, LANE_PAINT_SETUP } from './landmarks/lanePaint';

/** Multiplies direct sunlight by the baked terrain shadow. */
export const BAKED_SUN = /* glsl */ `
  reflectedLight.directDiffuse *= vSun;
  reflectedLight.directSpecular *= vSun;
`;

export interface WorldMaterials {
  readonly terrain: THREE.Material;
  readonly road: THREE.Material;
  readonly foam: THREE.ShaderMaterial;
  readonly steel: THREE.Material;
  readonly timber: THREE.Material;
  readonly concrete: THREE.Material;
}

function roadMaterial(maps: Record<string, THREE.Texture>): THREE.Material {
  for (const map of [maps.asphalt, maps.asphaltN, maps.asphaltR]) map!.repeat.set(1 / 4, 1 / 4);
  const material = new THREE.MeshStandardMaterial({
    map: maps.asphalt, normalMap: maps.asphaltN, roughnessMap: maps.asphaltR,
    roughness: 1, metalness: 0, envMapIntensity: 0.7, normalScale: new THREE.Vector2(0.7, 0.7),
  });
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    Object.assign(shader.uniforms, { uRoadDetail: { value: maps.roadDetail }, uRoadFinery: roadFinery });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 shade;
        varying float vSun;
        varying vec2 vRoad;
        varying vec3 vLanes;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSun = shade.x;
        vLanes = shade.yzw;
        vRoad = uv;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vSun;
        varying vec2 vRoad;
        float paint;
        float wear;
        float stripe(float x, float centre, float halfWidth) {
          float soft = fwidth(x) * 0.8;
          return 1.0 - smoothstep(halfWidth - soft, halfWidth + soft, abs(x - centre));
        }
        ${ROAD_SURFACE_PARS}
        ${LANE_PAINT_PARS}`)
      .replace('#include <map_fragment>', `
        float across = vRoad.x;
        float along = vRoad.y;
        vec3 grit = texture(map, vMapUv).rgb;
        float broad = texture(map, vec2(across / 23.0, along / 64.0)).g;
        vec3 asphalt = grit * (0.62 + broad * 1.5);
        ${LANE_PAINT_SETUP}
        // Tyres polish two dark bands into each lane.
        float lane = abs(abs(across) - 1.95 - laneIndex * 3.5);
        wear = exp(-pow((lane - 0.78) * 3.2, 2.0));
        asphalt *= 1.0 - 0.2 * wear;
        float shoulder = smoothstep(4.05, 4.4, edge);
        asphalt *= mix(vec3(1.0), vec3(1.2, 1.16, 1.1), shoulder);
        ${ROAD_SURFACE_ASPHALT}
        float dusty = smoothstep(4.75, 5.4, edge + (grit.g - 0.2) * 1.2);
        asphalt = mix(asphalt, vec3(0.17, 0.13, 0.095) * (0.5 + grit.g * 2.6), dusty);
        ${ROAD_SURFACE_GRIT}

        // Double yellow down the middle, with dashed passing stretches.
        float passing = step(0.66, fract(along / 512.0 * 2.0));
        float dash = step(fract(along / 16.0), 0.28);
        float yellow = stripe(across, -0.13, 0.062) + stripe(across, 0.13, 0.062) * mix(1.0, dash, passing);
        float white = stripe(edge, 3.9, 0.075);
        ${LANE_PAINT_MARKS}
        float chipped = smoothstep(0.035, 0.17, grit.g + broad * 0.25);
        paint = clamp(yellow + white, 0.0, 1.0) * mix(0.55, 0.97, chipped);
        vec3 paintColour = yellow > white ? vec3(0.72, 0.43, 0.035) : vec3(0.7, 0.69, 0.64);
        ${ROAD_SURFACE_FINISH}
      `)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor * 0.92 - wear * 0.14, 0.38, 1.0);
        roughnessFactor = mix(roughnessFactor, 0.5, paint);
        ${ROAD_SURFACE_ROUGHNESS}
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${ROAD_SURFACE_NORMAL}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${BAKED_SUN}${ROAD_SURFACE_GLINT}`);
  };
  return material;
}

/** The wash that runs up the foot of the cliffs and drains back. */
function foamMaterial(): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
    uniforms: { uTime: { value: 0 }, uFoamMap: seaUniforms.uFoamMap },
    vertexShader: WASH_VERTEX,
    fragmentShader: WASH_FRAGMENT,
  });
  bindAtmosphere(material.uniforms);
  return material;
}

/** A plain surface mottled by position, so long runs don't look flat. */
function mottled(parameters: THREE.MeshStandardMaterialParameters, amount: number, scale: number): THREE.Material {
  const material = new THREE.MeshStandardMaterial(parameters);
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSpot;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpot = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSpot;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 q = vSpot * ${scale.toFixed(3)};
        float blotch = sin(q.x * 1.7 + sin(q.z * 2.3)) * sin(q.y * 2.9 + sin(q.x * 3.1)) * sin(q.z * 1.3 + q.y);
        float speck = fract(sin(dot(floor(q * 9.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453) - 0.5;
        diffuseColor.rgb *= 1.0 + (blotch * 0.7 + speck * 0.3) * ${amount.toFixed(3)};`);
  };
  material.customProgramCacheKey = () => `mottled-${amount}-${scale}`;
  return material;
}

export async function createWorldMaterials(loader: Loader): Promise<WorldMaterials> {
  const load = (name: string, colour = false): Promise<THREE.Texture> => loader.texture(`tex/${name}.webp`, { colour });
  const roadDetail = await loader.texture('landmarks/road-detail.webp');
  const [asphalt, asphaltN, asphaltR, grass, grassN, gravel] = await Promise.all([
    load('asphalt_diff', true), load('asphalt_nor'), load('asphalt_rough'),
    load('grass_diff', true), load('grass_nor'), load('gravel_diff', true),
  ]);
  const maps = { asphalt, asphaltN, asphaltR, grass, grassN, gravel, roadDetail };
  const surfaces = await loadSurfaces(loader);
  return {
    terrain: await createTerrainMaterial(loader, maps),
    road: roadMaterial(maps),
    foam: foamMaterial(),
    steel: mottled({ color: 0x9ea3a6, metalness: 0.85, roughness: 0.46, side: THREE.DoubleSide }, 0.16, 0.9),
    timber: timberMaterial(surfaces),
    concrete: concreteMaterial(surfaces),
  };
}
