/** The people and dogs on the sidewalks: one shape each, drawn many times, their limbs swung on the graphics card. */
import * as THREE from 'three';
import { ownDepth } from '../../render/instancedDepth';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash } from '../../core/noise';
import { hazed } from '../../world/atmosphere';

/** Which of a figure's colours a part takes. */
const ZONE = { top: 0, legs: 1, skin: 2, hair: 3 } as const;
type Zone = (typeof ZONE)[keyof typeof ZONE];

const TOPS = [0xa8443a, 0x355f8c, 0xd9cfb4, 0x4a7350, 0x2b2f36, 0xd0983c, 0x80567a, 0xe9e8e2, 0x66717c, 0x317c82, 0xc06a78, 0x8fa9bd];
const LEGS = [0x2b3a55, 0x25282d, 0x6d6250, 0x3f4a5c, 0x8a7b62, 0x4a3f3a];
const SKIN = [0xf0cdb0, 0xd9a886, 0xb98560, 0x8d5a3b, 0x5e3b27];
const HAIR = [0x1f1a17, 0x3b2a1e, 0x6b4a2d, 0xa9824f, 0x8c8a86, 0x54301f];
const COATS = [0x8a6239, 0x2d2623, 0xd8c6a2, 0x6c6763, 0xb9834c];

/** `swing` 1 or -1 moves a limb about a pivot `at` high; `bend` folds it below the knee at `knee`. */
interface Limb { readonly swing?: number; readonly at?: number; readonly knee?: number }

function part(shape: THREE.BufferGeometry, zone: Zone, { swing = 0, at = 0, knee = 0 }: Limb = {}): THREE.BufferGeometry {
  const g = shape.index ? shape : shape.clone();
  g.deleteAttribute('uv');
  const n = g.attributes.position!.count;
  const limb = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) limb.set([swing, at, knee, zone], i * 4);
  g.setAttribute('aLimb', new THREE.BufferAttribute(limb, 4));
  return g;
}

const tube = (top: number, bottom: number, y0: number, y1: number, x: number, rows = 1, z = 0) =>
  new THREE.CylinderGeometry(top, bottom, y1 - y0, 8, rows).translate(x, (y0 + y1) / 2, z);
const ball = (r: number, sx: number, sy: number, sz: number, x: number, y: number, z: number, detail = 8) =>
  new THREE.SphereGeometry(r, detail + 2, detail).scale(sx, sy, sz).translate(x, y, z);

/** About 1.74 m tall, facing -Z. */
function person(): THREE.BufferGeometry {
  const chest = new THREE.LatheGeometry([[0, 0.84], [0.15, 0.86], [0.165, 0.98], [0.15, 1.1], [0.18, 1.32], [0.178, 1.41], [0.09, 1.49], [0, 1.5]]
    .map(([r, y]) => new THREE.Vector2(r, y)), 12).scale(1, 1, 0.64);
  const parts = [
    part(chest, ZONE.top), part(tube(0.052, 0.058, 1.46, 1.56, 0), ZONE.skin),
    part(ball(0.105, 0.92, 1.18, 1.02, 0, 1.63, -0.012), ZONE.skin), part(ball(0.112, 0.98, 1.08, 1.02, 0, 1.662, 0.018), ZONE.hair),
  ];
  for (const x of [-1, 1]) {
    const leg = { swing: x, at: 0.88, knee: 0.47 }, arm = { swing: -x * 0.8, at: 1.39 };
    parts.push(
      part(tube(0.086, 0.052, 0.06, 0.92, x * 0.088, 6), ZONE.legs, leg), part(ball(0.06, 0.8, 0.6, 1.9, x * 0.088, 0.04, -0.045, 6), ZONE.hair, leg),
      part(tube(0.047, 0.041, 1.08, 1.42, x * 0.2), ZONE.top, arm), part(tube(0.034, 0.028, 0.82, 1.1, x * 0.205), ZONE.skin, arm),
      part(ball(0.04, 0.8, 1.2, 1, x * 0.205, 0.79, 0, 5), ZONE.skin, arm),
    );
  }
  return mergeGeometries(parts)!;
}

/** A middling dog, facing -Z. */
function dog(): THREE.BufferGeometry {
  const parts = [
    part(ball(0.13, 0.95, 1, 2.5, 0, 0.42, 0), ZONE.top), part(ball(0.085, 1, 1, 1.15, 0, 0.6, -0.36), ZONE.top),
    part(ball(0.045, 0.9, 0.8, 1.6, 0, 0.575, -0.47, 5), ZONE.top), part(tube(0.055, 0.08, 0.42, 0.6, 0).rotateX(0).translate(0, 0, -0.29), ZONE.top),
    part(tube(0.012, 0.022, 0.45, 0.68, 0, 1, 0.34), ZONE.top),
  ];
  for (const x of [-1, 1]) {
    parts.push(part(ball(0.035, 0.5, 1.2, 0.8, x * 0.07, 0.66, -0.33, 5), ZONE.legs));
    for (const z of [-1, 1]) parts.push(part(tube(0.034, 0.024, 0, 0.42, x * 0.075, 1, z * 0.22), ZONE.top, { swing: x * z, at: 0.4 }));
  }
  return mergeGeometries(parts)!;
}

function clothes(): THREE.MeshStandardMaterial {
  const material = hazed(new THREE.MeshStandardMaterial({ roughness: 0.88 }));
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */ `#include <common>
        /** Swing, the height it turns about, the height of the knee, and the colour. */
        attribute vec4 aLimb;
        /** Phase of the stride and how wide it is. */
        attribute vec2 aGait;
        attribute vec3 aTop;
        attribute vec3 aLegs;
        attribute vec3 aSkin;
        attribute vec3 aHair;
        varying vec3 vCloth;
        mat2 turned(float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)); }`)
      .replace('#include <beginnormal_vertex>', /* glsl */ `#include <beginnormal_vertex>
        float stride = sin(aGait.x) * aLimb.x * aGait.y;
        // The knee folds as the leg comes forward.
        float fold = -max(0.0, cos(aGait.x) * sign(aLimb.x)) * aGait.y * 1.5 * step(0.01, aLimb.z);
        float shin = 1.0 - smoothstep(aLimb.z - 0.08, aLimb.z + 0.08, position.y);
        objectNormal.yz = turned(stride + fold * shin) * objectNormal.yz;`)
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        transformed.yz = vec2(aLimb.z, 0.0) + turned(fold * shin) * (transformed.yz - vec2(aLimb.z, 0.0));
        transformed.yz = vec2(aLimb.y, 0.0) + turned(stride) * (transformed.yz - vec2(aLimb.y, 0.0));
        vCloth = aLimb.w < 0.5 ? aTop : aLimb.w < 1.5 ? aLegs : aLimb.w < 2.5 ? aSkin : aHair;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCloth;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vCloth;');
  };
  material.customProgramCacheKey = () => 'town-figures';
  return material;
}

export interface Pose {
  readonly x: number; readonly y: number; readonly z: number;
  readonly heading: number;
  /** Radians through the stride, and how far the limbs swing. */
  readonly phase: number; readonly swing: number;
  /** Tipped forward, rad, and squashed towards the ground, 1 for standing. */
  readonly lean: number; readonly crouch: number;
  /** Which clothes, 0 to 1. */
  readonly look: number;
}

export interface Figures {
  readonly mesh: THREE.InstancedMesh;
  draw(poses: readonly Pose[]): void;
}

const COLOURS = ['aTop', 'aLegs', 'aSkin', 'aHair'] as const;

function crowd(geometry: THREE.BufferGeometry, material: THREE.Material, most: number, palettes: readonly (readonly number[])[]): Figures {
  const slot = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(most * size), size).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
  const gait = slot(2);
  const colours = COLOURS.map(() => slot(3));
  geometry.setAttribute('aGait', gait);
  COLOURS.forEach((name, k) => geometry.setAttribute(name, colours[k]!));
  const mesh = new THREE.InstancedMesh(geometry, material, most);
  mesh.castShadow = mesh.receiveShadow = true;
  ownDepth(mesh);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  const body = new THREE.Object3D();
  body.rotation.order = 'YXZ';
  const tint = new THREE.Color();
  return {
    mesh,
    draw(poses) {
      const n = Math.min(most, poses.length);
      mesh.count = n;
      mesh.visible = n > 0;
      if (!n) return;
      for (let i = 0; i < n; i++) {
        const p = poses[i]!;
        const size = 0.93 + hash(Math.floor(p.look * 1e6), 5) * 0.13;
        body.position.set(p.x, p.y, p.z);
        body.rotation.set(-p.lean, -p.heading, 0);
        body.scale.set(size, size * p.crouch, size);
        body.updateMatrix();
        mesh.setMatrixAt(i, body.matrix);
        gait.setXY(i, p.phase, p.swing);
        palettes.forEach((palette, k) => {
          tint.setHex(palette[Math.floor(hash(Math.floor(p.look * 1e6), 20 + k) * palette.length)]!);
          colours[k]!.setXYZ(i, tint.r, tint.g, tint.b);
        });
      }
      for (const a of [mesh.instanceMatrix, gait, ...colours]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * a.itemSize);
        a.needsUpdate = true;
      }
    },
  };
}

export function createFigures(most: number): { readonly people: Figures; readonly dogs: Figures } {
  const material = clothes();
  return { people: crowd(person(), material, most, [TOPS, LEGS, SKIN, HAIR]), dogs: crowd(dog(), material, most, [COATS, COATS, COATS, COATS]) };
}
