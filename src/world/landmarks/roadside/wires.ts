/** Sagging lines between the utility poles, drawn as ribbons that never alias away. */
import * as THREE from 'three';
import { ATMOSPHERE_GLSL, bindAtmosphere } from '../../atmosphere';

const SEGMENTS = 10;
const MAX_SPANS = 130;
const SAG = 0.55;
const FLOATS = (SEGMENTS + 1) * 2;

export interface Wires {
  readonly mesh: THREE.Mesh;
  clear(): void;
  /** One wire from `a` to `b`, in the roadside group's space. */
  span(a: THREE.Vector3, b: THREE.Vector3): void;
  commit(): void;
  /** Height of the drawing buffer, so the wires stay about a pixel wide. */
  resize(height: number): void;
}

export function createWires(): Wires {
  const position = new THREE.BufferAttribute(new Float32Array(MAX_SPANS * FLOATS * 3), 3);
  const along = new THREE.BufferAttribute(new Float32Array(MAX_SPANS * FLOATS * 3), 3);
  const side = new Float32Array(MAX_SPANS * FLOATS);
  const index = new Uint16Array(MAX_SPANS * SEGMENTS * 6);
  for (let w = 0; w < MAX_SPANS; w++) {
    for (let i = 0; i <= SEGMENTS; i++) {
      side[w * FLOATS + i * 2] = -1;
      side[w * FLOATS + i * 2 + 1] = 1;
    }
    for (let i = 0; i < SEGMENTS; i++) {
      const a = w * FLOATS + i * 2;
      index.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], (w * SEGMENTS + i) * 6);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position);
  geometry.setAttribute('along', along);
  geometry.setAttribute('side', new THREE.BufferAttribute(side, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uHeight: { value: 1080 } },
    vertexShader: /* glsl */ `
      attribute vec3 along;
      attribute float side;
      uniform float uHeight;
      varying float vCover;
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vec3 view = (viewMatrix * world).xyz;
        vec3 tangent = mat3(viewMatrix) * along;
        vec3 across = normalize(cross(tangent, view));
        float pixel = -view.z * 2.0 / (projectionMatrix[1][1] * uHeight);
        float real = 0.011;
        float width = max(real, pixel * 0.7);
        vCover = clamp(real / (pixel * 0.7), 0.22, 1.0);
        gl_Position = projectionMatrix * vec4(view + across * side * width, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${ATMOSPHERE_GLSL}
      varying float vCover;
      varying vec3 vWorld;
      void main() {
        gl_FragColor = vec4(applyHaze(vec3(0.018, 0.015, 0.013), vWorld), vCover * 0.9);
      }`,
  });
  bindAtmosphere(material.uniforms);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  geometry.setDrawRange(0, 0);
  let count = 0;
  const point = new THREE.Vector3();
  const tangent = new THREE.Vector3();

  return {
    mesh,
    clear() {
      count = 0;
    },
    span(a, b) {
      if (count >= MAX_SPANS) return;
      for (let i = 0; i <= SEGMENTS; i++) {
        const t = i / SEGMENTS;
        point.lerpVectors(a, b, t);
        point.y -= 4 * SAG * t * (1 - t);
        tangent.subVectors(b, a);
        tangent.y -= 4 * SAG * (1 - 2 * t);
        for (let k = 0; k < 2; k++) {
          const v = count * FLOATS + i * 2 + k;
          position.setXYZ(v, point.x, point.y, point.z);
          along.setXYZ(v, tangent.x, tangent.y, tangent.z);
        }
      }
      count++;
    },
    commit() {
      position.needsUpdate = true;
      along.needsUpdate = true;
      geometry.setDrawRange(0, count * SEGMENTS * 6);
      mesh.visible = count > 0;
    },
    resize(height) {
      material.uniforms.uHeight!.value = height;
    },
  };
}
