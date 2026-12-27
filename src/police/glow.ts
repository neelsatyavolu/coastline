/**
 * Soft shapes laid on the road, drawn in the shader rather than from a texture:
 * a round glow (pools of light, added to the scene) and a soft-edged rectangle
 * (the shadow under a car). Instanced meshes tint each copy with its colour.
 */
import * as THREE from 'three';

const VERTEX = /* glsl */ `
  uniform float uRect;
  varying vec2 vUv;
  varying vec3 vTint;
  void main() {
    vUv = uv;
    vTint = vec3(1.0);
    #ifdef USE_INSTANCING_COLOR
      vTint = instanceColor;
    #endif
    vec4 p = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      p = instanceMatrix * p;
    #endif
    vec4 view = modelViewMatrix * p;
    // Light is drawn a little towards the eye, so a road that stands a few centimetres
    // proud of the car's own plane does not cut the pool off in a straight line.
    if (uRect < 0.5) view.xyz *= 1.0 - (0.3 / max(length(view.xyz), 1.0) + 0.01);
    gl_Position = projectionMatrix * view;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 uColour;
  uniform float uOpacity;
  uniform float uRect;
  varying vec2 vUv;
  varying vec3 vTint;
  void main() {
    vec2 q = abs(vUv - 0.5) * 2.0;
    float a = uRect > 0.5
      ? smoothstep(1.0, 0.55, q.x) * smoothstep(1.0, 0.55, q.y)
      : pow(clamp(1.0 - dot(q, q), 0.0, 1.0), 1.5);
    gl_FragColor = vec4(uColour * vTint, a * uOpacity);
  }
`;

export type GlowMaterial = THREE.ShaderMaterial & { uniforms: { uColour: { value: THREE.Color }; uOpacity: { value: number }; uRect: { value: number } } };

/** `shape` round adds light; rectangle darkens (a shadow). */
export function glowMaterial(shape: 'round' | 'rectangle', colour: number, opacity: number): GlowMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { uColour: { value: new THREE.Color(colour) }, uOpacity: { value: opacity }, uRect: { value: shape === 'rectangle' ? 1 : 0 } },
    transparent: true,
    depthWrite: false,
    blending: shape === 'round' ? THREE.AdditiveBlending : THREE.NormalBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
  }) as GlowMaterial;
}
