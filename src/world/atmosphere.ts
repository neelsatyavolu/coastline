/**
 * Sun-aware aerial perspective, sea fog and cloud shadow, applied to every
 * fogged material by replacing three.js's fog shader chunks.
 */
import * as THREE from 'three';
import { installLampLight } from './conditions/lampLight';

export const atmosphere = {
  uSunDir: { value: new THREE.Vector3(0.6, 0.25, -0.75) },
  /** Where the photographed sun actually sits, for glare and shafts. */
  uSunDisc: { value: new THREE.Vector3(0.78, 0.08, -0.62) },
  uHazeNear: { value: new THREE.Color(0.35, 0.45, 0.62) },
  uHazeSun: { value: new THREE.Color(1.1, 0.68, 0.36) },
  uHazeBlue: { value: new THREE.Color(0.27, 0.42, 0.66) },
  uHazeGlow: { value: new THREE.Color(0.9, 0.45, 0.14) },
  uHazeDensity: { value: 0.00042 },
  /** Metres of clear air before the haze starts, and how much of a surface shows through the thickest haze. */
  uHazeStart: { value: 60 },
  uHazeFloor: { value: 0.06 },
  /** Strength of the sea fog and the cloud shadows; 0 turns both off. */
  uFogBank: { value: 1 },
  /** Wind drift, with the render origin folded in so nothing jumps when it moves. */
  uFogShift: { value: new THREE.Vector2() },
  /** The same for the cloud shadows, which drift faster than the fog. */
  uCloudShift: { value: new THREE.Vector2() },
};

export const ATMOSPHERE_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uHazeNear;
uniform vec3 uHazeSun;
uniform vec3 uHazeBlue;
uniform vec3 uHazeGlow;
uniform float uHazeDensity;
uniform float uHazeStart;
uniform float uHazeFloor;
uniform float uFogBank;
uniform vec2 uFogShift;
uniform vec2 uCloudShift;

float airHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float airNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = p - cell;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(airHash(cell), airHash(cell + vec2(1.0, 0.0)), f.x),
             mix(airHash(cell + vec2(0.0, 1.0)), airHash(cell + vec2(1.0, 1.0)), f.x), f.y);
}

/** Colour of the air along a view ray, shared by the sky's horizon and the haze. */
vec3 hazeColour(vec3 direction) {
  float c = max(dot(direction, uSunDir), 0.0);
  float c4 = c * c * c * c;
  float glow = c4 * c4;
  glow *= glow * glow;
  return mix(uHazeNear, uHazeSun, c4 * (0.35 + 0.65 * c)) + uHazeGlow * glow;
}

/** Banks of sea fog lying in a slab above the water. */
vec3 marineLayer(vec3 colour, vec3 worldPosition, vec3 direction, float distanceToEye) {
  const float TOP = 17.0;
  float low = min(cameraPosition.y, worldPosition.y);
  if (low >= TOP) return colour;
  float high = max(cameraPosition.y, worldPosition.y);
  // The share of the ray that runs inside the slab, and the middle of that share.
  float share = high > TOP ? (TOP - low) / (high - low) : 1.0;
  float towardsLow = cameraPosition.y < worldPosition.y ? share * 0.5 : 1.0 - share * 0.5;
  vec3 middle = mix(cameraPosition, worldPosition, towardsLow);
  vec2 at = middle.xz + uFogShift;
  // A slow warp curls the banks, and fine breakup frays their edges into wisps.
  float swirl = airNoise(at * vec2(1.0 / 97.0, 1.0 / 131.0));
  at += vec2(swirl - 0.5, 0.5 - swirl) * 90.0 + middle.y * 2.5;
  float body = airNoise(at * vec2(1.0 / 170.0, 1.0 / 290.0));
  float fray = airNoise(at * vec2(1.0 / 31.0, 1.0 / 58.0));
  float bank = smoothstep(0.45, 0.94, body * 0.72 + fray * 0.28);
  float thickness = 1.0 - smoothstep(TOP * 0.2, TOP, max(middle.y, 0.0));
  // Individual banks blur into a faint even veil towards the horizon, with no edge.
  bank = mix(bank, 0.07, smoothstep(380.0, 1700.0, distanceToEye));
  float inside = min(distanceToEye * share, 400.0);
  float amount = (1.0 - exp(-inside * (bank * 0.0072 + 0.00008) * thickness))
    * smoothstep(170.0, 430.0, distanceToEye) * uFogBank;
  float c = max(dot(direction, uSunDir), 0.0);
  vec3 fogColour = mix(uHazeNear * vec3(1.02, 1.05, 1.16) + 0.02, uHazeSun * vec3(1.1, 1.08, 1.06), c * c * c);
  return mix(colour, fogColour, amount * 0.5);
}

vec3 applyHaze(vec3 colour, vec3 worldPosition) {
  vec3 ray = worldPosition - cameraPosition;
  float distanceToEye = length(ray);
  vec3 direction = ray / max(distanceToEye, 0.001);
  // Haze pools over the water and thins with height.
  float height = max(0.0, 0.5 * (worldPosition.y + cameraPosition.y));
  float density = uHazeDensity * (0.45 + 0.75 * exp(-height / 55.0));
  float optical = pow(max(0.0, distanceToEye - uHazeStart) * density, 1.15);
  if (uFogBank > 0.0 && distanceToEye > 140.0) {
    // Cloud shadows sliding over the sea and the far hills.
    float cloud = airNoise((worldPosition.xz + uCloudShift) / 340.0);
    colour *= 1.0 - 0.28 * uFogBank * smoothstep(0.52, 0.8, cloud) * smoothstep(140.0, 420.0, distanceToEye);
  }
  // Blue light scatters first: far shadows turn blue before they fade into the horizon.
  vec3 through = exp(-optical * vec3(0.84, 0.99, 1.2));
  float amount = 1.0 - exp(-optical);
  float c = max(dot(direction, uSunDir), 0.0);
  vec3 aerial = mix(uHazeBlue, uHazeSun * 0.62, c * c * c);
  vec3 haze = mix(aerial, hazeColour(direction), smoothstep(0.2, 0.86, amount));
  // The sea stays a shade under the sky, so the horizon reads as a line.
  haze *= 1.0 - 0.13 * smoothstep(0.003, -0.006, direction.y);
  colour = colour * max(through, vec3(uHazeFloor)) + haze * min(1.0 - through, vec3(1.0 - uHazeFloor));
  if (uFogBank > 0.0 && distanceToEye > 170.0) colour = marineLayer(colour, worldPosition, direction, distanceToEye);
  return colour;
}
`;

let installed = false;

/** Must run before any material is compiled. */
export function installAtmosphere(): void {
  if (installed) return;
  installed = true;
  installLampLight();
  THREE.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vHazePosition;
#endif`;
  THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vec4 hazePosition = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    hazePosition = batchingMatrix * hazePosition;
  #endif
  #ifdef USE_INSTANCING
    hazePosition = instanceMatrix * hazePosition;
  #endif
  vHazePosition = (modelMatrix * hazePosition).xyz;
#endif`;
  THREE.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vHazePosition;
  ${ATMOSPHERE_GLSL}
#endif`;
  THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  gl_FragColor.rgb = applyHaze(gl_FragColor.rgb, vHazePosition);
#endif`;
}

/** Hands the shared haze uniforms to a material's compiled program. */
export function bindAtmosphere(uniforms: Record<string, THREE.IUniform>): void {
  Object.assign(uniforms, atmosphere);
}

/** Wraps a built-in material so it receives the haze uniforms. */
export function hazed<T extends THREE.Material>(material: T): T {
  const source = material.onBeforeCompile.toString();
  const previous = material.onBeforeCompile.bind(material);
  // three.js caches programs by onBeforeCompile's source; keep the wrapped patch's in the key.
  const key = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => `${key()}|${source}`;
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    bindAtmosphere(shader.uniforms);
  };
  return material;
}
