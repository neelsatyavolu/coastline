/** A jet crossing high over the coast, drawn into the sky: no geometry, no draw call. */
import * as THREE from 'three';

/** Direction at a compass bearing (0 down the road, positive to the sea) and elevation. */
export function skyDirection(bearing: number, elevation: number): THREE.Vector3 {
  const b = THREE.MathUtils.degToRad(bearing);
  const e = THREE.MathUtils.degToRad(elevation);
  return new THREE.Vector3(Math.sin(b) * Math.cos(e), Math.sin(e), -Math.cos(b) * Math.cos(e));
}

/** An orthonormal frame on the great circle from `from` to `to`. */
export function trailFrame(from: THREE.Vector3, to: THREE.Vector3): { e1: THREE.Vector3; e2: THREE.Vector3; e3: THREE.Vector3 } {
  const e1 = from.clone().normalize();
  const e3 = new THREE.Vector3().crossVectors(e1, to).normalize();
  const e2 = new THREE.Vector3().crossVectors(e3, e1);
  return { e1, e2, e3 };
}

export function contrailUniforms(): Record<string, THREE.IUniform> {
  const { e1, e2, e3 } = trailFrame(skyDirection(-62, 9), skyDirection(34, 24));
  return { uTrailE1: { value: e1 }, uTrailE2: { value: e2 }, uTrailE3: { value: e3 } };
}

export const CONTRAIL_GLSL = /* glsl */ `
uniform vec3 uTrailE1;
uniform vec3 uTrailE2;
uniform vec3 uTrailE3;

vec3 contrail(vec3 sky, vec3 direction, float time, vec3 lit) {
  float off = dot(direction, uTrailE3);
  if (abs(off) > 0.03) return sky;
  float angle = atan(dot(direction, uTrailE2), dot(direction, uTrailE1));
  // The jet takes a few minutes to cross, then another follows.
  float head = mod(time * 0.0034 + 0.92, 2.6) - 0.25;
  float behind = head - angle;
  if (behind < -0.004 || behind > 0.95) return sky;
  float age = max(behind, 0.0);
  float ragged = texture(uCloud, vec2(angle * 3.1, off * 11.0)).b;
  float wander = (texture(uCloud, vec2(angle * 0.7 + 0.31, 0.5)).g - 0.5) * 0.012 * age;
  // Two engine streams that merge and spread as they age.
  float gap = 0.00105 * (1.0 - smoothstep(0.02, 0.14, age));
  float width = 0.00055 + age * 0.0078 * (0.55 + ragged * 0.9);
  float across = off + wander;
  float a = (across - gap) / width;
  float b = (across + gap) / width;
  float body = max(exp(-a * a), exp(-b * b));
  float fade = smoothstep(0.003, 0.016, behind) * pow(1.0 - age / 0.95, 1.4);
  float breakup = mix(1.0, smoothstep(0.2, 0.75, ragged), smoothstep(0.06, 0.4, age));
  sky = mix(sky, lit, clamp(body * fade * breakup * 0.85, 0.0, 1.0));
  // Sunlight catching the airframe.
  vec2 plane = vec2(behind * 0.8, across) / 0.0011;
  return sky + lit * exp(-dot(plane, plane)) * 1.6;
}
`;
