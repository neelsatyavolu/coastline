/** Shaders for falling rain, tyre spray and the windscreen. */

export const DROP_VERTEX = /* glsl */ `
attribute vec4 aSeed;
uniform vec3 uCentre;
uniform vec3 uBox;
uniform float uTime;
uniform vec3 uFall;
uniform vec3 uCarVelocity;
uniform float uNear;
uniform vec3 uBeamPos;
uniform vec3 uBeamDir;
uniform float uBeamPower;
uniform vec3 uRoof;
varying float vAlpha;
varying float vLit;
varying float vSide;
void main() {
  vec3 fall = uFall * (0.85 + 0.3 * aSeed.w);
  vec3 p = aSeed.xyz * uBox + fall * uTime;
  vec3 local = mod(p - uCentre + uBox * 0.5, uBox) - uBox * 0.5;
  p = uCentre + local;
  // Each drop is a streak: how far it moves past the camera while the shutter is open.
  vec3 tail = p - (fall - uCarVelocity) * 0.016;
  vec4 head = viewMatrix * vec4(p, 1.0);
  vec4 end = viewMatrix * vec4(tail, 1.0);
  // A streak may not reach behind the camera, where it would smear across the picture.
  if (end.z > -0.3) end = head;
  vec4 view = mix(head, end, position.y);
  // Widen across the streak as it appears on screen.
  vec2 onScreen = end.xy / -end.z - head.xy / -head.z;
  vec2 widen = length(onScreen) > 1e-5 ? normalize(vec2(-onScreen.y, onScreen.x)) : vec2(1.0, 0.0);
  view.xy += widen * position.x * max(0.007, -view.z * 0.0016);
  gl_Position = projectionMatrix * view;
  vec3 edge = abs(local) / (uBox * 0.5);
  float far = 1.0 - smoothstep(0.7, 1.0, max(edge.x, max(edge.y, edge.z)));
  float near = smoothstep(uNear, uNear + 0.8, length(local));
  // No drop shows under a tunnel's roof, seen from inside or through its mouth.
  float roofed = step(p.z, uRoof.x) * step(uRoof.y, p.z) * step(p.y, uRoof.z);
  vAlpha = far * near * (1.0 - roofed);
  vec3 d = p - uBeamPos;
  float along = dot(d, uBeamDir);
  float across = length(d - uBeamDir * along);
  vLit = uBeamPower * smoothstep(0.5, 3.0, along) * (1.0 - smoothstep(10.0, 34.0, along))
    * exp(-across * across / pow(0.8 + along * 0.22, 2.0));
  vSide = position.x;
}`;

export const DROP_FRAGMENT = /* glsl */ `
uniform vec3 uAmbient;
uniform float uRain;
varying float vAlpha;
varying float vLit;
varying float vSide;
void main() {
  float core = 1.0 - vSide * vSide;
  vec3 colour = uAmbient * 2.2 + vec3(1.0, 0.94, 0.86) * vLit * 1.4;
  gl_FragColor = vec4(colour, core * vAlpha * uRain * (0.6 + min(vLit, 1.0) * 0.4));
}`;

export const SPRAY_VERTEX = /* glsl */ `
attribute vec4 aPuff;
attribute float aLife;
varying vec2 vUv;
varying float vAlpha;
void main() {
  vec4 view = viewMatrix * vec4(aPuff.xyz, 1.0);
  view.xy += position.xy * aPuff.w;
  gl_Position = projectionMatrix * view;
  vUv = position.xy * 2.0;
  vAlpha = aLife * (1.0 - aLife) * 4.0 * smoothstep(0.4, 2.0, -view.z);
}`;

export const SPRAY_FRAGMENT = /* glsl */ `
uniform vec3 uAmbient;
varying vec2 vUv;
varying float vAlpha;
void main() {
  float r2 = dot(vUv, vUv);
  gl_FragColor = vec4(uAmbient * 1.15, exp(-r2 * 3.5) * vAlpha * 0.34);
}`;

export const SCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const SCREEN_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uRain;
uniform float uSpeed;
uniform vec2 uSize;
uniform vec3 uAmbient;
varying vec2 vUv;
const float PERIOD = 1.3;
const float REACH = 0.62;

float screenHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float sweep(float t) {
  return 3.14159 * (0.5 - 0.5 * cos(6.28318 * t / PERIOD));
}

/** Seconds since the blade pivoting at uv point 'pivot' last passed this point. */
float sinceWiped(vec2 p, vec2 pivot) {
  vec2 d = (p - pivot) * uSize;
  if (length(d) > REACH * uSize.y * 1.55 || d.y < 0.0) return 99.0;
  float angle = atan(d.y, -d.x);
  float c = PERIOD / 6.28318 * acos(clamp(1.0 - 2.0 * angle / 3.14159, -1.0, 1.0));
  float now = mod(uTime, PERIOD);
  return min(mod(now - c, PERIOD), mod(now - (PERIOD - c), PERIOD));
}

/** Distance in metres from the point to one blade. */
float blade(vec2 p, vec2 pivot) {
  float a = sweep(uTime);
  vec2 dir = vec2(-cos(a), sin(a));
  vec2 d = (p - pivot) * uSize;
  float along = clamp(dot(d, dir), 0.0, REACH * uSize.y * 1.55);
  return length(d - dir * along);
}

void main() {
  vec2 left = vec2(0.2, 0.0), right = vec2(0.62, 0.0);
  float since = min(sinceWiped(vUv, left), sinceWiped(vUv, right));
  vec2 metres = vUv * uSize;
  // Air pushes the drops up the glass at speed.
  vec2 at = metres / 0.018 + vec2(0.0, min(since, 4.0) * uSpeed * 0.9);
  vec2 cell = floor(at);
  float h = screenHash(cell);
  float born = h * 3.0 / max(uRain, 0.05);
  vec4 colour = vec4(0.0);
  if (since > born) {
    vec2 centre = cell + 0.5 + (vec2(screenHash(cell + 3.7), screenHash(cell + 8.1)) - 0.5) * 0.5;
    vec2 d = at - centre;
    d.y /= 1.0 + min(uSpeed * 0.05, 1.4);
    float radius = 0.16 + 0.22 * screenHash(cell + 1.3);
    float r = length(d) / radius;
    if (r < 1.0) {
      float rim = smoothstep(0.55, 1.0, r);
      float glint = exp(-dot(d + vec2(0.06, -0.08), d + vec2(0.06, -0.08)) * 220.0);
      colour = vec4(uAmbient * (0.35 + rim * 0.55) + glint * 0.9, (0.18 + rim * 0.32) * min(1.0, uRain * 3.0));
    }
  }
  // A light film of water where nothing has wiped for a while.
  colour = mix(colour, vec4(uAmbient * 0.9, 0.12), (1.0 - colour.a) * smoothstep(0.6, 2.5, since) * uRain * 0.6);
  float edge = min(blade(vUv, left), blade(vUv, right));
  float arm = 1.0 - smoothstep(0.006, 0.011, edge);
  colour = mix(colour, vec4(vec3(0.012), 1.0), arm);
  gl_FragColor = colour;
}`;
