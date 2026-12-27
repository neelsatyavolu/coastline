/** Shaders for lamp glows, their reflections on a wet road, beam pools and beams in the air. */

/** Haze between the eye and a lamp, as the scene's own haze works it out. */
const HAZE = /* glsl */ `
uniform float uHazeDensity;
uniform float uHazeStart;
float hazeThrough(float dist) {
  return exp(-pow(max(0.0, dist - uHazeStart) * uHazeDensity, 1.15));
}
`;

export const GLOW_VERTEX = /* glsl */ `
attribute vec3 aPos;
attribute vec3 aAim;
attribute vec4 aTint;
attribute float aFlag;
uniform float uPixel;
uniform float uScatter;
${HAZE}
varying vec2 vUv;
varying vec3 vColour;
varying float vFlag;
void main() {
  vec3 toEye = cameraPosition - aPos;
  float dist = length(toEye);
  vec3 eye = toEye / max(dist, 0.001);
  // Lamps are brightest looking into them; tail lamps are seen from most angles.
  float aimed = dot(aAim, aAim) > 0.0 ? smoothstep(-0.25, 0.85, dot(aAim, eye)) : 1.0;
  float reflection = step(0.5, aFlag);
  // Drawn in front of the housing (or the road) so the body does not hide it.
  vec4 view = viewMatrix * vec4(aPos + eye * mix(0.3, 1.2, reflection), 1.0);
  float wanted = aTint.w * (1.0 + uScatter);
  float least = uPixel * -view.z * 4.0;
  float size = max(wanted, least);
  float energy = max(wanted * wanted / (size * size), 0.3);
  vec2 corner = position.xy;
  vec2 extent = reflection > 0.5 ? vec2(size * 0.9, size * 7.0) : vec2(size);
  if (reflection > 0.5) corner.y -= 0.42;
  view.xy += corner * extent;
  gl_Position = projectionMatrix * view;
  vUv = position.xy * 2.0;
  vFlag = reflection;
  vColour = aTint.rgb * aimed * energy * hazeThrough(dist) * mix(1.0, 0.3, reflection);
}`;

export const GLOW_FRAGMENT = /* glsl */ `
uniform float uScatter;
varying vec2 vUv;
varying vec3 vColour;
varying float vFlag;
void main() {
  float r2 = dot(vUv, vUv);
  float light = vFlag > 0.5
    ? exp(-vUv.x * vUv.x * 7.0) * exp(-(vUv.y + 0.6) * (vUv.y + 0.6) * 1.6)
    : exp(-r2 * 38.0) * 3.0 + exp(-r2 * 7.0) * (0.22 + uScatter * 0.5);
  gl_FragColor = vec4(vColour * light, 0.0);
}`;

export const POOL_VERTEX = /* glsl */ `
attribute vec3 aOrigin;
attribute vec3 aForward;
attribute float aPower;
uniform float uLength;
${HAZE}
varying vec2 vLocal;
varying float vPower;
void main() {
  vec3 right = normalize(vec3(-aForward.z, 0.0, aForward.x));
  float along = position.y;
  float halfWidth = mix(1.1, 6.0, along);
  vec3 world = aOrigin + aForward * along * uLength + right * position.x * halfWidth;
  vLocal = vec2(position.x, along);
  vPower = aPower * hazeThrough(distance(cameraPosition, world));
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

export const POOL_FRAGMENT = /* glsl */ `
uniform vec3 uColour;
varying vec2 vLocal;
varying float vPower;
void main() {
  float t = clamp(vLocal.y, 0.0, 1.0);
  float fall = smoothstep(0.0, 0.06, t) * pow(1.0 - t, 2.2) / (0.25 + t * 3.0);
  float across = exp(-vLocal.x * vLocal.x * 2.2);
  gl_FragColor = vec4(uColour * fall * across * vPower, 0.0);
}`;

export const CONE_VERTEX = /* glsl */ `
uniform float uScatter;
${HAZE}
varying float vAlong;
varying vec3 vNormal;
varying vec3 vToEye;
varying float vFade;
void main() {
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  // Stretched along the beam, so the normal is squeezed by as much.
  mat3 turn = mat3(modelMatrix * instanceMatrix);
  vNormal = turn * (normal / vec3(dot(turn[0], turn[0]), dot(turn[1], turn[1]), dot(turn[2], turn[2])));
  vToEye = cameraPosition - world.xyz;
  vAlong = -position.z;
  vFade = hazeThrough(length(vToEye));
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

export const CONE_FRAGMENT = /* glsl */ `
uniform vec3 uColour;
uniform float uScatter;
varying float vAlong;
varying vec3 vNormal;
varying vec3 vToEye;
varying float vFade;
void main() {
  float along = clamp(vAlong, 0.0, 1.0);
  // Worked out for every pixel: a beam passing close by is a few huge triangles.
  float dist = length(vToEye);
  float edge = abs(dot(normalize(vNormal), vToEye / max(dist, 0.001)));
  float near = smoothstep(1.0, 14.0, dist);
  float body = pow(clamp(edge, 0.0, 1.0), 2.5) * smoothstep(0.0, 0.08, along) * pow(1.0 - along, 1.6);
  gl_FragColor = vec4(uColour * body * uScatter * near * vFade, 0.0);
}`;
