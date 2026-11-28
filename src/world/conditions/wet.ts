/**
 * Water on the asphalt: darker, glossier road, puddles in the wheel tracks and
 * rings where the rain lands in them. Added to the road material only once a
 * wet condition is first chosen; at 0 the road is exactly as it was.
 */
import type * as THREE from 'three';
import { roofUniform } from './shelter';

export const wetUniforms = { uWet: { value: 0 }, uRain: { value: 0 }, uWetTime: { value: 0 }, uRoof: roofUniform };

const PARS = /* glsl */ `
uniform float uWet;
uniform float uRain;
uniform float uWetTime;
uniform vec3 uRoof;
varying float vWetZ;
float wetHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float wetNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wetHash(i), wetHash(i + vec2(1.0, 0.0)), f.x), mix(wetHash(i + vec2(0.0, 1.0)), wetHash(i + 1.0), f.x), f.y);
}
/** Rings spreading where drops hit standing water, one at a time in each cell. */
float wetRipples(vec2 p) {
  vec2 cell = floor(p);
  float rings = 0.0;
  for (int k = 0; k < 2; k++) {
    vec2 c = cell + vec2(float(k), float(k) * 0.5);
    float h = wetHash(c * 1.37 + float(k) * 7.1);
    float phase = fract(uWetTime * 1.3 + h);
    vec2 centre = c + 0.2 + 0.6 * vec2(h, wetHash(c + 4.2));
    float r = length(p - centre) - phase * 0.45;
    rings += exp(-r * r * 900.0) * (1.0 - phase);
  }
  return rings;
}
`;

const SURFACE = /* glsl */ `
// The road under a tunnel's roof stays dry.
float wetness = uWet * (1.0 - step(vWetZ, uRoof.x) * step(uRoof.y, vWetZ));
if (wetness > 0.0) {
  vec2 wp = vRoad;
  float pool = wetNoise(wp * vec2(0.33, 0.09)) * 0.7 + wetNoise(wp * vec2(1.4, 0.8)) * 0.3;
  float puddle = smoothstep(0.62, 0.78, pool + wear * 0.22) * smoothstep(0.55, 1.0, wetness);
  diffuseColor.rgb *= mix(1.0, 0.5 - 0.12 * puddle, wetness);
  roughnessFactor = mix(roughnessFactor, mix(0.13, 0.03, puddle), wetness);
  // Water fills the grain of the asphalt, and puddles lie flat.
  normal = normalize(mix(normal, nonPerturbedNormal, (0.55 + puddle * 0.4) * wetness));
  if (uRain > 0.0 && puddle > 0.05) roughnessFactor += wetRipples(wp * 3.0) * puddle * uRain * 0.5;
}
#include <lights_physical_fragment>`;

/** Wraps the road's shader once. */
export function patchWetRoad(road: THREE.Material): void {
  if (road.userData.wet) return;
  road.userData.wet = true;
  const previous = road.onBeforeCompile.bind(road);
  road.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    Object.assign(shader.uniforms, wetUniforms);
    if (!shader.fragmentShader.includes('vRoad') || !shader.fragmentShader.includes('float wear')) {
      console.warn('Conditions: the road shader has changed; it will not look wet.');
      return;
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vWetZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWetZ = (modelMatrix * vec4(transformed, 1.0)).z;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <lights_physical_fragment>', SURFACE);
  };
  road.needsUpdate = true;
}
