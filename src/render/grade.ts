/**
 * The last pass: speed blur, bloom, sun shafts, lens glare, exposure, filmic
 * tone curve, golden-hour colour grade, vignette and grain.
 */
import * as THREE from 'three';
import { PHOTO_GLSL, photoUniforms } from '../photo/filters';
import { lens } from '../world/conditions/lens';
import { fullscreenPass } from './fullscreen';

/** Tests how much of the sun is in the open: three vertices instead of every pixel. */
const VERTEX = /* glsl */ `
uniform sampler2D uScene;
uniform vec2 uSun;
uniform float uSunStrength;
uniform float uAspect;
varying vec2 vUv;
varying float vOpen;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  float open = 0.0;
  if (uSunStrength > 0.0) {
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 2.39996;
      vec2 at = uSun + vec2(cos(a) / uAspect, sin(a)) * 0.0065 * sqrt(float(i) + 0.5);
      // Off screen counts as half open: the light still reaches the lens.
      bool inside = all(greaterThan(at, vec2(0.0))) && all(lessThan(at, vec2(1.0)));
      vec4 c = inside ? textureLod(uScene, at, 0.0) : vec4(1.0, 1.0, 1.0, 0.5);
      open += (1.0 - c.a) * smoothstep(0.6, 4.0, max(c.r, c.g));
    }
  }
  vOpen = open / 12.0;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform sampler2D uShafts;
uniform vec2 uSun;
uniform float uSunStrength;
uniform float uShaftStrength;
uniform float uBlur;
uniform float uTime;
uniform float uAspect;
uniform float uExposure;
uniform float uNight;
varying vec2 vUv;
varying float vOpen;
${PHOTO_GLSL}

// Narkowicz / Hill fit of the ACES filmic curve.
vec3 filmic(vec3 c) {
  const mat3 input_ = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 output_ = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = input_ * c;
  vec3 a = c * (c + 0.0245786) - 0.000090537;
  vec3 b = c * (0.983729 * c + 0.4329510) + 0.238081;
  return clamp(output_ * (a / b), 0.0, 1.0);
}

/** A soft disc reflected between lens elements, mirrored through the centre. */
vec3 ghost(vec2 p, vec2 sun, float along, float radius, vec3 tint) {
  float d = length(p - sun * along) / radius;
  return tint * smoothstep(1.0, 0.72, d) * (0.35 + 0.65 * smoothstep(0.35, 0.95, d));
}

vec3 lensGlare(vec2 uv) {
  vec2 p = (uv - 0.5) * vec2(uAspect, 1.0);
  vec2 sun = (uSun - 0.5) * vec2(uAspect, 1.0);
  vec2 away = p - sun;
  float d = length(away);
  // Veiling light around the sun and a thin horizontal streak.
  vec3 glare = vec3(1.0, 0.62, 0.3) * (exp(-d * 8.0) * 0.13 + exp(-d * 3.0) * 0.012);
  glare += vec3(1.0, 0.55, 0.28) * exp(-abs(away.y) * 190.0) * exp(-abs(away.x) * 3.4) * 0.16;
  vec3 ghosts = ghost(p, sun, -0.42, 0.052, vec3(0.05, 0.11, 0.16))
    + ghost(p, sun, -0.74, 0.021, vec3(0.18, 0.12, 0.05))
    + ghost(p, sun, 0.46, 0.014, vec3(0.1, 0.17, 0.09))
    + ghost(p, sun, -1.18, 0.11, vec3(0.045, 0.025, 0.06));
  return glare * (0.3 + 0.7 * vOpen) + ghosts * vOpen * vOpen * 0.42;
}

void main() {
  vec2 fromCentre = vUv - vec2(0.5, 0.47);
  vec4 seen = texture(uScene, vUv);
  vec3 colour = seen.rgb;
  float edge = smoothstep(0.16, 0.66, length(fromCentre * vec2(uAspect * 0.72, 1.0)));
  float reach = uBlur * edge;
  if (reach > 0.0005) {
    float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    vec3 sum = colour;
    for (int i = 1; i <= 6; i++) {
      sum += texture(uScene, vUv - fromCentre * reach * (float(i) - jitter * 0.8) / 6.0).rgb;
    }
    colour = sum / 7.0;
  }
  colour += texture(uBloom, vUv).rgb * 0.072;
  if (uSunStrength > 0.0) {
    // Rays hang in the open air; across anything solid and near they only haze it.
    // Alpha is clamped because glows such as the lighthouse beam add to it, and a
    // value above 1 would turn the rays negative.
    float open_ = 1.0 - 0.82 * clamp(seen.a, 0.0, 1.0);
    colour += texture(uShafts, vUv).rgb * vec3(1.0, 0.74, 0.46) * 0.46 * uSunStrength * uShaftStrength * open_;
    colour += lensGlare(vUv) * uSunStrength;
  }
  // The eye stops down a little when it faces the sun.
  float exposure = (0.94 - 0.2 * uSunStrength * (0.55 + 0.45 * vOpen)) * uExposure;
  colour = filmic(colour * exposure);

  float light = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  // Night vision: in the dark, colour drains and what is left turns blue.
  colour = mix(colour, vec3(light) * vec3(0.72, 0.9, 1.3), uNight * 0.6 * (1.0 - smoothstep(0.0, 0.3, light)));
  // Teal in the shade, amber in the light.
  colour *= mix(vec3(0.93, 1.0, 1.09), vec3(1.06, 0.995, 0.91), smoothstep(0.04, 0.72, light));
  // Lift muted colours more than vivid ones.
  float high = max(colour.r, max(colour.g, colour.b));
  float chroma = high - min(colour.r, min(colour.g, colour.b));
  colour = mix(vec3(light), colour, 1.2 - 0.2 * smoothstep(0.0, 0.5, chroma));
  colour *= 1.0 - 0.24 * smoothstep(0.38, 0.95, length(fromCentre));
  colour = pow(max(colour, 0.0), vec3(1.0 / 2.2));
  colour = mix(colour, colour * colour * (3.0 - 2.0 * colour), 0.15);
  // Open the deepest shadows so the car and the cliffs keep their detail.
  float toe = 1.0 - clamp(dot(colour, vec3(0.333)) * 2.6, 0.0, 1.0);
  colour += vec3(0.012, 0.019, 0.027) * toe * toe;
  colour = photoLook(colour, fromCentre);
  float grain = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(41.1, 289.7))) * 27183.19);
  gl_FragColor = vec4(colour + (grain - 0.5) / 160.0, 1.0);
}`;

export const createGradePass = (): THREE.ShaderMaterial => fullscreenPass(FRAGMENT, {
  uScene: { value: null }, uBloom: { value: null }, uShafts: { value: null },
  uSun: { value: new THREE.Vector2(0.5, 0.5) }, uSunStrength: { value: 0 }, uShaftStrength: { value: 1 },
  uBlur: { value: 0 }, uTime: { value: 0 }, uAspect: { value: 1.6 },
  uExposure: lens.uExposure, uNight: lens.uNight, ...photoUniforms,
}, { vertexShader: VERTEX });
