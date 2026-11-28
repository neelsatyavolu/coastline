/** One instanced draw call per species, with the wing beat in the vertex shader. */
import * as THREE from 'three';
import { hazed } from '../../atmosphere';
import { lateralX } from '../../road';
import { buildBird } from './birdGeometry';
import type { Pose } from './flight';
import type { Species } from './species';

const VERTEX_PARS = /* glsl */ `
attribute vec2 aWing;
uniform float uRoot;
uniform float uElbow;
varying float vUpper;
vec2 wingAngles() {
  float stroke = aWing.y;
  return vec2(0.17 + sin(aWing.x) * 0.66 * stroke, -0.24 + sin(aWing.x - 1.25) * 0.55 * stroke);
}`;

const BEND_NORMAL = /* glsl */ `
  if (abs(position.x) > uRoot + 0.001) {
    vec2 angles = wingAngles();
    float a = abs(position.x) - uRoot > uElbow ? angles.x + angles.y : angles.x;
    float side = sign(position.x);
    objectNormal.xy = mat2(cos(a), side * sin(a), -side * sin(a), cos(a)) * objectNormal.xy;
  }`;

const BEND_VERTEX = /* glsl */ `
  if (abs(position.x) > uRoot) {
    vec2 angles = wingAngles();
    float span = abs(position.x) - uRoot;
    float inner = min(span, uElbow);
    float outer = max(span - uElbow, 0.0);
    float tip = angles.x + angles.y;
    transformed.x = sign(position.x) * (uRoot + inner * cos(angles.x) + outer * cos(tip));
    transformed.y += inner * sin(angles.x) + outer * sin(tip);
  }
  // The body rises as the wings drive down.
  transformed.y -= sin(aWing.x) * aWing.y * 0.035;`;

function birdMaterial(species: Species): THREE.Material {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.82, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 1.15,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRoot = { value: species.root };
    shader.uniforms.uElbow = { value: species.elbow };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${BEND_NORMAL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${BEND_VERTEX}
        vUpper = abs(position.x) > uRoot + 0.001 ? 1.0 : 0.0;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vUpper;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        // Gulls are pale underneath, all but their black wing tips.
        if (!gl_FrontFacing && vUpper > 0.5 && diffuseColor.b > diffuseColor.r * 1.2) {
          diffuseColor.rgb = vec3(0.66, 0.65, 0.63);
        }`);
  };
  const wrapped = hazed(material);
  wrapped.customProgramCacheKey = () => 'air-bird';
  return wrapped;
}

export interface Flock {
  readonly mesh: THREE.InstancedMesh;
  begin(): void;
  /** Adds one bird this frame; ignored once the mesh is full. */
  add(pose: Pose, originS: number, scale: number): void;
  commit(): void;
}

export function createFlock(species: Species, capacity: number): Flock {
  const data = buildBird(species.shape);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(data.colour, 3));
  geometry.setIndex(new THREE.BufferAttribute(data.index, 1));
  geometry.computeVertexNormals();
  const wing = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
  wing.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aWing', wing);

  const mesh = new THREE.InstancedMesh(geometry, birdMaterial(species), capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const size = new THREE.Vector3();
  let used = 0;

  return {
    mesh,
    begin() { used = 0; },
    add(pose, originS, scale) {
      if (used >= capacity) return;
      position.set(lateralX(pose.s, pose.u), pose.y, -(pose.s - originS));
      rotation.setFromEuler(euler.set(pose.pitch, pose.yaw, pose.bank));
      mesh.setMatrixAt(used, matrix.compose(position, rotation, size.setScalar(scale)));
      wing.setXY(used, pose.phase % (Math.PI * 2), pose.beat);
      used++;
    },
    commit() {
      mesh.count = used;
      mesh.visible = used > 0;
      mesh.instanceMatrix.needsUpdate = true;
      wing.needsUpdate = true;
    },
  };
}
