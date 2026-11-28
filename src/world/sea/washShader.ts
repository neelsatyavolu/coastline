/** Foam rushing up the foot of the cliffs and draining back. */
import { ATMOSPHERE_GLSL } from '../atmosphere';
import { SURF_GLSL } from './surf';

export const WASH_VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

export const WASH_FRAGMENT = /* glsl */ `
${ATMOSPHERE_GLSL}
${SURF_GLSL}
uniform float uTime;
uniform sampler2D uFoamMap;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  float level = vUv.x;
  float s = vUv.y;
  float cycle = surfCycle(0.0, s, uTime);
  float surge = runUp(cycle);
  float clump = texture(uFoamMap, vec2(s / 48.0, uTime * 0.013)).b;
  // 1 where the sheet lies on a beach, 0 where it clings to a steep face.
  vec3 face = cross(dFdx(vWorld), dFdy(vWorld));
  float flat_ = smoothstep(0.72, 0.96, abs(face.y) / max(length(face), 1e-6));
  float top = 0.25 + surge * max(0.4, 0.8 + (clump - 0.4) * 5.5) * mix(1.0, 0.45, flat_);
  // Height alone smears the lace where the ground is flat, so distance across
  // the shore carries it too.
  float rise = level + vWorld.x * 0.75 * flat_;
  // The lace slides back down as the water drains.
  float lace = texture(uFoamMap, vec2(s / 8.0, rise / 5.0 + cycle * 0.55)).r;
  float fine = texture(uFoamMap, vec2(rise / 2.5 + cycle * 0.8, s / 3.0)).r;
  float pattern = lace * 0.65 + fine * 0.35;
  float under = 1.0 - smoothstep(top - 0.35, top + 0.25, level);
  float edge = exp(-pow((level - top) * 2.6, 2.0)) * (1.0 - smoothstep(0.12, 0.4, cycle));
  float body = under * mix(1.0, 0.62, clamp(level / top, 0.0, 1.0));
  // The rock stays glossy and streaked for a moment after the water leaves.
  float streak = texture(uFoamMap, vec2(s / 6.0, level / 32.0 + uTime * 0.025)).b;
  float drain = (1.0 - smoothstep(top, top + 1.5, level)) * smoothstep(0.58, 0.8, streak)
    * smoothstep(0.12, 0.45, cycle) * lace * 0.4;
  float amount = clamp(max(body, edge), 0.0, 1.0);
  float alpha = smoothstep(1.0 - amount, 1.3 - amount * 0.82, pattern) * smoothstep(0.0, 0.18, amount);
  // Fades out towards the waterline so the sea's own foam takes over.
  float ragged = level + (pattern - 0.5) * 0.8 + (clump - 0.5) * 0.7 * flat_;
  alpha = max(alpha, drain * (1.0 - under)) * smoothstep(-0.15, 0.85 + 0.45 * flat_, ragged)
    * (1.0 - smoothstep(3.4, 4.4, level));
  // On sand the run-up is a thin sheet that the beach shows through.
  alpha *= 1.0 - flat_ * (0.25 + 0.4 * clamp(level / top, 0.0, 1.0));
  if (alpha < 0.004) discard;
  vec3 colour = vec3(0.7, 0.69, 0.68) * (0.72 + 0.45 * fine);
  gl_FragColor = vec4(applyHaze(colour, vWorld), alpha * 0.93);
}`;
