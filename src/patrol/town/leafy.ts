/** Leaves for shapes without any: shrubs, hedges, vines and ivy are plain mounds and walls, given
 * leaves about a hand across, and ragged edges, as each pixel is coloured. */
import * as THREE from 'three';
import { hazed } from '../../world/atmosphere';

/** `leafAt` finds the leaf over a point: its own random direction, and how near its middle the point is. */
export const LEAF_GLSL = /* glsl */ `
  vec3 leafHash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
  }
  vec4 leafAt(vec3 q) {
    vec3 base = floor(q - 0.5);
    float best = 9.0;
    vec3 which = vec3(0.5);
    for (int k = 0; k < 8; k++) {
      vec3 cell = base + vec3(k & 1, (k >> 1) & 1, k >> 2);
      vec3 roll = leafHash(cell);
      vec3 to = cell + 0.2 + 0.6 * roll - q;
      float d = dot(to, to);
      if (d < best) { best = d; which = roll; }
    }
    return vec4(which, 1.0 - smoothstep(0.02, 0.5, best));
  }
`;

/** Leaves to the metre. */
const FINE = 11;

/** For instanced mounds and blocks: takes their vertex and instance colours. */
export function leafyMaterial(vertexColors = true): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85, vertexColors });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLeaf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLeaf = (instanceMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vLeaf;\n${LEAF_GLSL}`)
      .replace('#include <normal_fragment_begin>', /* glsl */ `#include <normal_fragment_begin>
        {
          vec3 q = vLeaf * ${FINE.toFixed(1)};
          // Clumps of growth in light and shade, broad enough to show where the leaves no longer do.
          float wide = length(fwidth(vLeaf));
          float clump = sin(vLeaf.x * 6.1 + 2.0 * sin(vLeaf.z * 3.7)) * sin(vLeaf.z * 5.3 + 2.0 * sin(vLeaf.y * 4.9 + vLeaf.x * 2.3));
          diffuseColor.rgb *= mix(0.72, 0.8 + 0.42 * clump, 1.0 - smoothstep(0.25, 0.9, wide));
          // Leaves smaller than a pixel would only shimmer.
          float seen = 1.0 - smoothstep(0.35, 1.1, length(fwidth(q)));
          if (seen > 0.01) {
            vec4 leaf = leafAt(q);
            float facing = dot(normal, normalize(vViewPosition));
            if (facing < 0.45 * leaf.x * seen) discard;
            diffuseColor.rgb *= mix(vec3(1.0), (0.5 + 0.75 * leaf.y) * mix(0.45, 1.1, leaf.w) * vec3(1.0 + 0.25 * (leaf.z - 0.5), 1.0, 0.9), seen);
            normal = normalize(normal + (leaf.xyz - 0.5) * 1.1 * seen);
          }
        }`);
  };
  return hazed(material);
}
