/** Grey smoke rising from badly hit sides and trailing behind the car. */
import * as THREE from 'three';
import type { CarModel } from '../carModel';
import { bodyAhead, type CarSpec } from '../catalog/types';
import type { CarState } from '../physics';
import type { Side } from './state';
import type { SmokeSource } from './visuals';

const COUNT = 260;
/** Puffs a second from a side standing still, at the threshold and when wrecked. */
const RATE_LOW = 8;
const RATE_HIGH = 22;
/** At this speed twice as many are needed to leave no gaps in the trail, m/s. */
const TRAIL_SPEED = 18;
const LIFE = 1.4;
/** Share of the car's speed a new puff carries with it. */
const CARRIED = 0.75;
/** A light breeze off the sea, m/s. */
const BREEZE = -0.7;

export interface SmokeFrame {
  readonly car: CarState;
  readonly originS: number;
  readonly dt: number;
  readonly cockpit: boolean;
  readonly renderHeight: number;
}

export interface Smoke {
  readonly group: THREE.Points;
  update(sources: readonly SmokeSource[], frame: SmokeFrame): void;
}

export function createSmoke(car: CarModel, spec: CarSpec): Smoke {
  const position = new Float32Array(COUNT * 3);
  const age = new Float32Array(COUNT).fill(1);
  const places = new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage);
  const ages = new THREE.BufferAttribute(age, 1).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry().setAttribute('position', places).setAttribute('age', ages);
  const uniforms = { uHeight: { value: 900 }, uThickness: { value: 0.4 } };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: /* glsl */ `
      attribute float age;
      uniform float uHeight;
      varying float vAge;
      varying float vTurn;
      void main() {
        vAge = age;
        vTurn = fract(float(gl_VertexID) * 0.618) * 6.2832 + age * 1.4;
        vec4 seen = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * seen;
        float metres = 0.26 + age * 1.25;
        gl_PointSize = age >= 1.0 ? 0.0 : min(metres * projectionMatrix[1][1] * uHeight * 0.5 / max(-seen.z, 0.5), uHeight * 0.5);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uThickness;
      varying float vAge;
      varying float vTurn;
      void main() {
        vec2 p = (gl_PointCoord - 0.5) * 2.0;
        p = mat2(cos(vTurn), -sin(vTurn), sin(vTurn), cos(vTurn)) * p;
        // A ragged edge and a mottled middle, so puffs do not read as balls.
        float ragged = 0.22 * sin(p.x * 5.3 + 1.7) * sin(p.y * 4.1) + 0.14 * sin((p.x + p.y) * 9.0);
        float r = length(p) + ragged;
        float alpha = (1.0 - smoothstep(0.15, 1.0, r)) * pow(1.0 - vAge, 1.6) * smoothstep(0.0, 0.1, vAge) * uThickness;
        gl_FragColor = vec4(vec3(0.09, 0.092, 0.096) + vAge * 0.18 + ragged * 0.12, alpha);
      }`,
  });
  const group = new THREE.Points(geometry, material);
  group.name = 'damage smoke';
  group.frustumCulled = false;
  group.renderOrder = 6;

  // Positions are kept as (x, height, distance down the road), clear of origin jumps.
  const home = new Float64Array(COUNT * 3);
  const drift = new Float32Array(COUNT * 3);
  const owed: Partial<Record<Side, number>> = {};
  const point = new THREE.Vector3();
  let next = 0;
  let seed = 23;
  const random = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  const middle = -bodyAhead(spec);
  const from: Record<Side, readonly [number, number, number]> = {
    front: [0, 0.75, middle - spec.halfLength + 0.55],
    rear: [0, 0.7, middle + spec.halfLength - 0.45],
    left: [-spec.halfWidth + 0.15, 0.65, middle],
    right: [spec.halfWidth - 0.15, 0.65, middle],
  };

  const puff = (side: Side, { car: state, originS }: SmokeFrame): void => {
    const i = next;
    next = (next + 1) % COUNT;
    const [x, y, z] = from[side];
    car.body.localToWorld(point.set(x + random() * 0.5, y, z + random() * 0.4));
    home.set([point.x, point.y, originS - point.z], i * 3);
    const forward = state.vf * CARRIED;
    drift.set([
      Math.sin(state.heading) * forward + random() * 0.9, 0.8 + random() * 0.7,
      // Along the road, so the opposite sense to z.
      Math.cos(state.heading) * forward + random() * 0.9,
    ], i * 3);
    age[i] = 0;
  };

  return {
    group,
    update(sources, frame) {
      const { dt, originS } = frame;
      uniforms.uHeight.value = frame.renderHeight;
      // Thinner from the driver's seat, so the road stays visible.
      uniforms.uThickness.value = frame.cockpit ? 0.2 : 0.65;
      if (dt > 0) {
        for (const { side, heat } of sources) {
          const rate = (RATE_LOW + (RATE_HIGH - RATE_LOW) * heat) * (1 + Math.abs(frame.car.vf) / TRAIL_SPEED);
          let due = (owed[side] ?? 0) + dt * rate;
          for (; due >= 1; due--) puff(side, frame);
          owed[side] = due;
        }
      }
      let alive = false;
      for (let i = 0; i < COUNT; i++) {
        if (age[i]! >= 1) continue;
        alive = true;
        const k = i * 3;
        if (dt > 0) {
          age[i] = Math.min(1, age[i]! + dt / LIFE);
          // The air soon stops what the car gave it; the smoke keeps rising.
          const drag = Math.exp(-dt * 2.4);
          drift[k] = drift[k]! * drag;
          drift[k + 2] = drift[k + 2]! * drag;
          for (let axis = 0; axis < 3; axis++) home[k + axis] = home[k + axis]! + drift[k + axis]! * dt;
          home[k] = home[k]! + BREEZE * age[i]! * dt;
        }
        position[k] = home[k]!;
        position[k + 1] = home[k + 1]!;
        position[k + 2] = originS - home[k + 2]!;
      }
      // Left drawn until the first frame, so its shader is compiled during loading.
      group.visible = alive || sources.length > 0;
      if (!alive) return;
      places.needsUpdate = true;
      ages.needsUpdate = true;
    },
  };
}
