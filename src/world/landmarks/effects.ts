/** Things that move or glow: the lighthouse beam, the wind wheel and campfires. */
import * as THREE from 'three';
import { randomStream } from '../../core/noise';
import { ATMOSPHERE_GLSL, bindAtmosphere } from '../atmosphere';
import type { Kit } from './kit';
import { S } from './surfaces';

/** The multi-blade wheel of a windpump, turning about its local Z. */
export function windWheel(kit: Kit): void {
  const blades = 18;
  for (let i = 0; i < blades; i++) {
    kit.group({ turn: [0, 0, (i / blades) * Math.PI * 2] }, () => {
      kit.face(S.galvanised, [[-0.09, 0.55, -0.05], [0.09, 0.55, 0.05], [0.25, 1.8, 0.1], [-0.2, 1.8, -0.1]], true);
      kit.fine(() => kit.bar(S.charcoal, [0, 0, 0], [0, 1.75, 0], 0.018, 3));
    });
  }
  for (const r of [0.62, 1.55]) kit.add(new THREE.TorusGeometry(r, 0.025, 4, 36), S.charcoal);
  kit.add(new THREE.CylinderGeometry(0.17, 0.17, 0.25, 10), S.tinRust, { turn: [Math.PI / 2, 0, 0] });
}

const BEAM_LENGTH = 150;

export interface Effects {
  readonly beamGeometry: THREE.BufferGeometry;
  readonly beam: THREE.ShaderMaterial;
  readonly flameGeometry: THREE.BufferGeometry;
  readonly flame: THREE.ShaderMaterial;
  readonly smokeGeometry: THREE.BufferGeometry;
  readonly smoke: THREE.ShaderMaterial;
}

/** Two opposed shafts of light plus the flare around the lamp. */
function beamGeometry(): THREE.BufferGeometry {
  const position: number[] = [];
  const data: number[] = [];
  const index: number[] = [];
  // Each shaft is two crossed blades that widen with distance.
  for (const direction of [1, -1]) {
    for (const [ax, ay] of [[1, 0], [0, 1]] as const) {
      const first = position.length / 3;
      for (const [along, side] of [[0, -1], [0, 1], [1, -1], [1, 1]] as const) {
        const width = 0.5 + along * 6;
        position.push(direction * along * BEAM_LENGTH, ay * side * width, ax * side * width);
        data.push(along, side, 0);
      }
      index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
    }
  }
  const first = position.length / 3;
  for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    position.push(0, 0, 0);
    data.push(x, y, 1);
  }
  index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('blade', new THREE.Float32BufferAttribute(data, 3));
  geometry.setIndex(index);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), BEAM_LENGTH);
  return geometry;
}

function beamMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 blade;
      varying vec3 vBlade;
      varying float vFacing;
      void main() {
        vBlade = blade;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vec3 axis = normalize(mat3(modelViewMatrix) * vec3(1.0, 0.0, 0.0));
        vec3 toEye = normalize(-(modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz);
        // The lamp blazes when a shaft sweeps across the viewer.
        vFacing = pow(abs(dot(axis, toEye)), 24.0);
        if (blade.z > 0.5) view.xy += blade.xy * (2.2 + vFacing * 7.0);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vBlade;
      varying float vFacing;
      void main() {
        float light;
        if (vBlade.z > 0.5) {
          float r = length(vBlade.xy);
          light = (exp(-r * r * 22.0) * 0.55 + exp(-r * 5.0) * 0.22) * (0.5 + vFacing * 2.6) * max(0.0, 1.0 - r);
        } else {
          float across = max(0.0, 1.0 - abs(vBlade.y));
          light = across * across * pow(max(0.0, 1.0 - vBlade.x), 1.7) * smoothstep(0.0, 0.03, vBlade.x) * 0.2 * (1.0 - vFacing);
        }
        gl_FragColor = vec4(vec3(1.0, 0.82, 0.5) * light, 1.0);
      }`,
  });
}

/** Camera-facing quads that carry a seed and an age phase. */
function puffs(count: number, seed: number): THREE.BufferGeometry {
  const random = randomStream(seed);
  const position: number[] = [];
  const puff: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < count; i++) {
    const phase = i / count;
    const own = random();
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      position.push(0, 0, 0);
      puff.push(x, y, phase, own);
    }
    const a = i * 4;
    index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('puff', new THREE.Float32BufferAttribute(puff, 4));
  geometry.setIndex(index);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 5, 0), 9);
  return geometry;
}

function flameMaterial(time: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: time },
    vertexShader: /* glsl */ `
      attribute vec4 puff;
      uniform float uTime;
      varying vec2 vAt;
      varying float vAge;
      void main() {
        float age = fract(puff.z + uTime * (0.9 + puff.w * 0.6));
        vAt = puff.xy;
        vAge = age;
        vec3 p = vec3(sin(puff.w * 40.0 + uTime * 3.0) * 0.2 * (1.0 - age), 0.18 + age * 1.0, cos(puff.w * 17.0) * 0.18 * (1.0 - age));
        vec4 view = modelViewMatrix * vec4(p, 1.0);
        view.xy += puff.xy * vec2(0.24, 0.38) * (1.0 - age * 0.75);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vAt;
      varying float vAge;
      void main() {
        float body = max(0.0, 1.0 - length(vAt * vec2(1.0, 0.85 + 0.3 * step(0.0, vAt.y))));
        vec3 colour = mix(vec3(3.4, 1.5, 0.35), vec3(1.6, 0.22, 0.02), vAge);
        gl_FragColor = vec4(colour * body * body * (1.0 - vAge) * smoothstep(0.0, 0.12, vAge), 1.0);
      }`,
  });
}

function smokeMaterial(time: { value: number }): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: time },
    vertexShader: /* glsl */ `
      attribute vec4 puff;
      uniform float uTime;
      varying vec2 vAt;
      varying float vAge;
      varying float vSeed;
      varying vec3 vWorld;
      void main() {
        float age = fract(puff.z + uTime * 0.07);
        vAt = puff.xy;
        vAge = age;
        vSeed = puff.w;
        // The sea breeze carries the column inland as it rises.
        vec3 p = vec3(sin(uTime * 0.6 + puff.w * 20.0) * age * 0.7, 1.1 + age * 8.5, -age * age * 3.4);
        vec4 world = modelMatrix * vec4(p, 1.0);
        vWorld = world.xyz;
        vec4 view = viewMatrix * world;
        view.xy += puff.xy * (0.22 + age * 1.5);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: /* glsl */ `
      ${ATMOSPHERE_GLSL}
      varying vec2 vAt;
      varying float vAge;
      varying float vSeed;
      varying vec3 vWorld;
      void main() {
        float ragged = 0.18 * sin(vAt.x * 5.0 + vSeed * 30.0) * sin(vAt.y * 4.0 + vSeed * 11.0);
        float body = smoothstep(1.0, 0.2, length(vAt) + ragged);
        vec3 colour = mix(vec3(0.34, 0.27, 0.22), vec3(0.55, 0.5, 0.48), vAge);
        gl_FragColor = vec4(applyHaze(colour, vWorld), body * 0.3 * (1.0 - vAge) * smoothstep(0.0, 0.1, vAge));
      }`,
  });
  bindAtmosphere(material.uniforms);
  return material;
}

export function createEffects(time: { value: number }): Effects {
  return {
    beamGeometry: beamGeometry(),
    beam: beamMaterial(),
    flameGeometry: puffs(14, 5),
    flame: flameMaterial(time),
    smokeGeometry: puffs(16, 9),
    smoke: smokeMaterial(time),
  };
}
