/**
 * The visible sky: the photograph, regraded for the golden hour, with drifting
 * high cloud, a bank of sea fog on the horizon and a contrail. Its alpha is 0 so
 * that post-processing can tell open sky from everything in front of it.
 */
import * as THREE from 'three';
import { ATMOSPHERE_GLSL, atmosphere, bindAtmosphere } from '../atmosphere';
import { CONTRAIL_GLSL, contrailUniforms } from './contrail';
import { SKY_LOOKUP } from './skyLookup';
import { NOISE_SIZE, cloudNoise } from './skyNoise';

/** Share of the photograph's height kept in the sharp detail image. */
const DETAIL_SPAN = 2304 / 4096;

/** Seconds of air movement and how much of the extra sky detail to draw. */
export const skyMotion = { uAirTime: { value: 0 }, uSkyDetail: { value: 1 } };

/** Derives the haze colours from the horizon of the photograph. */
export function gradeAtmosphere(towardSun: THREE.Color, awayFromSun: THREE.Color): void {
  const away = awayFromSun.clone().lerp(towardSun, 0.14);
  atmosphere.uHazeNear.value.copy(away).multiply(new THREE.Color(0.7, 0.72, 0.8));
  atmosphere.uHazeSun.value.copy(towardSun).multiply(new THREE.Color(0.82, 0.63, 0.43));
  atmosphere.uHazeBlue.value.copy(away).multiply(new THREE.Color(0.26, 0.37, 0.58));
}

export const SKY_VERTEX = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = clip.xyww;
  }`;

const FRAGMENT = /* glsl */ `
  ${SKY_LOOKUP}
  ${ATMOSPHERE_GLSL}
  uniform sampler2D uDetail;
  uniform sampler2D uCloud;
  uniform vec3 uSunDisc;
  uniform float uAirTime;
  uniform float uSkyDetail;
  varying vec3 vDirection;
  ${CONTRAIL_GLSL}
  void main() {
    vec3 direction = normalize(vDirection);
    vec3 lookup = direction;
    lookup.y = max(lookup.y, 0.004);
    vec2 uv = skyUv(normalize(lookup));
    // Explicit gradients stop the seam where atan wraps.
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    dx.x -= floor(dx.x + 0.5);
    dy.x -= floor(dy.x + 0.5);
    float up = max(direction.y, 0.0);
    float toSun = max(dot(direction, uSunDisc), 0.0);
    // A flat cloud deck seen in perspective.
    vec2 deck = direction.xz / (up + 0.11);
    float t = uAirTime;
    // The photographed cloud slowly billows; the sun itself holds still.
    vec2 billow = texture(uCloud, deck * 0.16 + t * vec2(0.0021, 0.0013)).rg
      - texture(uCloud, deck.yx * 0.11 - t * vec2(0.0016, 0.0024)).gr;
    uv += billow * 0.0065 * uSkyDetail * smoothstep(0.015, 0.1, up) * (1.0 - smoothstep(0.93, 0.995, toSun));
    vec3 light = textureGrad(uSkyMap, uv, dx, dy).rgb;
    // The 8k photograph restores cloud detail on top of the 2k light levels.
    vec2 sharpUv = vec2(uv.x, 1.0 - (1.0 - uv.y) / ${DETAIL_SPAN});
    vec2 sx = vec2(dx.x, dx.y / ${DETAIL_SPAN}), sy = vec2(dy.x, dy.y / ${DETAIL_SPAN});
    float sharp = dot(textureGrad(uDetail, sharpUv, sx, sy).rgb, vec3(0.33));
    float soft = dot(textureGrad(uDetail, sharpUv, sx * 9.0, sy * 9.0).rgb, vec3(0.33));
    light *= clamp(1.0 + (sharp / max(soft, 0.02) - 1.0) * 0.9, 0.62, 1.55);

    // Golden hour: amber low towards the sun, deepening blue overhead and away.
    float low = 1.0 - smoothstep(0.0, 0.3, up);
    float warm = toSun * toSun * toSun;
    light *= mix(vec3(1.0), mix(vec3(0.82, 0.86, 0.97), vec3(1.07, 0.8, 0.52), warm), low);
    light *= mix(vec3(1.0), vec3(0.77, 0.87, 1.02), smoothstep(0.08, 0.5, up) * (1.0 - warm));
    // Overhead deepens to blue even on the sunward side; amber stays low.
    float high = smoothstep(0.07, 0.42, up) * (1.0 - smoothstep(0.95, 0.995, toSun));
    light *= mix(vec3(1.0), vec3(0.56, 0.69, 0.9), high);
    // Hold the bright cloud below clipping, leaving the sun free to blaze.
    float level = dot(light, vec3(0.2126, 0.7152, 0.0722));
    float over = max(level - 0.68, 0.0);
    light *= mix((min(level, 0.68) + over / (1.0 + over * 1.25)) / max(level, 0.001), 1.0, smoothstep(5.0, 16.0, level));

    // Wind-drawn high cloud that travels across the photograph.
    float band = smoothstep(0.025, 0.12, up) * (1.0 - smoothstep(0.38, 0.8, up)) * uSkyDetail;
    if (band > 0.0) {
      vec2 streak = mat2(0.86, 0.5, -0.5, 0.86) * deck;
      float broad = texture(uCloud, streak * vec2(0.055, 0.2) + t * vec2(0.0024, 0.0007)).r;
      float fine = texture(uCloud, streak * vec2(0.17, 0.62) + t * vec2(0.0071, 0.0016)).b;
      float cover = texture(uCloud, deck * 0.045 + t * 0.0006).a;
      float wisp = smoothstep(0.5, 0.92, broad * 0.68 + fine * 0.32) * smoothstep(0.3, 0.75, cover) * band;
      vec3 lit = mix(vec3(0.82, 0.74, 0.76), vec3(2.3, 1.45, 0.82), warm);
      light = mix(light, max(lit, light * 1.06), wisp * 0.55);
    }
    vec3 trail = mix(vec3(1.5, 1.2, 1.08), vec3(2.6, 1.7, 0.95), warm);
    if (up > 0.04) light = contrail(light, direction, t, trail);

    // The sea horizon melts into haze.
    vec3 haze = hazeColour(direction);
    light = mix(light, haze, 1.0 - smoothstep(-0.002, 0.048, direction.y));
    // A marine layer standing far out to sea, its ragged top catching the sun.
    float seaward = smoothstep(-0.15, 0.45, direction.x) * uFogBank;
    if (seaward > 0.0 && direction.y < 0.05) {
      float bearing = atan(direction.z, direction.x);
      float shape = texture(uCloud, vec2(bearing * 0.62 + t * 0.00045, 0.21)).r;
      float puff = texture(uCloud, vec2(bearing * 2.6 + t * 0.0011, direction.y * 7.0 - t * 0.0007)).b;
      float curl = texture(uCloud, vec2(bearing * 7.3 - t * 0.0009, direction.y * 19.0)).g;
      float top = 0.004 + shape * 0.022 + (puff - 0.5) * 0.017 + (curl - 0.5) * 0.007;
      float body = 1.0 - smoothstep(top - 0.011, top + 0.003, direction.y);
      float height = clamp(direction.y / max(top, 0.002), 0.0, 1.0);
      // Cool in its own shade at the base, lit along the crown: never darker than distant land.
      vec3 base = haze * mix(vec3(0.9, 0.94, 1.08), vec3(0.97, 0.9, 0.9), warm);
      vec3 crown = haze * vec3(1.14, 1.07, 1.0) + mix(vec3(0.05, 0.04, 0.05), vec3(0.28, 0.13, 0.03), warm);
      vec3 bank = mix(base, crown, smoothstep(0.25, 0.9, height + (curl - 0.5) * 0.5));
      float density = smoothstep(0.18, 0.62, shape + (puff - 0.5) * 0.5);
      light = mix(light, bank, body * density * seaward * 0.9 * smoothstep(-0.004, 0.003, direction.y));
    }
    gl_FragColor = vec4(min(light, vec3(60.0)), 0.0);
  }`;

function noiseTexture(): THREE.DataTexture {
  const texture = new THREE.DataTexture(cloudNoise(), NOISE_SIZE, NOISE_SIZE);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function createSkyDome(
  uniforms: Record<string, THREE.IUniform>, detail: THREE.Texture,
): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      ...uniforms, ...skyMotion, ...contrailUniforms(),
      uDetail: { value: detail }, uCloud: { value: noiseTexture() },
    },
    vertexShader: SKY_VERTEX,
    fragmentShader: FRAGMENT,
  });
  bindAtmosphere(material.uniforms);
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  return mesh;
}
