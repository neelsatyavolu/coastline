import { SHORE_GLSL } from './shoreField';
import { SURF_GLSL } from './surf';
import { WAVE_GLSL } from './waves';

export const waterVertex = /* glsl */ `
${WAVE_GLSL}
${SURF_GLSL}
${SHORE_GLSL}
uniform float uTime;
uniform float uSpacing;
uniform sampler2D uFoamMap;
varying vec3 vWorld;
varying vec2 vBase;
/** x: gusts that darken the surface, y: broad patches of cloud light. */
varying vec2 vWeather;

void main() {
  vec2 base = (modelMatrix * vec4(position, 1.0)).xz;
  float spacing = length(position.xz) * uSpacing + 0.15;
  vec4 shore = shoreSample(base);
  float offshore = min(shore.x, shore.y + 5.0);
  // Swell loses its height in the shallows, so it never swallows the rocks.
  float calm = mix(1.0, 0.35 + 0.65 * smoothstep(-2.0, 55.0, offshore), shore.w);
  vec3 p = vec3(base.x, 0.0, base.y);
  for (int i = 0; i < WAVE_COUNT; i++) {
    vec4 a = WAVE_A[i];
    vec3 b = WAVE_B[i];
    float fade = 1.0 - smoothstep(b.z * 0.22, b.z * 0.46, spacing);
    if (fade <= 0.0) continue;
    float theta = dot(a.xy, base) - a.w * uTime + b.x;
    float amplitude = a.z * fade * calm;
    p.y += amplitude * cos(theta);
    p.xz -= normalize(a.xy) * amplitude * b.y * sin(theta) * smoothstep(0.0, 25.0, offshore);
  }
  // The breaker: a ridge that stands up as it nears the rocks.
  if (shore.w > 0.0 && shore.x < 70.0 && shore.x > -6.0) {
    float s = uOrigin - base.y;
    // The same noise as the foam, so the lip stands where the white water is.
    float clump = textureLod(uFoamMap, base / 60.0 + uTime * vec2(0.006, 0.001), 0.0).b;
    // It fades at the rock so the hit stays in step with the wash and spray.
    float cycle = surfCycle(shore.x + (clump - 0.5) * 9.0 * smoothstep(2.0, 14.0, shore.x), s, uTime);
    float ridge = smoothstep(0.7, 0.985, cycle) + (1.0 - smoothstep(0.0, 0.16, cycle)) * step(cycle, 0.5);
    float grow = smoothstep(62.0, 20.0, shore.x) * smoothstep(-1.0, 7.0, shore.x);
    float set_ = 0.65 + 0.35 * sin(s * 0.0245437 + uTime * 0.21);
    // Crests rise and sag along their length.
    float uneven = 0.45 + 1.1 * textureLod(uFoamMap, base.yx / 32.0 + vec2(0.21, 0.63), 0.0).b;
    p.y += ridge * grow * set_ * uneven * 1.15 * shore.w * (1.0 - smoothstep(2.0, 6.0, spacing));
  }
  // Far too broad to need working out per pixel.
  vWeather = vec2(
    textureLod(uFoamMap, vec2(base.x / 640.0 + uTime * 0.0045, base.y / 320.0), 3.0).b,
    textureLod(uFoamMap, base / 960.0 + uTime * vec2(0.0007, 0.0002), 3.0).b);
  vBase = base;
  vWorld = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
