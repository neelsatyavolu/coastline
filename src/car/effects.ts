/** Skid marks left on the road, plus tyre smoke and verge dust. */
import * as THREE from 'three';
import { bindAtmosphere, ATMOSPHERE_GLSL } from '../world/atmosphere';
import { smoothstep } from '../core/math';
import type { CarSpec } from './catalog/types';
import type { CarState } from './physics';
import { contactOffset, createSparks } from './sparks';

const SEGMENTS = 700;
const PUFFS = 260;

export interface Effects {
  readonly group: THREE.Group;
  /** Steam or smoke from the engine of a car `worn` from 0 to 1, at its nose; `share` thins it out. Before `update`. */
  engine(dt: number, at: THREE.Vector3, velocity: THREE.Vector3, worn: number, share?: number): void;
  update(dt: number, state: EffectsState): void;
  /** Moves everything when the render origin jumps. */
  shift(dz: number): void;
}

export interface EffectsState {
  readonly contacts: readonly [THREE.Vector3, THREE.Vector3];
  readonly slip: number;
  readonly offroad: number;
  readonly speed: number;
  /** Car's velocity in render space. */
  readonly velocity: THREE.Vector3;
  readonly car: CarState;
  readonly spec: CarSpec;
  /** The car's position in render space. */
  readonly position: THREE.Vector3;
  /** Closing speed of a hit this frame, m/s. */
  readonly impact: number;
  /** Speed along a barrier while dragging on it, m/s. */
  readonly scrape: number;
  /** Height in pixels of the target the scene is drawn into. */
  readonly renderHeight: number;
}

function skidMarks(): { mesh: THREE.Mesh; extend(wheel: number, at: THREE.Vector3, strength: number): void; shift(dz: number): void } {
  const position = new Float32Array(SEGMENTS * 4 * 3);
  const alpha = new Float32Array(SEGMENTS * 4);
  const index = new Uint16Array(SEGMENTS * 6);
  for (let i = 0; i < SEGMENTS; i++) {
    const v = i * 4;
    index.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], i * 6);
  }
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage);
  const alphas = new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positions).setAttribute('strength', alphas);
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    vertexShader: /* glsl */ `
      attribute float strength;
      varying float vStrength;
      void main() {
        vStrength = strength;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying float vStrength;
      void main() { gl_FragColor = vec4(0.004, 0.004, 0.005, vStrength * 0.7); }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  let next = 0;
  const previous: Array<{ left: THREE.Vector3; right: THREE.Vector3; strength: number } | null> = [null, null];
  const side = new THREE.Vector3();

  return {
    mesh,
    extend(wheel, at, strength) {
      const last = previous[wheel];
      if (strength <= 0) {
        previous[wheel] = null;
        return;
      }
      if (!last) {
        previous[wheel] = { left: at.clone(), right: at.clone(), strength: 0 };
        return;
      }
      const centre = last.left.clone().add(last.right).multiplyScalar(0.5);
      const gap = centre.distanceTo(at);
      if (gap < 0.35) return;
      if (gap > 6) { previous[wheel] = null; return; }
      side.subVectors(at, centre).cross(THREE.Object3D.DEFAULT_UP).normalize().multiplyScalar(0.14);
      const left = at.clone().sub(side);
      const right = at.clone().add(side);
      // The first segment of a mark has no width yet, so give it one.
      const startLeft = last.strength === 0 ? centre.clone().sub(side) : last.left;
      const startRight = last.strength === 0 ? centre.clone().add(side) : last.right;
      const v = next * 4;
      [startLeft, startRight, left, right].forEach((p, i) => p.toArray(position, (v + i) * 3));
      alpha.set([last.strength, last.strength, strength, strength], v);
      positions.needsUpdate = true;
      alphas.needsUpdate = true;
      next = (next + 1) % SEGMENTS;
      previous[wheel] = { left, right, strength };
    },
    shift(dz) {
      for (let i = 2; i < position.length; i += 3) position[i] = position[i]! + dz;
      positions.needsUpdate = true;
      previous.fill(null);
    },
  };
}

function smoke(): {
  points: THREE.Points;
  emit(at: THREE.Vector3, velocity: THREE.Vector3, dust: number, strength: number): void;
  update(dt: number, height: number): void;
  shift(dz: number): void;
} {
  const position = new Float32Array(PUFFS * 3);
  const data = new Float32Array(PUFFS * 4); // size, alpha, dust, spin
  const velocity = new Float32Array(PUFFS * 3);
  const age = new Float32Array(PUFFS).fill(9);
  const opacity = new Float32Array(PUFFS);
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage);
  const datas = new THREE.BufferAttribute(data, 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positions).setAttribute('puff', datas);
  const uniforms = { uHeight: { value: 800 } };
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 puff;
      uniform float uHeight;
      varying vec4 vPuff;
      varying vec3 vWorld;
      void main() {
        vPuff = puff;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vec4 view = viewMatrix * world;
        gl_Position = projectionMatrix * view;
        gl_PointSize = min(512.0, puff.x * uHeight * projectionMatrix[1][1] * 0.5 / max(0.5, -view.z));
      }`,
    fragmentShader: /* glsl */ `
      ${ATMOSPHERE_GLSL}
      varying vec4 vPuff;
      varying vec3 vWorld;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
      }
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float s = sin(vPuff.w), c = cos(vPuff.w);
        vec2 q = mat2(c, -s, s, c) * p;
        float billow = noise(q * 5.0 + vPuff.w) * 0.65 + noise(q * 11.0) * 0.35;
        float soft = smoothstep(0.5, 0.08, length(p) + (billow - 0.5) * 0.3);
        // From 0 to 1 tyre smoke to dust; 2 is steam from an engine, 3 its black smoke.
        vec3 colour = vPuff.z < 1.5 ? mix(vec3(0.62, 0.58, 0.56), vec3(0.4, 0.27, 0.16), vPuff.z)
          : mix(vec3(0.7, 0.71, 0.72), vec3(0.045, 0.042, 0.04), vPuff.z - 2.0);
        colour *= 0.75 + billow * 0.5 + (0.5 - p.y) * 0.25;
        // Nothing lights the puffs, so they take their brightness from the air: full by day, little at night.
        colour *= clamp(dot(uHazeNear, vec3(0.2126, 0.7152, 0.0722)) / 0.4, 0.14, 1.0);
        gl_FragColor = vec4(applyHaze(colour, vWorld), soft * vPuff.y);
      }`,
  });
  bindAtmosphere(material.uniforms);
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 4;
  let next = 0;

  return {
    points,
    emit(at, from, dust, strength) {
      const i = next;
      next = (next + 1) % PUFFS;
      position.set([at.x + (Math.random() - 0.5) * 0.25, at.y + 0.18, at.z + (Math.random() - 0.5) * 0.25], i * 3);
      velocity.set([from.x * 0.22 + (Math.random() - 0.5) * 1.4, 0.5 + Math.random() * 0.8, from.z * 0.22 + (Math.random() - 0.5) * 1.4], i * 3);
      age[i] = 0;
      opacity[i] = strength * (dust > 0.5 ? 0.42 : 0.3);
      data.set([0.6, 0, dust, Math.random() * 6.28], i * 4);
    },
    update(dt, height) {
      uniforms.uHeight.value = height;
      for (let i = 0; i < PUFFS; i++) {
        const life = (age[i] = age[i]! + dt) / 1.7;
        if (life >= 1) { data[i * 4 + 1] = 0; continue; }
        for (let c = 0; c < 3; c++) {
          position[i * 3 + c] = position[i * 3 + c]! + velocity[i * 3 + c]! * dt;
          velocity[i * 3 + c] = velocity[i * 3 + c]! * (1 - 1.5 * dt);
        }
        data[i * 4] = 0.6 + life * 3.2;
        data[i * 4 + 1] = opacity[i]! * Math.min(1, life * 9) * (1 - life) ** 1.4;
        data[i * 4 + 3] = data[i * 4 + 3]! + dt * 0.5;
      }
      positions.needsUpdate = true;
      datas.needsUpdate = true;
    },
    shift(dz) {
      for (let i = 2; i < position.length; i += 3) position[i] = position[i]! + dz;
    },
  };
}

/** An engine steams once a car is this worn out, and its smoke is black by `BLACK`. */
const STEAMS = 0.4;
const BLACK = 0.8;

/** What comes out of an engine this worn (0 to 1): puffs a second and how black they are; nothing from a sound one. */
export const engineSmoke = (worn: number): { rate: number; black: number } => worn < STEAMS ? { rate: 0, black: 0 }
  : { rate: 9 + 26 * Math.min(1, (worn - STEAMS) / (1 - STEAMS)), black: smoothstep(STEAMS + 0.1, BLACK, worn) };

export function createEffects(): Effects {
  const marks = skidMarks();
  const puffs = smoke();
  const sparks = createSparks();
  const group = new THREE.Group().add(marks.mesh, puffs.points, sparks.lines);
  let carry = 0;
  let grinding = 0;
  let previousVf = 0;
  const side = { x: 0, z: 0 };
  const contact = new THREE.Vector3();
  const crash = (dt: number, { car, spec, position, velocity, impact, scrape }: EffectsState): void => {
    grinding = scrape > 5 ? grinding + dt * Math.min(320, scrape * 9) : 0;
    const count = Math.floor(grinding) + (impact > 0 ? Math.min(110, Math.round(16 + impact * 6)) : 0);
    grinding %= 1;
    if (count > 0) {
      contactOffset(spec, car, previousVf, side);
      contact.set(position.x + side.x, position.y + 0.45, position.z + side.z);
      sparks.emit(contact, velocity, side, count);
      if (impact > 3) for (let i = 0; i < 9; i++) puffs.emit(contact, velocity, 0, Math.min(1, impact / 14));
    }
    previousVf = car.vf;
    sparks.update(dt);
  };
  return {
    group,
    engine(dt, at, velocity, worn, share = 1) {
      const { rate, black } = engineSmoke(worn);
      // No faster than one a frame: two cars share the chance of each.
      if (Math.random() < rate * share * dt) puffs.emit(at, velocity, 2 + black, (0.55 + 0.45 * black) * (0.4 + 0.6 * share));
    },
    update(dt, state) {
      const { contacts, slip, offroad, speed, velocity, renderHeight } = state;
      const sliding = slip > 0.3 && offroad < 0.4 ? slip : 0;
      contacts.forEach((contact, wheel) => marks.extend(wheel, contact, sliding));
      const smoking = slip > 0.45 && offroad < 0.4 ? slip : 0;
      const dusting = offroad > 0.4 && speed > 5 ? Math.min(1, speed / 30) : 0;
      carry += dt * (smoking * 46 + dusting * 40);
      while (carry >= 1) {
        carry -= 1;
        puffs.emit(contacts[Math.random() < 0.5 ? 0 : 1], velocity, dusting > smoking ? 1 : 0, Math.max(smoking, dusting));
      }
      crash(dt, state);
      puffs.update(dt, renderHeight);
    },
    shift(dz) {
      marks.shift(dz);
      puffs.shift(dz);
      sparks.shift(dz);
    },
  };
}
