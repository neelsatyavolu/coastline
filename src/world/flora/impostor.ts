/**
 * Distant trees: each species is photographed once from its own near geometry
 * into an atlas, then drawn as a single camera-facing quad.
 */
import * as THREE from 'three';
import { bindAtmosphere } from '../atmosphere';
import { BARK_GLSL, COVERAGE_GLSL, DISSOLVE_GLSL, EDGE_ON_GLSL, TRANSLUCENCY_GLSL } from '../foliage';
import { ATLAS_COLUMNS, ATLAS_ROWS } from './atlas';
import { SPECIES, TREE_KINDS, type TreeKind } from './trees';

export const IMPOSTOR_VARIANTS = 2;
const COLUMNS = 4;
const ROWS = Math.ceil((TREE_KINDS.length * IMPOSTOR_VARIANTS) / COLUMNS);
const CELL = 384;
/** Vertical extent of every frame, in tree heights. */
export const FRAME_BOTTOM = -0.03;
export const FRAME_TOP = 1.08;

export const impostorCell = (kind: TreeKind, variant: number): number =>
  TREE_KINDS.indexOf(kind) * IMPOSTOR_VARIANTS + variant;

/** Draws every tree variant into one texture; `variants[kind][i]` is near geometry. */
export function bakeImpostors(
  renderer: THREE.WebGLRenderer, atlas: THREE.Texture, bark: THREE.Texture,
  variants: Record<TreeKind, readonly THREE.BufferGeometry[]>,
): THREE.Texture {
  const target = new THREE.WebGLRenderTarget(CELL * COLUMNS, CELL * ROWS, {
    colorSpace: THREE.SRGBColorSpace, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true,
  });
  target.texture.anisotropy = 4;
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uAtlas: { value: atlas }, uBark: { value: bark }, uCell: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform float uCell;
      attribute vec2 leafUv;
      attribute float cellOffset;
      attribute float shade;
      varying vec2 vLeaf;
      varying vec3 vData;
      varying vec3 vView;
      void main() {
        float isLeaf = step(-0.5, cellOffset);
        float cell = uCell + cellOffset;
        vec2 inside = clamp(leafUv, 0.004, 0.996);
        vLeaf = isLeaf > 0.5
          ? vec2((mod(cell, ${ATLAS_COLUMNS}.0) + inside.x) / ${ATLAS_COLUMNS}.0,
              (${ATLAS_ROWS - 1}.0 - floor(cell / ${ATLAS_COLUMNS}.0) + inside.y) / ${ATLAS_ROWS}.0)
          : leafUv;
        vData = vec3(isLeaf, shade, -1.0 - cellOffset);
        vView = (modelViewMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * vec4(vView, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform sampler2D uBark;
      varying vec2 vLeaf;
      varying vec3 vData;
      varying vec3 vView;
      ${EDGE_ON_GLSL}
      ${BARK_GLSL}
      void main() {
        vec3 colour;
        if (vData.x > 0.5) {
          vec4 leaf = textureLod(uAtlas, vLeaf, 1.0);
          // Edge-on cards are dropped here too, or the photograph keeps their streaks.
          vec3 facet = normalize(cross(dFdx(vView), dFdy(vView)));
          if (leaf.a * smoothstep(EDGE_ON.x, EDGE_ON.y, abs(facet.z)) < 0.35) discard;
          colour = leaf.rgb * vData.y * 1.25;
        } else {
          colour = barkColour(texture(uBark, vLeaf).rgb, floor(vData.z + 0.5)) * vData.y;
        }
        gl_FragColor = linearToOutputTexel(vec4(colour, 1.0));
      }`,
  });

  const scene = new THREE.Scene();
  const before = {
    target: renderer.getRenderTarget(),
    colour: renderer.getClearColor(new THREE.Color()),
    alpha: renderer.getClearAlpha(),
  };
  // Transparent texels carry a leaf-like colour so mip edges don't go black.
  renderer.setClearColor(new THREE.Color(0.07, 0.085, 0.035), 0);
  renderer.setRenderTarget(target);
  renderer.clear();
  target.scissorTest = true;
  for (const kind of TREE_KINDS) {
    const { frame, cell } = SPECIES[kind];
    const camera = new THREE.OrthographicCamera(-frame / 2, frame / 2, FRAME_TOP, FRAME_BOTTOM, 0.1, 10);
    camera.position.set(0, 0, 4);
    for (let variant = 0; variant < IMPOSTOR_VARIANTS; variant++) {
      const index = impostorCell(kind, variant);
      const x = (index % COLUMNS) * CELL;
      const y = Math.floor(index / COLUMNS) * CELL;
      target.viewport.set(x, y, CELL, CELL);
      target.scissor.set(x, y, CELL, CELL);
      renderer.setRenderTarget(target);
      material.uniforms.uCell!.value = cell;
      const mesh = new THREE.Mesh(variants[kind][variant]!, material);
      mesh.frustumCulled = false;
      scene.add(mesh);
      renderer.render(scene, camera);
      scene.remove(mesh);
    }
  }
  renderer.setRenderTarget(before.target);
  renderer.setClearColor(before.colour, before.alpha);
  material.dispose();
  return target.texture;
}

/** One unit-wide quad covering a frame. */
export function impostorGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(1, FRAME_TOP - FRAME_BOTTOM);
  geometry.translate(0, (FRAME_TOP + FRAME_BOTTOM) / 2, 0);
  return geometry;
}

/**
 * Per instance, `info` holds the frame, tint, sun visibility and a 1 for trees
 * that never have near geometry.
 */
export function impostorMaterial(
  map: THREE.Texture, sun: THREE.Vector3, near: THREE.IUniform<THREE.Vector2>,
): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ alphaTest: 0.4, side: THREE.DoubleSide });
  material.alphaToCoverage = true;
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    Object.assign(shader.uniforms, { uImpostor: { value: map }, uSunWorld: { value: sun }, uNear: near });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec2 uNear;
        attribute vec4 info;
        varying vec2 vFrame;
        varying vec2 vCard;
        varying vec3 vData;
        varying vec3 vRight;
        varying vec3 vToward;
        varying vec3 vWorldPoint;`)
      .replace('#include <begin_vertex>', `
        vec3 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec2 toEye = normalize(cameraPosition.xz - root.xz);
        vec3 right = vec3(toEye.y, 0.0, -toEye.x);
        vec3 transformed = right * position.x + vec3(0.0, position.y, 0.0);
        float shown = max(info.w, smoothstep(uNear.x, uNear.y, distance(root.xz, cameraPosition.xz)));
        if (shown <= 0.0) transformed = vec3(0.0);
        vCard = vec2(position.x + 0.5, (position.y - (${FRAME_BOTTOM})) / ${(FRAME_TOP - FRAME_BOTTOM).toFixed(3)});
        vec2 inside = clamp(vCard, 0.004, 0.996);
        // Some trees that never turn solid are mirrored for variety.
        if (info.w > 0.5 && fract(info.y * 13.7) > 0.5) inside.x = 1.0 - inside.x;
        vFrame = (vec2(mod(info.x, ${COLUMNS}.0), floor(info.x / ${COLUMNS}.0)) + inside) / vec2(${COLUMNS}.0, ${ROWS}.0);
        vData = vec3(fract(info.y * 7.31), info.z, shown);
        vRight = right;
        vToward = vec3(toEye.x, 0.0, toEye.y);
        vWorldPoint = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uImpostor;
        uniform vec3 uSunWorld;
        varying vec2 vFrame;
        varying vec2 vCard;
        varying vec3 vData;
        varying vec3 vRight;
        varying vec3 vToward;
        varying vec3 vWorldPoint;
        ${COVERAGE_GLSL}${DISSOLVE_GLSL}`)
      .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>
        ${TRANSLUCENCY_GLSL}`)
      .replace('#include <map_fragment>', `
        if (dissolve() >= vData.z) discard;
        vec4 tree = texture(uImpostor, vFrame);
        tree.a *= coverage(vFrame, vec2(${COLUMNS * CELL}.0, ${ROWS * CELL}.0));
        tree.rgb *= mix(vec3(1.0), mix(vec3(0.78, 1.0, 0.82), vec3(1.42, 1.14, 0.68), vData.x), 0.45);
        // Neighbours differ in depth of green, so stands don't read as one mass.
        tree.rgb *= 0.78 + 0.42 * fract(vData.x * 11.7);
        // Roots sink into shade.
        tree.rgb *= mix(0.55, 1.0, smoothstep(0.02, 0.3, vCard.y));
        diffuseColor *= tree;
      `)
      // A rounded normal gives the flat card a lit and a shaded side.
      .replace('#include <normal_fragment_begin>', `
        vec3 bulge = vRight * (vCard.x - 0.5) * 1.5 + vec3(0.0, 0.35 + vCard.y * 0.7, 0.0) + vToward * 0.55;
        vec3 normal = normalize(mat3(viewMatrix) * bulge);
        vec3 nonPerturbedNormal = normal;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= vData.y;
        reflectedLight.indirectDiffuse += throughLeaves(diffuseColor.rgb, vWorldPoint, uSunWorld, vData.y, 1.1);`);
  };
  material.customProgramCacheKey = () => 'tree-impostor';
  return material;
}
