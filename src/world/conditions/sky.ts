/**
 * Skies for the conditions that are not the photographed sunset: drawn over the
 * sky dome, and baked into a small panorama that the sea reflects and the
 * scene's ambient light and reflections are made from.
 */
import * as THREE from 'three';
import type { Rgb, SkyLook } from './presets';

export const skyUniforms = {
  uCondSky: { value: 0 },
  uSkyZenith: { value: new THREE.Color() },
  uSkyHorizon: { value: new THREE.Color() },
  uSkyGlow: { value: new THREE.Color() },
  uGlowSpread: { value: 0 },
  uStars: { value: 0 },
  uMoon: { value: 0 },
  uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
  uCloudCover: { value: 0 },
  uCloudLit: { value: new THREE.Color() },
  uCloudShade: { value: new THREE.Color() },
};

export function setSkyLook(look: SkyLook, moon: THREE.Vector3): void {
  const u = skyUniforms;
  u.uCondSky.value = 1;
  u.uSkyZenith.value.fromArray(look.zenith);
  u.uSkyHorizon.value.fromArray(look.horizon);
  u.uSkyGlow.value.fromArray(look.glow);
  u.uGlowSpread.value = look.glowSpread;
  u.uStars.value = look.stars;
  u.uMoon.value = look.moon;
  u.uMoonDir.value.copy(moon);
  u.uCloudCover.value = look.cloud;
  u.uCloudLit.value.fromArray(look.cloudLit);
  u.uCloudShade.value.fromArray(look.cloudShade);
}

const SKY_GLSL = /* glsl */ `
uniform float uCondSky;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyGlow;
uniform float uGlowSpread;
uniform float uStars;
uniform float uMoon;
uniform vec3 uMoonDir;
uniform float uCloudCover;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;

float condHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

vec3 conditionsSky(vec3 direction, vec2 deck, float t) {
  float up = max(direction.y, 0.0);
  vec2 flatDir = normalize(direction.xz + vec2(1e-5));
  // Rounding can take it just below 0 straight away from the sun, where its powers are not numbers: a line of white dots.
  float towards = max(dot(flatDir, normalize(uSunDisc.xz)) * 0.5 + 0.5, 0.0);
  vec3 sky = mix(uSkyHorizon, uSkyZenith, pow(smoothstep(0.0, 0.65, up), 0.55));
  sky += uSkyGlow * pow(towards, mix(9.0, 1.4, uGlowSpread)) * exp(-up * mix(10.0, 3.5, uGlowSpread));

  float clear = smoothstep(0.015, 0.22, up);
  if (uStars > 0.0) {
    // A faint band of the galaxy, then the stars, one at most in each cell of the sphere.
    float band = exp(-pow(dot(direction, vec3(0.42, 0.55, 0.72)), 2.0) * 22.0);
    float dust = texture(uCloud, direction.xz / (up + 0.4) * 0.6).r;
    sky += vec3(0.010, 0.012, 0.018) * band * smoothstep(0.3, 0.8, dust) * uStars * clear;
    vec3 p = direction * 270.0;
    vec3 cell = floor(p);
    float h = condHash(cell);
    if (h > 0.982) {
      vec3 centre = cell + 0.5 + (vec3(condHash(cell + 1.7), condHash(cell + 3.1), condHash(cell + 5.3)) - 0.5) * 0.5;
      float d = length(p - centre);
      float bright = pow((h - 0.982) / 0.018, 3.0);
      float twinkle = 0.8 + 0.2 * sin(t * 2.7 + h * 913.0);
      vec3 tint = mix(vec3(0.75, 0.85, 1.25), vec3(1.25, 1.0, 0.8), condHash(cell + 9.1));
      sky += tint * exp(-d * d * 14.0) * (0.05 + bright * 2.6) * twinkle * uStars * clear;
    }
  }
  if (uMoon > 0.0) {
    float m = dot(direction, uMoonDir);
    float disc = smoothstep(0.99988, 0.99991, m);
    vec3 across = direction - uMoonDir * m;
    float maria = texture(uCloud, across.xz * 40.0 + across.y * 23.0).g;
    vec3 face = vec3(1.0, 0.96, 0.88) * (5.5 - 2.4 * smoothstep(0.35, 0.7, maria));
    sky = mix(sky, face * uMoon, disc);
    sky += vec3(0.55, 0.62, 0.8) * (exp((m - 1.0) * 2600.0) * 0.5 + exp((m - 1.0) * 60.0) * 0.035) * uMoon;
  }
  if (uCloudCover > 0.0) {
    float cover = texture(uCloud, deck * 0.045 + t * 0.0006).a;
    float body = texture(uCloud, deck * 0.13 + t * vec2(0.0021, 0.0009)).r * 0.6
      + texture(uCloud, deck * 0.37 + t * vec2(0.004, 0.0017)).b * 0.4;
    float shape = body * 0.55 + cover * 0.45;
    float density = smoothstep(0.93 - uCloudCover * 0.75, 1.02 - uCloudCover * 0.6, shape);
    density = mix(density, 1.0, smoothstep(0.85, 1.0, uCloudCover) * 0.8);
    float lit = pow(towards, 3.0) * (1.0 - smoothstep(0.0, 0.5, up)) + (1.0 - body) * 0.35;
    if (uMoon > 0.0) lit += exp((dot(direction, uMoonDir) - 1.0) * 14.0) * 0.8;
    vec3 cloud = mix(uCloudShade, uCloudLit, clamp(lit, 0.0, 1.0));
    sky = mix(sky, cloud, density * smoothstep(0.0, 0.06, up));
  }
  // Thick air hides the horizon higher up the sky.
  return mix(sky, hazeColour(direction), 1.0 - smoothstep(-0.002, 0.07 + uHazeDensity * 14.0, direction.y));
}
`;

const FINAL = 'gl_FragColor = vec4(min(light, vec3(60.0)), 0.0);';

/** Teaches the sky dome to draw these skies; once only. Golden is untouched while uCondSky is 0. */
export function patchSkyDome(material: THREE.ShaderMaterial): void {
  if (material.userData.conditions) return;
  material.userData.conditions = true;
  Object.assign(material.uniforms, skyUniforms);
  const source = material.fragmentShader;
  if (!source.includes(FINAL) || !source.includes('void main()')) {
    console.warn('Conditions: the sky dome shader has changed; skies stay photographed.');
    return;
  }
  material.fragmentShader = source
    .replace('void main()', `${SKY_GLSL}\nvoid main()`)
    .replace(FINAL, `if (uCondSky > 0.5) light = conditionsSky(direction, deck, t);\n${FINAL}`);
  material.needsUpdate = true;
}

const mix = (a: Rgb, b: Rgb, t: number): [number, number, number] =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The same sky without stars or cloud detail, as a small panorama laid out like the photograph. */
export function skyPanorama(look: SkyLook, haze: Rgb, sunDisc: THREE.Vector3, moon: THREE.Vector3, yaw: number): THREE.DataTexture {
  const width = 128;
  const height = 64;
  const data = new Uint16Array(width * height * 4);
  const sunFlat = Math.hypot(sunDisc.x, sunDisc.z) || 1;
  const cloudMid = mix(look.cloudShade, look.cloudLit, 0.4);
  for (let j = 0; j < height; j++) {
    const elevation = ((j + 0.5) / height - 0.5) * Math.PI;
    const y = Math.sin(elevation);
    const up = Math.max(0, y);
    for (let i = 0; i < width; i++) {
      const phi = ((i + 0.5) / width - 0.5 - yaw) * Math.PI * 2;
      const x = Math.cos(elevation) * Math.cos(phi);
      const z = Math.cos(elevation) * Math.sin(phi);
      const flat = Math.hypot(x, z) || 1;
      const towards = Math.max(0, ((x * sunDisc.x + z * sunDisc.z) / (flat * sunFlat)) * 0.5 + 0.5);
      let c = mix(look.horizon, look.zenith, Math.pow(smooth(0, 0.65, up), 0.55));
      const glow = Math.pow(towards, 9 + (1.4 - 9) * look.glowSpread) * Math.exp(-up * (10 + (3.5 - 10) * look.glowSpread));
      c = [c[0] + look.glow[0] * glow, c[1] + look.glow[1] * glow, c[2] + look.glow[2] * glow];
      const m = x * moon.x + y * moon.y + z * moon.z;
      const halo = look.moon * Math.exp((m - 1) * 30) * 0.12;
      c = [c[0] + 0.55 * halo, c[1] + 0.62 * halo, c[2] + 0.8 * halo];
      c = mix(c, cloudMid, look.cloud * 0.7 * smooth(0, 0.06, up));
      c = mix(c, haze, 1 - smooth(-0.002, 0.07, y));
      // Below the horizon: dim ground, as the photograph's probe does.
      if (y < 0) c = mix(c, [haze[0] * 0.35, haze[1] * 0.33, haze[2] * 0.3], smooth(0, -0.25, y));
      const k = (j * width + i) * 4;
      data[k] = THREE.DataUtils.toHalfFloat(c[0]);
      data[k + 1] = THREE.DataUtils.toHalfFloat(c[1]);
      data[k + 2] = THREE.DataUtils.toHalfFloat(c[2]);
      data[k + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.wrapS = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
