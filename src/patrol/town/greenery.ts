/** The town's trees and shrubs: full models near the driver, photographed cards further out. */
import * as THREE from 'three';
import { hash } from '../../core/noise';
import { hazed } from '../../world/atmosphere';
import {
  bakeImpostors, impostorCell, impostorGeometry, impostorMaterial, IMPOSTOR_VARIANTS,
} from '../../world/flora/impostor';
import { SPECIES, TREE_KINDS, treeGeometry, type TreeKind } from '../../world/flora/trees';
import { foliageDepthMaterial, foliageMaterial } from '../../world/foliage';
import { shrubGeometry } from './geometry';
import type { Town, Tree } from './layout';
import type { Instanced, Put } from './rings';

/** Distances over which a full tree dissolves into its card. */
const NEAR = new THREE.Vector2(85, 115);
/** Leaves nearer the camera than the first are not drawn; it follows about 6 m behind the car. */
const CLEAR = [6, 10] as const;
/** Shrubs further off than this are a quarter of the triangles. */
export const NEAR_SHRUB = 40;
const BUSHES = [0x5a7a3a, 0x6b8a44, 0x76913f, 0x557347];

/** Street and yard trees are mostly broadleaf; the woods mix in pines and gums. */
function species(tree: Tree, roll: number): TreeKind {
  if (tree.wood) return tree.kind === 1 ? 'eucalyptus' : roll < 0.45 ? 'pine' : 'oak';
  if (tree.kind === 0) return 'oak';
  return roll < 0.4 ? 'cypress' : roll < 0.7 ? 'pine' : 'eucalyptus';
}

interface Options {
  readonly renderer: THREE.WebGLRenderer;
  readonly atlas: THREE.Texture;
  readonly bark: THREE.Texture;
  readonly sun: THREE.Vector3;
  readonly time: { value: number };
}

export function plantTrees(t: Town, instanced: Instanced, { renderer, atlas, bark, sun, time }: Options): void {
  const near = { value: NEAR };
  const shapes = Object.fromEntries(TREE_KINDS.map((kind, k) => [kind,
    Array.from({ length: IMPOSTOR_VARIANTS }, (_, v) => treeGeometry(kind, 827 + k * 31 + v * 7))])) as Record<TreeKind, THREE.BufferGeometry[]>;
  const map = bakeImpostors(renderer, atlas, bark, shapes);
  const leaves = foliageMaterial({ atlas, bark, sun, time, fade: 0, near, clear: CLEAR });
  const depth = foliageDepthMaterial(atlas);
  const full = new Map<string, Put>();
  const cards = instanced(impostorGeometry(), impostorMaterial(map, sun, near), { extras: { info: 4 } });
  const shade = instanced(new THREE.CircleGeometry(0.5, 20).rotateX(-Math.PI / 2), shadeMaterial(), { reach: 420 });
  for (const tree of t.trees) {
    const roll = hash(tree.x, tree.z), tint = hash(tree.z, tree.x);
    const kind = species(tree, roll);
    const variant = roll * 97 % 1 < 0.5 ? 0 : 1;
    const { cell, frame } = SPECIES[kind];
    const tall = tree.size * (kind === 'oak' ? 1 : kind === 'cypress' ? 0.85 : 1.25);
    const wide = tall * (0.86 + 0.24 * tint) * (kind === 'oak' ? 1.05 : 1);
    const key = kind + variant;
    let put = full.get(key);
    if (!put) {
      put = instanced(shapes[kind][variant]!, leaves, { reach: NEAR.y, shadow: true, extras: { info: 3 }, depth });
      full.set(key, put);
    }
    put(tree.x, 0, tree.z, wide, tall, wide, roll * 20, undefined, [cell, tint * 7.31 % 1, 0.9]);
    cards(tree.x, 0, tree.z, wide * frame, tall, 1, 0, undefined, [impostorCell(kind, variant), tint, 0.9, 0]);
    shade(tree.x, 0.035, tree.z, wide * 0.8, 1, wide * 0.8);
  }
}

/** Soft shade on the ground under a crown, which the sun's shadow map is too short to reach. */
function shadeMaterial(): THREE.Material {
  const material = new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, fog: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vDisc;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDisc = position.xz * 2.0;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vDisc;')
      .replace('#include <opaque_fragment>', `
        float dark = 0.5 * (1.0 - smoothstep(0.15, 1.0, length(vDisc)));
        gl_FragColor = vec4(vec3(1.0 - dark), 1.0);`)
      .replace('#include <tonemapping_fragment>', '').replace('#include <colorspace_fragment>', '');
  };
  return material;
}

/** Shrubs by the hundred, for flower beds and house fronts. Returns the placer. */
export function shrubs(instanced: Instanced): (x: number, z: number, size: number, seed: number) => void {
  const leaves = hazed(new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: true }));
  const near = instanced(shrubGeometry(), leaves, { reach: NEAR_SHRUB, shadow: true });
  const far = instanced(shrubGeometry(0), leaves, { from: NEAR_SHRUB, reach: 240, shadow: true });
  return (x, z, size, seed) => {
    for (const put of [near, far]) put(x, 0, z, size * 1.2, size, size * 1.2, hash(seed) * 6, BUSHES[Math.floor(hash(seed, 1) * BUSHES.length)]);
  };
}
