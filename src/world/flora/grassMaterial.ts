/** Real grass blades: swaying, darkened at the root and lit from behind. */
import * as THREE from 'three';
import { randomStream } from '../../core/noise';
import { bindAtmosphere } from '../atmosphere';
import { TRANSLUCENCY_GLSL } from '../foliage';
import { GRASS_KEEP_GLSL } from './grassDensity';
import { floraDetail } from './detail';

const BLADES = 6;

/**
 * A clump of curved blades one unit tall. `position.y` runs from root to tip;
 * each blade is a tapered strip of three triangles.
 */
export function clumpGeometry(): THREE.InstancedBufferGeometry {
  const random = randomStream(5150);
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  for (let b = 0; b < BLADES; b++) {
    const angle = (b / BLADES) * Math.PI * 2 + random();
    const outward = [Math.cos(angle), Math.sin(angle)] as const;
    const across = [-outward[1], outward[0]] as const;
    const spread = 0.04 + random() * 0.4;
    const height = 0.55 + random() * 0.5;
    const lean = 0.2 + random() * 0.75;
    const width = 0.029 + random() * 0.028;
    const first = position.length / 3;
    const point = (t: number, side: number): void => {
      const out = spread + lean * t * t * height;
      const half = width * (1 - t * 0.75) * side;
      position.push(
        outward[0] * out + across[0] * half, height * (t - lean * 0.28 * t * t * t), outward[1] * out + across[1] * half,
      );
      normal.push(-outward[0] * 0.45, 1, -outward[1] * 0.45);
    };
    point(0, -1);
    point(0, 1);
    point(0.55, -1);
    point(0.55, 1);
    point(1, 0);
    index.push(first, first + 1, first + 3, first, first + 3, first + 2, first + 2, first + 3, first + 4);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}

export function grassMaterial(sun: THREE.Vector3, time: THREE.IUniform<number>): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    Object.assign(shader.uniforms, { uTime: time, uSunWorld: { value: sun }, uReach: floraDetail.coverReach });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform float uReach;
        attribute vec4 place;
        attribute vec4 shape;
        varying vec4 vGrass;
        varying vec3 vWorldPoint;
        vec2 turn;
        ${GRASS_KEEP_GLSL}`)
      .replace('#include <beginnormal_vertex>', `
        turn = vec2(cos(place.w), sin(place.w));
        vec3 objectNormal = vec3(turn.x * normal.x - turn.y * normal.z, normal.y, turn.y * normal.x + turn.x * normal.z);`)
      .replace('#include <begin_vertex>', `
        vec3 root = (modelMatrix * vec4(place.xyz, 1.0)).xyz;
        float keep = grassKeep(distance(root, cameraPosition), uReach);
        // Clumps sink away one by one; survivors spread to cover the gap.
        float grown = clamp((keep - shape.y) / (keep * 0.3 + 0.001), 0.0, 1.0);
        float height = shape.x * grown;
        float spread = (0.17 + shape.x * 0.7) * (1.0 + (1.0 - keep) * 1.8) * step(0.001, grown);
        float tip = clamp(position.y, 0.0, 1.0);
        vec3 transformed = vec3(
          (turn.x * position.x - turn.y * position.z) * spread,
          position.y * height,
          (turn.y * position.x + turn.x * position.z) * spread);
        // Gusts roll across the field as travelling waves.
        float wave = sin(uTime * 1.9 + root.x * 0.23 + root.z * 0.17) + 0.5 * sin(uTime * 3.7 + root.x * 0.9 - root.z * 0.6);
        float flick = sin(uTime * 6.0 + place.w * 17.0 + position.x * 9.0) * 0.12;
        transformed.xz += vec2(0.8, 0.45) * (wave * 0.14 + flick * 0.2) * tip * tip * height;
        transformed += place.xyz;
        vGrass = vec4(tip, shape.z, shape.w, fract(place.w * 5.17 + position.x * 3.0));
        vWorldPoint = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uSunWorld;
        varying vec4 vGrass;
        varying vec3 vWorldPoint;`)
      .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>
        ${TRANSLUCENCY_GLSL}`)
      .replace('#include <map_fragment>', `
        float dry = smoothstep(0.2, 0.95, vGrass.y);
        vec3 base = mix(vec3(0.07, 0.092, 0.024), vec3(0.2, 0.145, 0.055), dry);
        vec3 tips = mix(vec3(0.21, 0.28, 0.07), vec3(0.6, 0.43, 0.16), dry);
        // Multisampling can extrapolate varyings past the root, so clamp before pow.
        float up = clamp(vGrass.x, 0.0, 1.0);
        diffuseColor.rgb = mix(base, tips, pow(up, 1.2)) * (0.8 + clamp(vGrass.w, 0.0, 1.0) * 0.42);
      `)
      // Blades light from above, whichever face is seen.
      .replace('#include <normal_fragment_begin>', `
        vec3 normal = normalize(vNormal);
        vec3 nonPerturbedNormal = normal;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= vGrass.z;
        reflectedLight.indirectDiffuse *= 0.7 + 0.65 * up;
        reflectedLight.indirectDiffuse += throughLeaves(diffuseColor.rgb, vWorldPoint, uSunWorld, vGrass.z, up);`);
  };
  material.customProgramCacheKey = () => 'flora-grass';
  return material;
}
