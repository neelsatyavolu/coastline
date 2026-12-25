/** The shared leaf shader for plant cards and near trees, all drawn with one atlas. */
import * as THREE from 'three';
import { bindAtmosphere } from './atmosphere';
import { ATLAS_CELL, ATLAS_COLUMNS, ATLAS_ROWS, FLOWER_CELLS } from './flora/atlas';

export interface FoliageTime { value: number }

interface FoliageOptions {
  readonly atlas: THREE.Texture;
  readonly sun: THREE.Vector3;
  readonly time: FoliageTime;
  /** Distance at which cards shrink away, or 0 to keep them. */
  readonly fade: number;
  /** Bark texture, for geometry that mixes trunk and leaves. */
  readonly bark?: THREE.Texture;
  /** Distances over which a near tree dissolves into its impostor. */
  readonly near?: THREE.IUniform<THREE.Vector2>;
  /** Distances from the camera over which leaves appear, so a crown never hides the car behind it. */
  readonly clear?: readonly [number, number];
  /** Scales `fade` while running. */
  readonly reach?: THREE.IUniform<number>;
}

/** Trunk colours by bark number: grey, cinnamon, pale gum, silvered deadwood. */
export const BARK_GLSL = /* glsl */ `
vec3 barkColour(vec3 scan, float kind) {
  vec3 grey = vec3(dot(scan, vec3(0.3, 0.55, 0.15)));
  if (kind < 0.5) return mix(scan, grey, 0.65) * vec3(1.65, 1.52, 1.36);
  if (kind < 1.5) return mix(scan, grey, 0.4) * vec3(0.95, 0.7, 0.56);
  if (kind < 2.5) return grey * vec3(2.4, 2.15, 1.8);
  return grey * vec3(1.8, 1.75, 1.65);
}
`;

/** Atlas lookup shared by the colour and shadow passes. */
const LEAF_UV = /* glsl */ `
vec2 atlasUv(float cell, vec2 uv) {
  vec2 inside = clamp(uv, 0.004, 0.996);
  return vec2((mod(cell, ${ATLAS_COLUMNS}.0) + inside.x) / ${ATLAS_COLUMNS}.0,
    (${ATLAS_ROWS - 1}.0 - floor(cell / ${ATLAS_COLUMNS}.0) + inside.y) / ${ATLAS_ROWS}.0);
}
`;

/** Mip levels thin out cut-outs; boost coverage to keep distant plants full. */
export const COVERAGE_GLSL = /* glsl */ `
float coverage(vec2 uv, vec2 size) {
  vec2 texels = fwidth(uv) * size;
  return 1.0 + max(0.0, log2(max(texels.x, texels.y))) * 0.3;
}
`;

/** A screen-space threshold, so one level of detail dissolves into the next. */
export const DISSOLVE_GLSL = /* glsl */ `
float dissolve() {
  return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
}
`;

/** Sunlight scattered through leaves, brightest when looking towards the sun. */
export const TRANSLUCENCY_GLSL = /* glsl */ `
vec3 throughLeaves(vec3 albedo, vec3 point, vec3 sun, float lit, float thin) {
  vec3 ray = normalize(point - cameraPosition);
  float through = pow(max(dot(ray, sun), 0.0), 3.0);
  vec3 light = vec3(0.0);
  #if NUM_DIR_LIGHTS > 0
    light = directionalLights[0].color;
  #endif
  return albedo * light * RECIPROCAL_PI * lit * (0.14 + through * thin * vec3(0.8, 0.68, 0.3));
}
`;

/** Cosines to the eye over which a tree's leaf card thins from gone to whole. */
export const EDGE_ON_GLSL = 'const vec2 EDGE_ON = vec2(0.1, 0.38);';

const flowerTest = `step(${FLOWER_CELLS.first - 0.5}, cell) * step(cell, ${FLOWER_CELLS.last + 0.5})`;

/**
 * Alpha-cut, wind-blown, backlit foliage. Per instance, `info` holds the atlas
 * cell, a tint and the baked sun visibility.
 */
export function foliageMaterial({ atlas, sun, time, fade, bark, near, reach, clear }: FoliageOptions): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaTest: 0.42 });
  material.alphaToCoverage = true;
  const tree = bark !== undefined;
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    Object.assign(shader.uniforms, {
      uAtlas: { value: atlas }, uTime: time, uSunWorld: { value: sun }, uBark: { value: bark ?? null },
      uNear: near ?? { value: new THREE.Vector2(1e6, 2e6) }, uReach: reach ?? { value: 1 },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform vec2 uNear;
        uniform float uReach;
        attribute vec3 info;
        attribute vec2 leafUv;
        attribute float cellOffset;
        attribute float shade;
        varying vec2 vLeaf;
        varying vec4 vLeafData;
        varying vec2 vBark;
        varying vec3 vWorldPoint;
        ${LEAF_UV}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float cell = cellOffset < -0.5 ? -1.0 : info.x + cellOffset;
        float isLeaf = step(-0.5, cell);
        vLeaf = isLeaf > 0.5 ? atlasUv(cell, leafUv) : leafUv;
        float height = clamp(position.y, 0.0, 1.0);
        // x: tint, y: sun, z: light within the plant, w: 1 for flowers.
        vLeafData = vec4(info.y, info.z, ${tree ? 'shade' : 'shade * mix(0.5, 1.5, smoothstep(0.0, 0.75, height))'}, ${flowerTest});
        vBark = vec2(isLeaf, -1.0 - cellOffset);
        vec3 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float gust = sin(uTime * 1.7 + root.x * 0.31 + root.z * 0.23) + 0.45 * sin(uTime * 3.9 + root.z * 0.7);
        ${tree
    ? `float flutter = sin(uTime * 4.3 + position.x * 31.0 + position.y * 47.0 + root.x) * 0.0022 * isLeaf;
        transformed.x += gust * 0.0045 * height * height + flutter;
        transformed.y += flutter * 0.7;
        float away = smoothstep(uNear.x, uNear.y, distance(root.xz, cameraPosition.xz));
        vLeafData.w = away;
        if (away >= 1.0) transformed = vec3(0.0);`
    : `float sway = gust * 0.07 * height * height;
        transformed.x += sway;
        transformed.z += sway * 0.5;`}
        ${fade > 0 ? `float far = distance(root, cameraPosition);
        float size = length(instanceMatrix[1].xyz);
        float limit = ${fade.toFixed(1)} * uReach * clamp(0.5 + size * 0.7, 0.6, 1.0);
        transformed *= 1.0 - smoothstep(limit * 0.68, limit, far);` : ''}
        vWorldPoint = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uAtlas;
        uniform sampler2D uBark;
        uniform vec3 uSunWorld;
        varying vec2 vLeaf;
        varying vec4 vLeafData;
        varying vec2 vBark;
        varying vec3 vWorldPoint;
        ${EDGE_ON_GLSL}
        ${BARK_GLSL}${COVERAGE_GLSL}${DISSOLVE_GLSL}`)
      .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>
        ${TRANSLUCENCY_GLSL}`)
      .replace('#include <map_fragment>', `
        ${tree ? 'if (dissolve() < vLeafData.w) discard;' : ''}
        ${clear ? `if (vBark.x > 0.5 && dissolve() >= smoothstep(${clear[0].toFixed(1)}, ${clear[1].toFixed(1)}, distance(vWorldPoint, cameraPosition))) discard;` : ''}
        vec4 leaf;
        if (vBark.x > 0.5) {
          leaf = texture(uAtlas, vLeaf);
          leaf.a *= coverage(vLeaf, vec2(${ATLAS_COLUMNS * ATLAS_CELL}.0, ${ATLAS_ROWS * ATLAS_CELL}.0));
          float warm = ${tree ? '0.45' : 'mix(1.0, 0.12, vLeafData.w)'};
          vec3 tone = mix(vec3(1.0), mix(vec3(0.78, 1.0, 0.82), vec3(1.42, 1.14, 0.68), vLeafData.x), warm);
          leaf.rgb *= tone * vLeafData.z * ${tree ? '1.08' : 'mix(0.95, 0.82, vLeafData.w)'};
          ${tree ? `// A card seen edge-on smears into a streak, so it thins away instead.
          vec3 facet = cross(dFdx(vWorldPoint), dFdy(vWorldPoint));
          float facing = abs(dot(facet, normalize(cameraPosition - vWorldPoint))) / max(length(facet), 1e-9);
          leaf.a *= smoothstep(EDGE_ON.x, EDGE_ON.y, facing);` : ''}
        } else {
          leaf = vec4(${bark ? 'barkColour(texture(uBark, vLeaf).rgb, floor(vBark.y + 0.5)) * vLeafData.z' : 'vec3(0.1)'}, 1.0);
        }
        diffuseColor *= leaf;
      `)
      // Both faces take the same upward-biased normal, as foliage lights softly.
      .replace('#include <normal_fragment_begin>', `
        vec3 normal = normalize(vNormal);
        vec3 nonPerturbedNormal = normal;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= vLeafData.y;
        reflectedLight.indirectDiffuse += throughLeaves(diffuseColor.rgb, vWorldPoint, uSunWorld,
          vLeafData.y, vBark.x * ${tree ? '1.2' : 'mix(1.0, 0.25, vLeafData.w)'});`);
  };
  material.customProgramCacheKey = () => `foliage-${fade}-${tree ? 'tree' : 'card'}${clear ? `-clear${clear.join('-')}` : ''}`;
  return material;
}

/** Shadow pass that respects the leaf cut-outs, so trees cast dappled shade. */
export function foliageDepthMaterial(atlas: THREE.Texture): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uAtlas = { value: atlas };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 info;
        attribute vec2 leafUv;
        attribute float cellOffset;
        varying vec3 vLeaf;
        ${LEAF_UV}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float cell = cellOffset < -0.5 ? -1.0 : info.x + cellOffset;
        vLeaf = cell < -0.5 ? vec3(0.0) : vec3(atlasUv(cell, leafUv), 1.0);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uAtlas;\nvarying vec3 vLeaf;')
      .replace('#include <map_fragment>', 'if (vLeaf.z > 0.5 && texture(uAtlas, vLeaf.xy).a < 0.3) discard;');
  };
  material.customProgramCacheKey = () => 'foliage-depth';
  return material;
}
